import { profileLookup, percent, syncProfiles, readUsage } from "./profiles.js"
function windowLeft(headers, name) {
  const raw = headers.get(`x-codex-${name}-used-percent`)
  if (!raw?.trim() || !Number.isFinite(+raw) || +raw < 0 || +raw > 100) return null
  const reset = Number(headers.get(`x-codex-${name}-reset-at`)) * 1000
  return {
    left: 100 - Number(raw),
    reset: Number.isFinite(reset) && reset > 0 ? reset : null,
    until: Math.min(reset > 0 ? reset : Infinity, Date.now() + 300000),
  }
}

export function meter(storage, folder = null, profileKey = profileLookup(folder)) {
  const memory = new Map()
  const save = async (id, value) => {
    memory.set(id, value)
    if (storage) await storage.set(`usage-${id}`, value).catch(() => {})
  }
  const load = async (id) => (await storage?.get(`usage-${id}`).catch(() => null)) ?? memory.get(id)
  return {
    ref: profileKey,
    async observe(id, headers) {
      const observed = {}
      for (const name of ["primary", "secondary"]) {
        const minutes = Number(headers.get(`x-codex-${name}-window-minutes`))
        if (minutes === 300) observed.primary = windowLeft(headers, name)
        if (minutes === 10080) observed.secondary = windowLeft(headers, name)
      }
      if (!observed.primary && !observed.secondary) return false
      const previous = await load(id)
      const at = Date.now()
      const window = (k) => (observed[k] ? { ...observed[k], at } : (previous?.[k] ?? null))
      await save(id, { primary: window("primary"), secondary: window("secondary"), at })
      return true
    },
    async record(id, reason, retryAfterMs) {
      const previous = await load(id)
      const at = Date.now()
      await save(id, {
        reason,
        at,
        until: at + (retryAfterMs > 0 ? retryAfterMs : 60000),
        primary: previous?.primary ?? null,
        secondary: previous?.secondary ?? null,
      })
    },
    async clearFailure(id) {
      const previous = await load(id)
      if (previous?.reason)
        await save(id, {
          primary: previous.primary ?? null,
          secondary: previous.secondary ?? null,
          at: previous.at,
        })
    },
    async snapshot(accounts, current, numbers) {
      const ids = new Set(accounts.map((c) => c.id))
      for (const id of memory.keys()) if (!ids.has(id)) memory.delete(id)
      const names = folder ? await syncProfiles(folder, accounts, numbers, profileKey).catch(() => ({})) : {}
      const rows = await Promise.all(
        accounts.map(async (c) => {
          const key = profileKey(c.id)
          const name = names[key] ?? null
          const [info, profile] = await Promise.all([load(c.id), readUsage(folder, key, name)])
          const web = profile?.at ? profile : null
          const now = Date.now()
          const value = (k) => {
            if (folder && !web) return null
            const header = info?.[k]
            if (header?.until > now && (!web || (header.at ?? info.at) > web.at)) return percent(header.left)
            return web?.[k] ?? null
          }
          const primary = value("primary"),
            secondary = value("secondary")
          const reset = (k, left, minutes) => {
            if (left === null) return null
            const valid = (t) => Number.isSafeInteger(t) && t > now && t <= now + (minutes + 2) * 60000
            const header = info?.[k],
              site = web?.[k + "Reset"]
            if (
              header?.until > now &&
              valid(header.reset) &&
              (!valid(site) || (header.at ?? info.at) > web.at)
            )
              return header.reset
            return valid(site) ? site : null
          }
          let reason = null
          if (c.status?.status === "needs_auth") reason = "Нужен вход"
          else if (info?.reason && (info.until ?? info.at + 60000) > now) reason = info.reason
          else if (primary === 0 || secondary === 0) reason = "Лимит"
          return {
            number: numbers.get(c.id),
            ref: key,
            name: profile?.name ?? name,
            confirmed: !folder || !!profile,
            active: c.id === current?.id,
            reason,
            primary,
            secondary,
            availableResets: web?.availableResets ?? null,
            primaryReset: reset("primary", primary, 300),
            secondaryReset: reset("secondary", secondary, 10080),
            at: folder ? web?.at ?? null : info?.at ?? null,
          }
        }),
      )
      const mean = (k) => {
        const known = rows.filter((r) => Number.isFinite(r[k]))
        return known.length ? known.reduce((sum, r) => sum + r[k], 0) / known.length : null
      }
      return { rows, primary: mean("primary"), secondary: mean("secondary") }
    },
  }
}
