export function classify({ type, status, message, response }) {
  const text = `${type} ${message} ${response?.body?.slice(0, 4096) ?? ""}`
  if (/unsupported_country|country[_ ]or[_ ]region|region is not supported|unsupported region/i.test(text))
    return { stop: "Регион не поддерживается. Запрос остановлен." }
  if (
    /content[_ ](?:policy|filter)|safety[_ ]violation|policy[_ ]violation|request refused|refusal/i.test(text)
  )
    return { stop: "Провайдер отклонил запрос. Повтор отменён." }
  if (/abort|cancel|context[_ -]?(length|overflow)/i.test(type)) return
  const quota = /usage[._ -]?limit|quota[._ -]?(?:exceeded|exhausted)|лимит использования/i.test(text)
  if (status === 429 || quota || /rate[._ -]?limit|insufficient_quota/i.test(text)) {
    const unrelated =
      /per[_ -]?minute|requests? per|tokens? per|\b[rt]pm\b|too many concurrent|insufficient_quota|invalid_grant|token_expired|authentication.failed/i.test(
        text,
      )
    return {
      reason: "исчерпан лимит",
      wait: 60000,
      quota: quota && !unrelated && ![401, 403].includes(status),
      checkBalance: status === 429 && !unrelated && !quota,
    }
  }
  if (
    /model_not_found|model.*(?:not available for|not supported (?:for|when)|not accessible)|access to (?:the )?model/i.test(
      text,
    )
  )
    return { reason: "модель недоступна", modelOnly: true, wait: 300000 }
  if (
    status === 401 ||
    /invalid_grant|token_expired|authentication.failed|needs_auth|refresh_token_reused/i.test(text)
  )
    return { reason: "нужен повторный вход", wait: 300000 }
  if (status === 403) return { stop: "Доступ запрещён. Проверьте права аккаунта." }
  if ([408, 504].includes(status) || /timed? ?out|timeout|ETIMEDOUT/i.test(text))
    return { reason: "истекло время ожидания", wait: 10000 }
  if ([500, 502, 503].includes(status) || /ECONNRESET|connection reset|socket hang up/i.test(text))
    return { reason: "сбой соединения или сервера", wait: 10000 }
}
