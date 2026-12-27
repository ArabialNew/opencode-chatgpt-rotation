import { oauth } from "./accounts.js"
import { classify } from "./failure.js"
import { autoResume } from "./resume.js"
const primary = (e) => e.model.providerID === "openai" && e.kind === "primary"
const key = (e) => JSON.stringify([e.sessionID, e.agent, e.model.id, e.model.variant])

export async function registerRotation(
  ctx,
  { list, active, usage, bridge, notify, events, snapshot, enabled, readEnabled },
) {
  const pending = new Map()
  const cooldown = new Map()
  let serial = Promise.resolve()
  function exclusive(fn) {
    const result = serial.then(fn)
    serial = result.catch(() => {})
    return result
  }
  const resume = autoResume({
    enabled,
    readEnabled,
    snapshot,
    session: ctx.session,
    changed: () => events.emit("changed", {}).catch(() => {}),
    refresh: () => bridge?.request(null, "refresh"),
    attempt: (...args) => exclusive(() => restore(...args)),
  })

  async function supports(e) {
    const result = await ctx.model.list({ types: ["chat"] })
    const model = (result.data ?? result).find((m) => m.providerID === "openai" && m.id === e.model.id)
    const effort = e.model.variant
    return model && (!effort || effort === "default" || model.variants?.some((v) => v.id === effort))
  }

  async function restore(e, entry, rows, valid) {
    const { accounts, numbers } = await list()
    const current = await active()
    if (!oauth(current)) return true
    const fresh = (await snapshot()).rows
    let selected = current.id
    try {
      for (const c of accounts.sort((a, b) => Number(b.id === current.id) - Number(a.id === current.id))) {
        const row = fresh.find((r) => r.ref === usage.ref(c.id))
        if (
          !row ||
          !rows.some((r) => r.ref === row.ref && r.at <= row.at) ||
          !(row.primary > 0 && row.secondary > 0) ||
          c.status?.status === "needs_auth" ||
          cooldown.get(`${c.id}/${e.model.id}`) > Date.now()
        )
          continue
        if (!(await valid()) || (await active())?.id !== selected) return true
        if (selected !== c.id) {
          try {
            await ctx.credential.activate({ credentialID: c.id })
          } catch {
            continue
          }
          selected = c.id
        }
        if (!(await supports(e).catch(() => false))) {
          cooldown.set(`${c.id}/${e.model.id}`, Date.now() + 300000)
          continue
        }
        if (!(await valid()) || (await active())?.id !== c.id) return true
        cooldown.delete(c.id)
        entry.account = c.id
        entry.origin = c.id
        entry.seen.clear()
        entry.rejected.set(row.ref, row)
        e.decision = { retry: true, delay: 0 }
        void notify(`Лимиты доступны. Продолжаю задачу через аккаунт №${numbers.get(c.id)}.`)
        return true
      }
      return false
    } finally {
      if (!e.decision.retry && selected !== current.id && (await active())?.id === selected)
        await ctx.credential.activate({ credentialID: current.id })
    }
  }

  await ctx.session.hook("model.request", async (e) => {
    if (!primary(e)) return
    resume.cancel(e.sessionID)
    const k = key(e)
    const previous = pending.get(k)
    pending.delete(k)
    const current = await active().catch(() => undefined)
    if (!oauth(current)) return
    await usage.clearFailure(current.id)
    if (pending.size >= 1024) pending.delete(pending.keys().next().value)
    pending.set(k, {
      sessionID: e.sessionID,
      account: current.id,
      seen: previous?.seen ?? new Set(),
      origin: previous?.origin,
      failedAt: previous?.failedAt ?? new Map(),
      rejected: previous?.rejected ?? new Map(),
    })
  })
  await ctx.session.hook("http.response", async (e) => {
    if (!primary(e)) return
    const entry = pending.get(key(e))
    if (entry && e.response.ok && e.response.headers) {
      entry.sent = true
      if (await usage.observe(entry.account, e.response.headers)) {
        resume.check()
        await events.emit("changed", {}).catch(() => {})
      }
    }
  })
  const finishStep = (e, idle = false) => {
    resume.cancel(e.sessionID)
    for (const [k, entry] of pending) {
      if (entry.sessionID !== e.sessionID) continue
      if (entry.sent) {
        entry.sent = false
        bridge?.request(entry.account, "spent")
      }
      if (idle) pending.delete(k)
      else {
        entry.failedAt.clear()
        entry.rejected.clear()
      }
    }
  }
  await ctx.session.hook("experimental.step", (e) => finishStep(e))
  await ctx.session.hook("experimental.idle", (e) => finishStep(e, true))

  async function rotate(e, entry, failure) {
    const { accounts, numbers } = await list()
    const ids = accounts.map((a) => a.id)
    const current = await active()
    if (!oauth(current)) return notify("Активное подключение изменилось. Повтор отменён.", true)
    const failed = entry.account
    if (failure.quota || failure.checkBalance) entry.failedAt.set(usage.ref(failed), Date.now())
    entry.sent = false
    if (numbers.has(failed)) {
      bridge?.request(failed, "spent")
      if (!failure.modelOnly) await usage.record(failed, failure.reason, e.error.retryAfterMs ?? failure.wait)
    }
    if (e.attempt <= 2 || !entry.origin) entry.origin = failed
    const seen = e.attempt <= 2 ? new Set() : entry.seen
    seen.add(failed)
    entry.seen = seen
    const now = Date.now()
    for (const [k, until] of cooldown) if (until <= now) cooldown.delete(k)
    const modelKey = (account) => `${account}/${e.model.id}`
    const slot = failure.modelOnly ? modelKey(failed) : failed
    cooldown.set(slot, Math.max(cooldown.get(slot) ?? 0, now + (e.error.retryAfterMs ?? failure.wait)))
    const index = ids.indexOf(failed)
    const order = [...accounts.slice(index + 1), ...accounts.slice(0, index + 1)]
    if (current.id !== failed) order.sort((a, b) => Number(b.id === current.id) - Number(a.id === current.id))
    const label = numbers.has(failed) ? `Аккаунт №${numbers.get(failed)}` : "Удалённый аккаунт"
    const why = `${label}: ${failure.reason}.`
    let selected = current.id
    for (const c of order) {
      if (
        seen.has(c.id) ||
        c.status?.status === "needs_auth" ||
        cooldown.has(c.id) ||
        cooldown.has(modelKey(c.id))
      )
        continue
      if (selected !== c.id) {
        try {
          await ctx.credential.activate({ credentialID: c.id })
          selected = c.id
        } catch {
          await notify(`Не удалось включить аккаунт №${numbers.get(c.id)}.`)
          continue
        }
      }
      if ((await active())?.id !== c.id)
        return notify("Аккаунт изменился во время переключения. Повтор отменён.", true)
      const available = await supports(e).catch(() => false)
      if (!available) {
        seen.add(c.id)
        await notify(
          `Аккаунт №${numbers.get(c.id)}: выбранная модель или уровень усилий недоступны. Пропускаю.`,
        )
        continue
      }
      entry.account = c.id
      e.decision = { retry: true, delay: 0 }
      return notify(`${why} Повторяю запрос через аккаунт №${numbers.get(c.id)}.`)
    }
    if (selected !== entry.origin && ids.includes(entry.origin) && (await active())?.id === selected) {
      await ctx.credential.activate({ credentialID: entry.origin })
    }
    let exhausted = failure.quota
    if (failure.quota || failure.checkBalance) await resume.sync()
    if (resume.status().autoResume && failure.checkBalance) {
      const { rows } = await snapshot()
      exhausted = rows.some(
        (row) => row.ref === usage.ref(failed) && (row.primary === 0 || row.secondary === 0),
      )
    }
    if (resume.status().autoResume && exhausted) {
      await notify(`${why} Задача приостановлена до восстановления лимитов.`)
      return "wait"
    }
    await notify(`${why} Нет доступных аккаунтов OpenAI для повтора.`, true)
  }

  await ctx.session.hook("retry", async (e) => {
    if (e.model.providerID !== "openai") return
    const entry = pending.get(key(e))
    const failure = classify(e.error)
    if (!entry || !failure) return
    e.decision = { retry: false }
    if (failure.stop) return notify(failure.stop, true)
    const result = await exclusive(() => rotate(e, entry, failure)).catch(() =>
      notify("Не удалось проверить аккаунты OpenAI. Повтор остановлен.", true),
    )
    if (result === "wait") await resume.park(e, entry, () => pending.get(key(e)) === entry)
  })
  return resume
}
