export const oauth = (c) => c?.type === "credential" && c.method === "oauth"
export function accountDirectory(ctx) {
  const active = () => ctx.integration.connection.active("openai")
  const list = async () => {
    const info = await ctx.integration.get({ integrationID: "openai" })
    const accounts = (info.data ?? info).connections.filter(oauth).sort((a, b) => a.id.localeCompare(b.id))
    const numbers = new Map()
    const used = new Set()
    for (const c of accounts) {
      const n = Number(/^OpenAI\s+([1-9]\d{0,5})$/i.exec(c.label)?.[1])
      if (n && !used.has(n)) {
        numbers.set(c.id, n)
        used.add(n)
      }
    }
    let n = 1
    for (const c of accounts)
      if (!numbers.has(c.id)) {
        while (used.has(n)) n++
        numbers.set(c.id, n++)
      }
    accounts.sort((a, b) => numbers.get(a.id) - numbers.get(b.id))
    return { accounts, numbers }
  }
  return { list, active }
}
