import { createHash, randomUUID } from "node:crypto"
import { mkdir, readFile, writeFile, rename, rm } from "node:fs/promises"
import { join } from "node:path"
import { watch, readFileSync } from "node:fs"

const credentialKey = (id) => createHash("sha256").update(id).digest("hex").slice(0, 32)
export function profileLookup(folder) {
  if (!folder) return credentialKey
  let links
  try {
    links = JSON.parse(readFileSync(join(folder, "bindings.json"), "utf8"))
  } catch (e) {
    if (e.code === "ENOENT") return credentialKey
    throw e
  }
  const keys = Object.keys(links)
  if (
    !keys.every(
      (k) => /^[a-f0-9]{32}$/.test(k) && typeof links[k] === "string" && Object.hasOwn(links, links[k]),
    ) ||
    new Set(Object.values(links)).size !== keys.length
  )
    throw Error("Invalid ChatGPT profile bindings")
  return (id) => {
    const key = credentialKey(id)
    return links[key] ?? key
  }
}
export const percent = (n) => (Number.isFinite(n) && n >= 0 && n <= 100 ? n : null)
export function usageFolder() {
  if (!process.env.LOCALAPPDATA || process.env.ROTATION_SCENARIO) return null
  return join(process.env.LOCALAPPDATA, "OpenCodeUsage", "data")
}
export async function connectUsage(folder, notify, profileKey = profileLookup(folder)) {
  if (!folder) return { request() {}, close() {} }
  await mkdir(folder, { recursive: true })
  let debounce
  const watcher = watch(folder, { persistent: false }, (_, file) => {
    if (file !== "all.preference" && !/^[a-f0-9]{32}\.(json|confirmed)$/.test(file ?? "")) return
    if (debounce) return
    debounce = setTimeout(() => {
      debounce = undefined
      Promise.resolve().then(notify).catch(() => {})
    }, 8)
  })
  watcher.on("error", () => watcher.close())
  return {
    request(id, event = "verify") {
      const target = id ? profileKey(id) : "all"
      return writeFile(join(folder, `${target}.${event}`), "").then(
        () => true,
        () => false,
      )
    },
    close() {
      clearTimeout(debounce)
      watcher.close()
    },
  }
}
export async function syncProfiles(folder, accounts, numbers, profileKey) {
  await mkdir(folder, { recursive: true })
  const names = await readFile(join(folder, "names.json"), "utf8")
    .then(JSON.parse)
    .catch(() => ({}))
  const file = join(folder, "profiles.json")
  const body = JSON.stringify(
    accounts.map((c) => ({
      key: profileKey(c.id),
      number: numbers.get(c.id),
      label: c.label,
      name: names[profileKey(c.id)] ?? null,
    })),
  )
  if ((await readFile(file, "utf8").catch(() => "")) === body) return names
  const temp = file + "." + randomUUID()
  try {
    await writeFile(temp, body)
    await rename(temp, file)
  } finally {
    await rm(temp, { force: true }).catch(() => {})
  }
  return names
}
export async function readUsage(folder, key, expected) {
  if (!folder) return null
  try {
    const path = join(folder, key)
    const [marker, data] = await Promise.all([
      readFile(path + ".confirmed", "utf8"),
      readFile(path + ".json", "utf8").then(JSON.parse).catch(() => null),
    ])
    const name = marker === "1" ? expected : JSON.parse(marker)
    if (typeof name !== "string" || !name.trim() || (expected && name !== expected)) return null
    if (!data || (data.name !== name && !(marker === "1" && data.name == null))) return { name }
    const now = Date.now()
    if (!Number.isFinite(data.at) || data.at > now || now - data.at > 10 * 60000) return { name }
    return {
      primary: percent(data.primary),
      secondary: percent(data.secondary),
      at: data.at,
      name,
      primaryReset: data.primaryReset,
      secondaryReset: data.secondaryReset,
      availableResets:
        Number.isSafeInteger(data.availableResets) && data.availableResets >= 0 ? data.availableResets : null,
    }
  } catch {
    return null
  }
}
