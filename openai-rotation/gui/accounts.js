const ui = require("@opencode/ui")

module.exports = function accounts(ctx, snapshot, verify) {
  const i18n = ctx.GetService("I18n")
  const server = ctx.GetService("Server")
  const system = ctx.GetService("System")
  const app = ctx.GetService("App")
  const dialog = ctx.GetService("Dialog")
  const process = ctx.GetService("Process")
  const id = "chatgpt-accounts"
  const t = (key) => i18n.T(key)
  let saving = false
  async function toggle(event) {
    const checked = event.checked
    if (saving || !server.IsLocal() || typeof checked !== "boolean") return
    saving = true
    refresh()
    try {
      const result = await server.RpcAsync(
        "local-openai-rotation",
        "autoResume",
        { enabled: checked },
        { server: "local" },
      )
      if (!result.ok || (result.json?.output ?? result.json)?.autoResume !== checked) throw Error()
      await verify()
    } catch {
      ctx.GetService("Toast").Error(t("resume"), t("saveFailed"))
    } finally {
      saving = false
      refresh()
    }
  }
  function resumeCard() {
    const state = snapshot()
    const waiting = state?.waiting ?? 0
    const title = waiting > 0 ? `${t("resume")} · ${t("waiting")}: ${i18n.Number(waiting)}` : t("resume")
    return ui.settingsList({ w: "full" }, [
      ui.settingsRow(
        { id: "auto-resume", title, description: t("resumeHint") },
        ui.switch({
          checked: state?.autoResume === true,
          disabled: saving || typeof state?.autoResume !== "boolean",
          label: t("resume"),
          onChange: toggle,
        }),
      ),
    ])
  }
  let page,
    pending = "",
    error = false,
    started = 0,
    timeout,
    restoring,
    frame,
    reduced = false
  function advance() {
    frame = undefined
    if (!restoring) return
    if (reduced || system.Now() >= restoring.end) restoring = undefined
    else frame = task.delay(1 / 60, advance)
    page?.Refresh()
  }
  function progress(row, key) {
    const target = row[key] ?? 0
    if (reduced || restoring?.ref !== row.ref || !restoring?.end) return target
    const initial = restoring[key]
    if (!Number.isFinite(initial) || target <= initial) return target
    const remaining = Math.max(0, Math.min(1, (restoring.end - system.Now()) / 250))
    return target - (target - initial) * remaining
  }
  function refresh() {
    if (restoring && !restoring.end) {
      const current = snapshot()?.rows.find((r) => r.ref === restoring.ref)
      if (!current || current.name !== restoring.name) restoring = undefined
      else if (
        ["primary", "secondary"].some(
          (key) => Number.isFinite(restoring[key]) && current[key] > restoring[key],
        )
      ) {
        restoring.end = system.Now() + 250
        advance()
      }
    }
    if (pending === "refresh" && snapshot()?.rows.every((r) => r.confirmed === false || r.at >= started)) {
      timeout?.cancel()
      timeout = undefined
      pending = ""
    }
    page?.Refresh()
  }
  async function useReset(row, name) {
    if (pending || !server.IsLocal() || !(row.availableResets > 0)) return
    pending = row.ref
    error = false
    refresh()
    try {
      const balance = `${t("balance")}: ${i18n.Number(row.availableResets)} → ${i18n.Number(row.availableResets - 1)}`
      const accepted = await dialog.ConfirmAsync({
        title: `${t("use")}?`,
        body: `${name}\n${balance}\n${t("primary")} · ${t("secondary")}`,
        confirmLabel: t("use"),
      })
      if (!accepted || !server.IsLocal()) return
      const response = await server.RpcAsync("local-openai-rotation", "limits", {}, { server: "local" })
      const fresh = (response.json?.output ?? response.json)?.rows?.find((r) => r.ref === row.ref)
      if (
        !response.ok ||
        !fresh ||
        !fresh.name ||
        fresh.name !== row.name ||
        fresh.availableResets !== row.availableResets ||
        !Number.isSafeInteger(fresh.at) ||
        system.Now() - fresh.at > 600000 ||
        !server.IsLocal()
      )
        throw Error()
      frame?.cancel()
      restoring = { ...row, end: 0 }
      const result = await process.RunAsync({
        program: "__USAGE_WINDOW__",
        args: ["--use-reset", fresh.ref, String(fresh.availableResets), String(fresh.at)],
        timeout: 35,
      })
      if (!result.ok || result.code !== 0) throw Error()
    } catch {
      ctx.GetService("Toast").Error(`${t("use")} · ${name}`, t("resetFailed"))
    } finally {
      pending = ""
      if (restoring && !restoring.end) {
        const previous = restoring
        task.delay(6, () => {
          if (previous === restoring && !previous.end) restoring = undefined
        })
      }
      refresh()
      task.spawn(verify)
    }
  }
  async function manage(action, row) {
    if (pending || !server.IsLocal()) return
    started = system.Now()
    pending = action
    error = false
    refresh()
    try {
      const input = row ? { action, ref: row.ref } : { action }
      const res = await server.RpcAsync("local-openai-rotation", "manage", input, { server: "local" })
      if (!res.ok || !(res.json?.output ?? res.json)?.ok) throw Error()
      if (action === "refresh") {
        if (pending === "refresh")
          timeout = task.delay(45, () => {
            pending = ""
            timeout = undefined
            error = true
            refresh()
          })
        return
      }
    } catch {
      error = true
    }
    pending = ""
    refresh()
    if (error) task.spawn(verify)
  }
  function limit(row, key) {
    const value = Number.isFinite(row[key]) ? progress(row, key) : null,
      at = row[key + "Reset"]
    const text = Number.isFinite(value) ? i18n.Number(value / 100, { style: "percent", maxFraction: 0 }) : "—"
    const title = t(key)
    const help = Number.isFinite(at) ? `${title} · ${i18n.Date(at, "monthDayTime")}` : title
    return ui.col({ key, w: 100, gap: 5, help, label: `${title}: ${text}` }, [
      ui.row({ w: "full", align: "center", gap: 6 }, [
        ui.text(title, { grow: 1, shrink: true, truncate: true, size: 12, color: "text-weak" }),
        ui.text(text, { size: 12, tabular: true, weight: "medium", color: "text-strong", noWrap: true }),
      ]),
      ui.progressBar({ w: "full", height: 4, tone: "neutral", value: value ?? 0, label: help }),
    ])
  }
  function account(row) {
    const n = i18n.Number(row.number)
    const name = row.name ? `${n} · ${row.name}` : `OpenAI ${n}`
    const count = row.availableResets
    const canReset = count > 0
    const description = row.confirmed === false
      ? `${t("empty")} · ChatGPT ↗`
      : `${t("balance")}: ${Number.isFinite(count) ? i18n.Number(count) : "—"}`
    const button = ui.iconButton({
      icon: "arrow-up-right",
      size: "small",
      variant: "ghost",
      label: `ChatGPT · ${name}`,
      help: `ChatGPT · ${name}`,
      disabled: !!pending,
      onPress: () => manage("open", row),
    })
    const title = row.active ? `${name} · ${t("active")}` : name
    const controls = ui.row({ align: "center", gap: 16 }, [
      limit(row, "primary"),
      limit(row, "secondary"),
      button,
    ])
    if (!canReset && pending !== row.ref)
      return ui.settingsRow({ key: row.ref, id: `account-${row.number}`, title, description }, controls)
    return ui.row({ key: row.ref, w: "full", minH: 78, py: 12, gap: 12, align: "center" }, [
      ui.col({ grow: 1, shrink: true, gap: 2 }, [
        ui.text(title, { size: 13, weight: "medium", color: "text-strong", truncate: true, help: title }),
        ui.row({ gap: 8, align: "center", wrap: true }, [
          ui.text(description, { size: 13, color: "text-weak", tabular: true }),
          ui.button({
            text: t("use"),
            icon: "outline-reset",
            size: "small",
            variant: "outline",
            label: `${t("use")} · ${name}`,
            disabled: !!pending,
            loading: pending === row.ref,
            onPress: () => useReset(row, name),
          }),
        ]),
      ]),
      controls,
    ])
  }
  function register() {
    page?.Withdraw()
    page = ctx.AddSettingsPage({
      id,
      title: t("title"),
      description: t("remaining"),
      icon: "accounts",
      entries: [
        {
          id: "auto-resume",
          title: t("resume"),
          description: t("resumeHint"),
          keywords: `ChatGPT ${t("waiting")}`,
        },
        {
          id: "account-1",
          title: t("title"),
          description: t("remaining"),
          keywords: `ChatGPT OpenAI ${t("balance")} ${t("primary")} ${t("secondary")}`,
        },
      ],
      renderActions: () =>
        ui.button({
          text: t("refresh"),
          icon: "refresh",
          size: "small",
          variant: "outline",
          loading: pending === "refresh",
          disabled: !!pending || !server.IsLocal(),
          onPress: () => manage("refresh", null),
        }),
      render(view) {
        reduced = !!view?.reducedMotion
        const rows = server.IsLocal() ? snapshot()?.rows : null
        if (!rows) return ui.text(t("empty"), { color: "text-weak", size: 13 })
        return ui.col({ w: "full", gap: 12 }, [
          error ? ui.text(t("empty"), { color: "text-weak", size: 13 }) : null,
          rows.length
            ? ui.settingsList({ w: "full" }, rows.map(account))
            : ui.text(t("empty"), { color: "text-weak", size: 13 }),
          resumeCard(),
        ])
      },
    })
  }
  register()
  i18n.Changed.Connect(register)
  app.RouteChanged.Connect((route) => {
    if (route.kind === "settings" && route.settingsPage?.endsWith(id) && server.IsLocal()) task.spawn(verify)
  })
  return { refresh }
}
