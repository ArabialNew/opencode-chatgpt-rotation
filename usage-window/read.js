(() => {
  if (location.origin !== "https://chatgpt.com" || location.pathname !== "/settings/usage") return null
  const normalize = (s) => s.trim().replace(/\s+/g, " ")
  const lines = document.body.innerText.split(/\n/).map(normalize).filter(Boolean)
  const five = /^(?:5[-‑ ]hour limit|лимит (?:на |за )?5 (?:часов|ч)|5[-‑]часовой лимит|пятичасовой лимит)$/i
  const weekly = /^(?:weekly limit|недельный лимит|лимит (?:на|за) неделю)$/i
  const now = Date.now()
  function timestamp(text) {
    if (/^\d{4}-\d\d-\d\dT/.test(text)) return Date.parse(text)
    const ru = normalize(text).match(
      /(\d{1,2}) ([а-яё]+) (\d{4}) г\.? в (\d\d?:\d\d(?::\d\d)?) (GMT[+-]\d{1,2}(?::\d\d)?|UTC)$/i,
    )
    if (ru) {
      const month = "января февраля марта апреля мая июня июля августа сентября октября ноября декабря"
        .split(" ")
        .indexOf(ru[2].toLowerCase())
      if (month < 0) return NaN
      return Date.parse(
        `${ru[1]} ${"Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[month]} ${ru[3]} ${ru[4]} ${ru[5]}`,
      )
    }
    return Date.parse(normalize(text).replace(/ at /i, " "))
  }
  const dates = []
  for (const node of document.querySelectorAll("time,[title],[datetime]")) {
    const text = node.dateTime || node.title || ""
    if (!/\d:\d\d/.test(text)) continue
    const at = timestamp(text)
    if (!Number.isFinite(at)) continue
    for (let el = node; el && el !== document.body; el = el.parentElement) {
      const parts = (el.innerText || "").split("\n").map(normalize)
      const short = parts.some((s) => five.test(s)),
        week = parts.some((s) => weekly.test(s))
      if (!short && !week) continue
      if (short !== week) dates.push({ label: short ? five : weekly, at })
      break
    }
  }
  function reset(label, section) {
    const max = (label === five ? 300 : 10080) + 2
    const exact = dates.find((d) => d.label === label && d.at <= now + max * 60000)
    if (exact) return exact.at
    const line = section.find((s) => /^(?:до сброса|сброс через|resets? in)\s*:?/i.test(s))
    if (!line) return null
    const amount = (re) => Number(line.match(re)?.[1] ?? 0)
    const minutes =
      amount(/(\d+)\s*(?:д|d)/i) * 1440 + amount(/(\d+)\s*(?:ч|h)/i) * 60 + amount(/(\d+)\s*(?:мин|m)/i)
    return minutes > 0 && minutes <= max ? (Math.floor(now / 60000) + minutes) * 60000 : null
  }
  const result = { primary: null, secondary: null }
  function read(label, key) {
    const index = lines.findIndex((s) => label.test(s))
    if (index < 0) return
    const section = []
    for (const s of lines.slice(index + 1, index + 5)) {
      if (five.test(s) || weekly.test(s)) break
      section.push(s)
    }
    for (const s of section) {
      const m = s.match(
        /^(?:(?:осталось|оста[её]тся)\s*:?\s*)?(\d{1,3}(?:[.,]\d+)?)\s*%\s*(?:left|remaining|осталось|оста[её]тся)?$/i,
      )
      if (!m || !/осталось|оста[её]тся|left|remaining/i.test(s)) continue
      const n = Number(m[1].replace(",", "."))
      if (n > 100) return
      result[key] = n
      const at = reset(label, section)
      if (at != null) result[key + "Reset"] = at
      return
    }
  }
  read(five, "primary")
  read(weekly, "secondary")
  const heading = /^(?:сброс лимита использования|usage limit resets?|usage resets?|limit resets?)$/i
  const start = lines.findIndex((s) => heading.test(s))
  if (start >= 0) {
    for (let i = start + 1; i < Math.min(lines.length, start + 7); i++) {
      if (/^(история|history|credits|кредиты)/i.test(lines[i])) break
      const m = lines[i].match(/^(?:доступно|available)(?:\s*:?\s*(\d{1,4}))?\s*:?$/i)
      if (!m) continue
      const count = m[1] ?? lines[i + 1] ?? ""
      if (/^\d{1,4}$/.test(count)) result.availableResets = Number(count)
      break
    }
  }
  const prefix = /^(?:profile for|профиль(?: пользователя| для)?)\s*[:：–—-]?\s+/i
  const names = Array.from(document.querySelectorAll("button[aria-label]"), (b) => b.ariaLabel ?? "")
    .filter((n) => prefix.test(n))
    .map((n) => n.replace(prefix, "").trim().replace(/\s+/g, " ").normalize("NFC"))
    .filter((n) => n && n.length <= 150)
  const identity = new Set(names).size === 1 ? names[0] : null
  return { ...result, identity }
})()
