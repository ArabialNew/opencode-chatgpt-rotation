((sample, expected, count, phase) => {
  if (location.origin !== "https://chatgpt.com" || location.pathname !== "/settings/usage") return "stop"
  const data = sample()
  if (!data || data.identity !== expected || data.availableResets !== count) return "stop"
  const text = (node) => (node.innerText || node.ariaLabel || "").replace(/\s+/g, " ").trim()
  const visible = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility === "visible"
  const buttons = (root) => Array.from(root.querySelectorAll("button,[role=button]")).filter(visible)
  const action = /^(?:use (?:a |1 )?(?:usage |limit |usage limit )?reset|reset (?:usage )?limits?|использовать (?:один |1 )?сброс(?: лимита(?: использования)?)?|сбросить лимит(?:ы)?(?: использования)?|применить сброс)$/i
  const both = /^(?:both(?: limits)?|reset both(?: limits)?|оба(?: лимита)?|сбросить оба(?: лимита)?)$/i
  const confirm = /^(?:confirm(?: reset)?|reset|подтвердить(?: сброс)?|сбросить)$/i
  const heading = /^(?:сброс лимита использования|usage limit resets?|usage resets?|limit resets?)$/i
  const dialogs = Array.from(document.querySelectorAll("dialog[open],[role=dialog],[role=alertdialog]"))
    .filter((d) => visible(d) && !d.querySelector("dialog[open],[role=dialog],[role=alertdialog]"))
    .filter((d) => !/(?:доступно|available)\s*:?\s*\d+/i.test(text(d)) || !/(?:история|history|credits|кредиты)/i.test(text(d)))
  const press = (items) => {
    if (items.length !== 1) return "stop"
    const button = items[0]
    if (button.matches(":disabled") || button.closest('[aria-disabled=true],[inert]')) return "stop"
    button.click()
    return "pressed"
  }
  if (phase === "start") {
    if (dialogs.length || !Number.isFinite(data.primary) || !Number.isFinite(data.secondary) ||
        (data.primary === 100 && data.secondary === 100)) return "stop"
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      if (!heading.test(walker.currentNode.textContent.trim())) continue
      let section = walker.currentNode.parentElement
      if (!visible(section)) continue
      while (section && section !== document.body) {
        const content = text(section)
        if (/credits|кредиты/i.test(content)) return "stop"
        if (/(?:доступно|available)\s*:?\s*\d+/i.test(content)) {
          const candidates = buttons(section).filter((b) => action.test(text(b)) || both.test(text(b)) ||
            /^(?:use|использовать)$/i.test(text(b)))
          if (candidates.length) return press(candidates)
        }
        section = section.parentElement
      }
    }
    return "stop"
  }
  if (!dialogs.length) return "wait"
  if (dialogs.length !== 1) return "stop"
  const dialog = dialogs[0]
  const content = text(dialog)
  if (!/(?:reset|сброс)/i.test(content) || !/(?:limit|usage|лимит|использовани)/i.test(content) ||
      /(?:purchase|buy|credit|оплат|купить|кредит)/i.test(content)) return "stop"
  const options = Array.from(dialog.querySelectorAll("input,[role=radio],[role=checkbox],select"))
  if (options.length) {
    const combined = options.filter((o) => both.test(text(o.closest("label") ?? o)))
    if (combined.length !== 1 || options.some((o) => !o.matches("input[type=radio],[role=radio]"))) return "stop"
    if (!combined[0].checked && combined[0].getAttribute("aria-checked") !== "true") {
      if (phase !== "confirm" || combined[0].matches(":disabled,[aria-disabled=true]")) return "stop"
      combined[0].click()
      return "selected"
    }
  }
  return press(buttons(dialog).filter((b) => confirm.test(text(b)) || action.test(text(b)) || both.test(text(b))))
})
