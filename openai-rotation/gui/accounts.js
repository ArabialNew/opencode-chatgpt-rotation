const ui = require("@opencode/ui")

module.exports = function accounts(ctx, snapshot, verify) {
  const i18n = ctx.GetService("I18n")
  const server = ctx.GetService("Server")
  const system = ctx.GetService("System")
  const app = ctx.GetService("App")
  const id = "chatgpt-accounts"
  const t = (key) => i18n.T(key)
  let page,
    pending = "",
    error = false,
    started = 0,
    timeout
  function refresh() {
    if (pending === "refresh" && snapshot()?.rows.every((r) => r.at >= started)) {
      timeout?.cancel()
      timeout = undefined
      pending = ""
    }
    page?.Refresh()
  }
  async function manage(action, row) {
    if (pending || !server.IsLocal()) return
    started = system.Now()
    pending = row?.ref ?? "refresh"
    error = false
    refresh()
    try {
      const input = row ? { action, ref: row.ref } : { action }
      const res = await server.RpcAsync("local-openai-rotation", "manage", input, { server: "local" })
      if (!res.ok || !(res.json?.output ?? res.json)?.ok) throw Error()
      if (action === "refresh") {
        if (pending === "refresh")
          timeout = task.delay(15, () => {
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
    const value = row[key],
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
    const description = `${t("balance")}: ${Number.isFinite(count) ? i18n.Number(count) : "—"}`
    const open = () => manage(canReset ? "reset" : "open", row)
    const button = canReset
      ? ui.button({
          text: t("use"),
          icon: "arrow-up-right",
          size: "small",
          variant: "outline",
          help: `${t("use")} · ChatGPT`,
          disabled: !!pending,
          onPress: open,
        })
      : ui.iconButton({
          icon: "arrow-up-right",
          size: "small",
          variant: "ghost",
          label: `ChatGPT · ${name}`,
          help: `ChatGPT · ${name}`,
          disabled: !!pending,
          onPress: open,
        })
    return ui.settingsRow(
      {
        key: row.ref,
        id: `account-${row.number}`,
        title: row.active ? `${name} · ${t("active")}` : name,
        description,
      },
      ui.row({ align: "center", gap: 16 }, [limit(row, "primary"), limit(row, "secondary"), button]),
    )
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
      render() {
        const rows = server.IsLocal() ? snapshot()?.rows : null
        if (!rows?.length) return ui.text(t("empty"), { color: "text-weak", size: 13 })
        return ui.col({ w: "full", gap: 12 }, [
          error ? ui.text(t("empty"), { color: "text-weak", size: 13 }) : null,
          ui.settingsList({ w: "full" }, rows.map(account)),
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
