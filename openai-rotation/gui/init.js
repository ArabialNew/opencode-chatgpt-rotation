const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")

const ringDiameter = 22
const highlightDiameter = 2 * Math.floor((ringDiameter * 1.5) / 2)
const highlightInset = (32 - highlightDiameter) / 2

function description(top, n) {
  const percent = Number.isFinite(n) ? `осталось ${Math.round(n)}%` : "нет данных"
  return `${top ? "5 часов" : "Недельный лимит"} - ${percent}`
}

function resetText(ms) {
  const prefix = "Ближайший сброс - "
  if (!Number.isFinite(ms) || ms <= 0) return prefix + "нет данных"
  if (ms < 60000) return prefix + "меньше минуты"
  const total = Math.floor(ms / 60000)
  const days = Math.floor(total / 1440),
    hours = Math.floor(total / 60) % 24,
    minutes = total % 60
  const parts = []
  if (days) parts.push(`${days} дн.`)
  if (hours) parts.push(`${hours} ч`)
  if (minutes) parts.push(`${minutes} мин`)
  return prefix + "через " + parts.join(" ")
}

function svgArc(top, value, dark, muted) {
  const start = top ? 220 : 190
  const sweep = top ? 100 : -200
  const coord = (degrees) => {
    const t = (degrees * Math.PI) / 180
    return `${(16 + 12.5 * Math.cos(t)).toFixed(4)} ${(16 + 12.5 * Math.sin(t)).toFixed(4)}`
  }
  const path = (n, color, alpha) => {
    const length = (sweep * n) / 100
    return `<path d="M ${coord(start)} A 12.5 12.5 0 ${Math.abs(length) > 180 ? 1 : 0} ${top ? 1 : 0} ${coord(start + length)}" stroke="${color}" stroke-opacity="${alpha}" stroke-width="2" stroke-linecap="round" fill="none"/>`
  }
  const track = path(100, dark ? "#ffffff" : "#000000", 0.2)
  const progress = value > 0 ? path(value, dark ? "#cdcdcd" : "#353535", muted ? 0.35 : 1) : ""
  const viewSize = (27 * 32) / ringDiameter
  const startAt = 16 - viewSize / 2
  return `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="${startAt} ${startAt} ${viewSize} ${viewSize}">${track}${progress}</svg>`
}

module.exports = plugin.defineWindow((ctx) => {
  const server = ctx.GetService("Server")
  const images = ctx.GetService("Images")
  const toast = ctx.GetService("Toast")
  const system = ctx.GetService("System")
  const signal = ctx.CreateSignal()
  const cache = new Map()
  let state,
    slot,
    phase = "setup",
    lastReport = ""
  let accounts,
    panelStatus = ""
  function invalidate() {
    if (!slot) slot = addToolbar()
    signal.Fire()
    slot.Refresh()
  }
  let busy = false,
    again = false,
    check = false,
    retryPending = false,
    failures = 0
  function report() {
    const value = `${phase} rows=${state?.rows?.length} 5h=${state?.primary} week=${state?.secondary} ${panelStatus}`
    if (value === lastReport) return
    lastReport = value
    task.spawn(async () => {
      try {
        await server.RpcAsync(
          "local-openai-rotation",
          "display",
          { phase: value.slice(0, 160) },
          { server: "local" },
        )
      } catch {}
    })
  }
  let resetTimer, expiryTimer
  const resets = { primary: "", secondary: "" }
  const coverage = { primary: "", secondary: "" }
  function countdown() {
    resetTimer?.cancel()
    resetTimer = undefined
    const now = system.Now()
    let wait = Infinity,
      changed = false,
      first = Infinity
    for (const key of ["primary", "secondary"]) {
      let nearest = Infinity
      for (const row of state.rows) {
        const at = row[key + "Reset"]
        if (Number.isFinite(at) && at > now && at < nearest) nearest = at
      }
      const remaining = nearest - now
      const text = resetText(remaining)
      if (text !== resets[key]) {
        resets[key] = text
        changed = true
      }
      if (!Number.isFinite(nearest)) continue
      first = Math.min(first, nearest)
      wait = Math.min(wait, remaining < 60000 ? remaining : remaining % 60000)
    }
    if (Number.isFinite(wait))
      resetTimer = task.delay((wait + 100) / 1000, () => {
        resetTimer = undefined
        if (countdown()) invalidate()
        if (system.Now() >= first) task.spawn(() => refresh(true))
      })
    return changed
  }
  function redraw(next) {
    let changed = !slot || !state || next.rows.length !== state.rows.length
    for (const key of ["primary", "secondary"]) {
      const count = next.rows.filter((row) => Number.isFinite(row[key])).length
      const suffix = count && count < next.rows.length ? ` · ${count}/${next.rows.length}` : ""
      if (coverage[key] !== suffix) changed = true
      coverage[key] = suffix
      if (state && next[key] === state[key]) continue
      changed = true
      for (const dark of [true, false])
        for (const muted of [true, false]) {
          const k = key + dark + muted
          const image = images.FromSvg(svgArc(key === "primary", next[key], dark, muted))
          const prev = cache.get(k)
          cache.set(k, image)
          if (prev != null) images.Release(prev)
        }
    }
    const rowsChanged =
      accounts &&
      (state?.autoResume !== next.autoResume ||
        state?.waiting !== next.waiting ||
        JSON.stringify(state?.rows) !== JSON.stringify(next.rows))
    state = next
    expiryTimer?.cancel()
    const expires = next.rows.reduce((at, row) =>
      Number.isFinite(row.at) && (Number.isFinite(row.primary) || Number.isFinite(row.secondary))
        ? Math.min(at, row.at + 600000)
        : at, Infinity)
    expiryTimer = Number.isFinite(expires)
      ? task.delay(Math.max(1, (expires - system.Now() + 100) / 1000), () => task.spawn(refresh))
      : undefined
    if (countdown() || changed) invalidate()
    if (rowsChanged) accounts.refresh()
  }
  async function refresh(verify = false) {
    check ||= verify === true
    if (busy) {
      again = true
      return
    }
    busy = true
    const input = { verify: check }
    check = false
    try {
      const res = await server.RpcAsync("local-openai-rotation", "limits", input, { server: "local" })
      const next = res.json?.output ?? res.json
      if (!res.ok || !next?.rows) throw Error("No response")
      redraw(next)
      failures = 0
    } catch (e) {
      phase = `refresh: ${String(e.message).slice(0, 100)}`
      if (!retryPending) {
        retryPending = true
        task.delay(Math.min(30, 2 ** failures), () => {
          retryPending = false
          if (failures) task.spawn(refresh)
        })
        failures = Math.min(5, failures + 1)
      }
    } finally {
      busy = false
      if (again) {
        again = false
        task.defer(refresh)
      }
      task.delay(0.5, report)
    }
  }
  function arc(key, dark, reduced, selected) {
    const image = cache.get(key + dark + !!(selected && selected !== key))
    return ui.box(
      { key, w: 32, h: 32, pin: { left: 0, top: 0 }, scale: selected === key && !reduced ? 1.08 : 1 },
      [image != null ? ui.image({ w: 32, h: 32, image, fadeIn: false }) : null],
    )
  }
  function meter(dark, reduced) {
    const pair = (selected) => ["primary", "secondary"].map((k) => arc(k, dark, reduced, selected))
    function hint(title, reset) {
      return ui.frame(
        {
          key: "tip",
          pin: { left: 36, top: -5 },
          direction: "col",
          h: 42,
          px: 6,
          gap: 0,
          align: "start",
          justify: "center",
          fill: "surface-1",
          border: "border-weak",
          borderWidth: 1,
          radius: 6,
          shadow: "raised",
          raise: true,
        },
        [
          ui.text(title, { size: 12, weight: "regular", lineHeight: 16, noWrap: true, color: "text-chrome" }),
          ui.text(reset, { size: 12, weight: "regular", lineHeight: 16, noWrap: true, color: "text-chrome" }),
        ],
      )
    }
    function target(key, top, h) {
      const title = description(key === "primary", state?.[key]) + coverage[key]
      return ui.box(
        {
          key: `hit-${key}`,
          w: 32,
          h,
          hoverGroup: true,
          cursor: "default",
          label: title + "\n" + resets[key],
        },
        [
          ui.box(
            { key: "active", w: 32, h: 32, pin: { left: 0, top: -top }, revealOnHover: true, raise: true },
            [
              ui.box({
                key: "disc",
                w: highlightDiameter,
                h: highlightDiameter,
                pin: { left: highlightInset, top: highlightInset },
                radius: highlightDiameter / 2,
                fill: dark ? "#30343A" : "#EBEBEB",
              }),
              ...pair(key),
              hint(title, resets[key]),
            ],
          ),
        ],
      )
    }
    return ui.col(
      {
        key: "quota",
        w: 32,
        h: 32,
        gap: 0,
        raise: true,
        onHover: (e) => {
          if (e.entered) task.defer(() => refresh(true))
        },
      },
      [...pair(null), target("primary", 0, 12), target("secondary", 12, 20)],
    )
  }
  server.OnEvent("rpc.local-openai-rotation.notice", { server: "local" }).Connect(({ data }) => {
    if (typeof data?.message !== "string") return
    if (data.stop) toast.Error("OpenAI", data.message)
    else toast.Info("OpenAI", data.message)
    task.spawn(refresh)
  })
  for (const name of ["rpc.local-openai-rotation.changed", "integration.", "credential."])
    server.OnEvent(name, { server: "local" }).Connect(() => task.spawn(refresh))
  ctx.FocusChanged.Connect((focused) => {
    if (focused) task.spawn(() => refresh(true))
  })
  server.Connected?.Connect((connected) => {
    if (connected) task.spawn(refresh)
  })
  const addToolbar = () =>
    ctx.AddSlot({
      id: "limits",
      at: "composer.toolbar",
      order: 1000,
      render(view) {
        if (!server.IsLocal()) return null
        const dark = view.dark,
          reduced = view.reducedMotion
        try {
          const node = view.Memo("quota", `${signal.Version()}:${dark}:${reduced}`, () =>
            meter(dark, reduced),
          )
          phase = `native ${cache.size} right`
          return node
        } catch (e) {
          phase = String(e.message).slice(0, 100)
          return ui.progressCircle({
            percentage: state?.primary ?? 0,
            size: 22,
            help: description(true, state?.primary),
          })
        }
      },
    })
  if (ctx.AddSettingsPage) {
    try {
      accounts = require("./accounts")(
        ctx,
        () => state,
        () => refresh(true),
      )
      panelStatus = `settings:${ctx.GetService("I18n").T("title")}`
    } catch (e) {
      panelStatus = `settings error: ${String(e.message).slice(0, 90)}`
    }
  }
  task.spawn(refresh)
  for (const delay of [0.5, 2, 5, 10, 20]) {
    task.delay(delay, () => {
      if (state && (!state.rows.length || state.rows.some((row) => row.primary == null || row.secondary == null)))
        task.spawn(refresh)
    })
  }
  task.delay(3, report)
})
