import { meter } from "./limits.js"
import { usageFolder, connectUsage, profileLookup } from "./profiles.js"
import { accountDirectory, oauth } from "./accounts.js"
import { registerRotation } from "./rotation.js"
import { id, rpc } from "./rpc.js"
const instances = (globalThis[Symbol.for(`${id}.queues`)] ??= new Map())

export default {
  id,
  async setup(ctx) {
    let folder = ctx.storage ? usageFolder() : null,
      profileKey
    try {
      profileKey = profileLookup(folder)
    } catch {
      folder = null
    }
    const usage = meter(ctx.storage, folder, profileKey)
    const { list, active } = accountDirectory(ctx)
    let phase = "waiting"
    let bridge, resume
    const preference = "auto-resume-on-quota"
    const readEnabled = async () => (await ctx.storage?.get(preference)) === true
    const enabled = await readEnabled().catch(() => false)
    const queues = () => [...instances].filter(([, path]) => path === folder).map(([queue]) => queue)
    function status() {
      const current = resume?.status() ?? { autoResume: enabled, waiting: 0 }
      if (folder) current.waiting = queues().reduce((sum, queue) => sum + queue.status().waiting, 0)
      return current
    }
    let snapshots = Promise.resolve()
    function snapshot() {
      const result = snapshots.then(async () => {
        const [{ accounts, numbers }, current] = await Promise.all([list(), active()])
        return usage.snapshot(accounts, current, numbers)
      })
      snapshots = result.then(
        () => {},
        () => {},
      )
      return result
    }
    const { events } = await ctx.rpc.register(rpc, {
      async display(input) {
        if (input.phase) phase = input.phase.slice(0, 160)
        return { phase }
      },
      async limits(input = {}) {
        if (input.verify) bridge?.request()
        const [data] = await Promise.all([snapshot(), resume?.sync()])
        return { ...data, ...status() }
      },
      async autoResume({ enabled }) {
        if (!resume || typeof enabled !== "boolean" || !ctx.storage) throw Error("Settings unavailable")
        await ctx.storage.set(preference, enabled)
        resume.configure(enabled)
        if (folder) for (const queue of queues()) if (queue !== resume) queue.configure(enabled)
        await bridge?.request(null, "preference")
        await events.emit("changed", {}).catch(() => {})
        return status()
      },
      async manage({ ref, action }) {
        if (!folder || !bridge) return { ok: false }
        if (action === "refresh") return { ok: await bridge.request(null, "refresh") }
        if (!["open", "reset"].includes(action) || !/^[a-f0-9]{32}$/.test(ref)) return { ok: false }
        const row = (await snapshot()).rows.find((r) => r.ref === ref)
        if (!row || (action === "reset" && !(row.availableResets > 0))) return { ok: false }
        const account = (await list()).accounts.find((c) => profileKey(c.id) === ref)
        if (!account) return { ok: false }
        return { ok: await bridge.request(account.id, action === "reset" ? "showreset" : "showusage") }
      },
      async status(input) {
        const accounts = (await list()).accounts.length
        const connected = oauth(await active())
        if (input.notify)
          await events.emit("notice", {
            message: `Ротация OpenAI: подключено аккаунтов — ${accounts}. Активный аккаунт не менялся.`,
            stop: false,
          })
        return { accounts, active: connected }
      },
    })
    bridge = await connectUsage(
      folder,
      () => {
        resume?.check()
        return events.emit("changed", {})
      },
      profileKey,
    ).catch(() => null)
    const notify = async (message, stop = false) => {
      try {
        await events.emit("notice", { message, stop })
      } catch {}
    }
    resume = await registerRotation(ctx, { list, active, usage, bridge, notify, events, snapshot, enabled, readEnabled })
    if (folder) instances.set(resume, folder)
    return () => {
      instances.delete(resume)
      resume.close()
      bridge?.close()
    }
  },
}
