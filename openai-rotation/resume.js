export function autoResume({ session, enabled, readEnabled, snapshot, refresh, changed, attempt }) {
  const waiting = new Map()
  let revision = 0
  let closed = false,
    running = false,
    again = false,
    timer,
    nextCheck = 0

  function status() {
    return { autoResume: enabled, waiting: waiting.size }
  }

  function finish(job) {
    if (waiting.get(job.event.sessionID) !== job) return
    waiting.delete(job.event.sessionID)
    if (!waiting.size) {
      clearTimeout(timer)
      nextCheck = 0
    }
    job.release()
    if (!closed) changed()
  }

  function cancel(id) {
    const job = waiting.get(id)
    if (job) finish(job)
  }

  async function execution(id) {
    const result = await session.get({ sessionID: id })
    const time = (result.data ?? result).time
    return time?.busy > (time.idle ?? 0) ? time.busy : null
  }

  async function park(event, entry, valid) {
    if (closed || !enabled || !valid()) return
    const id = event.sessionID
    cancel(id)
    return new Promise((release) => {
      const current = () => enabled && !closed && valid() && waiting.get(id) === job
      const job = { event, entry, release, current, started: Date.now(), busy: null }
      waiting.set(id, job)
      changed()
      check()
    })
  }

  async function inspect(job, rows) {
    const { entry, event, current } = job
    const busy = await execution(event.sessionID)
    if (!busy || !current() || (job.busy && job.busy !== busy)) return finish(job)
    job.busy = busy
    const eligible = rows.filter((row) => {
      const previous = entry.rejected.get(row.ref)
      if (row.primary === 0 || row.secondary === 0) entry.rejected.delete(row.ref)
      if (!(row.primary > 0 && row.secondary > 0 && row.at > (entry.failedAt.get(row.ref) ?? job.started)))
        return false
      if (!previous) return true
      return (
        row.primary > previous.primary ||
        row.secondary > previous.secondary ||
        [previous.primaryReset, previous.secondaryReset].some((at) => at > previous.at && at <= row.at)
      )
    })
    if (!eligible.length) return
    const stillRunning = async () => {
      await sync()
      return current() && (await execution(event.sessionID)) === busy && current()
    }
    if (await attempt(event, entry, eligible, stillRunning)) finish(job)
  }

  async function check() {
    if (closed || !waiting.size) return
    if (running) {
      again = true
      return
    }
    running = true
    clearTimeout(timer)
    try {
      await sync()
      if (closed || !waiting.size) return
      const jobs = [...waiting.values()]
      const { rows } = await snapshot()
      if (closed || !waiting.size) return
      const now = Date.now()
      if (now >= nextCheck) {
        nextCheck = now + 60000
        refresh()
      }
      for (const row of rows) {
        for (const key of ["primary", "secondary"]) {
          const at = row[key + "Reset"]
          if (row[key] === 0 && at > now) nextCheck = Math.min(nextCheck, at + 100)
        }
      }
      for (const job of jobs) {
        if (job.current()) await inspect(job, rows).catch(() => {
          nextCheck = Math.min(nextCheck, Date.now() + 5000)
        })
        else finish(job)
      }
    } catch {
      nextCheck = Date.now() + 5000
    } finally {
      running = false
      if (!closed && waiting.size) {
        timer = setTimeout(check, again ? 0 : Math.max(50, nextCheck - Date.now()))
        timer.unref?.()
      }
      again = false
    }
  }

  function configure(value) {
    revision++
    enabled = value
    if (!enabled) for (const job of waiting.values()) finish(job)
    return status()
  }

  async function sync() {
    if (!readEnabled || closed) return
    const before = revision
    const value = await readEnabled()
    if (before === revision && value !== enabled) configure(value)
  }

  return {
    sync,
    status,
    check,
    park,
    cancel,
    configure,
    close() {
      closed = true
      configure(false)
    },
  }
}
