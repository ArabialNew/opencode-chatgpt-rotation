import test from "node:test"
import assert from "node:assert/strict"
import plugin from "./server.js"
import { meter } from "./limits.js"
import { connectUsage, profileLookup } from "./profiles.js"
import vm from "node:vm"
import { readFileSync, readdirSync } from "node:fs"
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

async function setup(unavailable = []) {
  const hooks = {},
    notices = [],
    switches = []
  const accounts = ["a", "b", "c", "d"].map((id) => ({
    id,
    type: "credential",
    method: id === "b" ? "key" : "oauth",
  }))
  let active = accounts[0]
  await plugin.setup({
    model: {
      list: async () => ({
        data: unavailable.includes(active.id)
          ? []
          : [{ providerID: "openai", id: "demo", variants: [{ id: "high" }] }],
      }),
    },
    rpc: { register: async () => ({ events: { emit: async (_, e) => notices.push(e) } }) },
    integration: { get: async () => ({ connections: accounts }), connection: { active: async () => active } },
    credential: {
      activate: async ({ credentialID }) => {
        switches.push(credentialID)
        active = accounts.find((c) => c.id === credentialID)
      },
    },
    session: { hook: (name, fn) => (hooks[name] = fn) },
  })
  const model = Object.freeze({ providerID: "openai", id: "demo", variant: "high" })
  const request = (sessionID = "s") => hooks["model.request"]({ sessionID, kind: "primary", model })
  const retry = async (status, attempt = 2, sessionID = "s", message = "") => {
    const e = { sessionID, model, attempt, error: { status, message }, decision: { retry: true, delay: 999 } }
    await hooks.retry(e)
    return e.decision
  }
  await request()
  return { accounts, notices, switches, request, retry, hooks, model }
}

test("one circuit, dynamic removal/addition, no API key", async () => {
  const t = await setup()
  assert.deepEqual(await t.retry(429), { retry: true, delay: 0 })
  t.accounts.pop()
  t.accounts.push({ ...t.accounts[0], id: "e" })
  await t.request()
  await t.retry(401, 3)
  await t.request()
  assert.equal((await t.retry(504, 4)).retry, false)
  assert.deepEqual(t.switches, ["c", "e", "a"])
  assert.ok(t.notices.at(-1).stop)
})
test("skip missing model, restore previous profile when none support it", async () => {
  const t = await setup(["c", "d"])
  assert.equal((await t.retry(429)).retry, false)
  assert.deepEqual(t.switches, ["c", "d", "a"])
  const u = await setup(["c"])
  assert.equal((await u.retry(429)).retry, true)
  assert.deepEqual(u.switches, ["c", "d"])
})
test("concurrent sessions reuse one activation", async () => {
  const t = await setup()
  await t.request("other")
  await Promise.all([t.retry(429), t.retry(429, 2, "other")])
  assert.deepEqual(t.switches, ["c"])
})
test("disabled OAuth and API keys are skipped; idle discards old retries", async () => {
  const t = await setup()
  t.accounts[2].status = { status: "needs_auth" }
  assert.deepEqual(await t.retry(401), { retry: true, delay: 0 })
  assert.deepEqual(t.switches, ["d"])
  await t.hooks["experimental.idle"]({ sessionID: "s" })
  assert.equal((await t.retry(429, 3)).delay, 999)
  assert.deepEqual(t.switches, ["d"])
})
test("a removed original profile is never restored, even on exhaustion", async () => {
  const t = await setup()
  await t.retry(429)
  t.accounts.shift()
  await t.request()
  await t.retry(503, 3)
  await t.request()
  assert.equal((await t.retry(429, 4)).retry, false)
  assert.deepEqual(t.switches, ["c", "d"])
})
test("regional and policy stop; unknown error keeps default", async () => {
  const t = await setup()
  for (const reason of ["country or region is not supported", "content_policy_violation"])
    assert.equal((await t.retry(400, 2, "s", reason)).retry, false)
  assert.equal((await t.retry(400)).delay, 999)
  assert.deepEqual(t.switches, [])
})
test("HTTP 200 followed by ChatGPT quota error after a completed step", async () => {
  const t = await setup()
  for (let step = 0; step < 2; ++step) {
    await t.request()
    const e = { model: t.model, sessionID: "s", kind: "primary", response: new Response("", { status: 200 }) }
    await t.hooks["http.response"]?.(e)
  }
  assert.deepEqual(
    await t.retry(
      undefined,
      2,
      "s",
      "ChatGPT usage limit reached. Check ChatGPT Settings → Usage for details.",
    ),
    { retry: true, delay: 0 },
  )
  assert.deepEqual(t.switches, ["c"])
})
test("native toast and composer ring reflect four profiles", async () => {
  const t = await setup()
  await t.retry(429)
  let text,
    slot,
    update,
    slots = 0,
    notice
  let version = 0,
    refreshes = 0
  const rows = [1, 2, 3, 4].map((number) => ({
    number,
    active: number === 2,
    reason: number === 1 ? "лимит" : null,
  }))
  const now = Date.now()
  rows[0].primaryReset = now + 4 * 3600000
  rows[1].primaryReset = now + 83 * 60000
  rows[2].secondaryReset = now + ((2 * 24 + 5) * 60 + 9) * 60000
  rows[3].secondaryReset = now + 6 * 86400000
  const services = {
    System: { Now: () => now },
    Images: { FromSvg: (s) => s, Release() {} },
    Toast: { Info: (_, s) => (text = s) },
    Server: {
      IsLocal: () => true,
      RpcAsync: async () => ({ ok: true, json: { rows, primary: 74.5, secondary: 38.25 } }),
      OnEvent: (name) => ({
        Connect: (fn) => {
          if (name === "rpc.local-openai-rotation.notice") notice = fn
        },
      }),
    },
  }
  const ui = new Proxy({}, { get: (_, name) => (props, children) => ({ name, props, children }) })
  const ctx = {
    GetService: (s) => services[s],
    CreateSignal: () => ({
      Version: () => version,
      Fire() {
        version++
      },
    }),
    AddSlot: (s) => {
      slots++
      slot = s
      return {
        Refresh() {
          refreshes++
        },
      }
    },
    FocusChanged: { Connect() {} },
  }
  vm.runInNewContext(readFileSync(new URL("./gui/init.js", import.meta.url), "utf8"), {
    module: {},
    task: {
      spawn: (f) => {
        update = f()
      },
      delay() {},
      defer: (f) => queueMicrotask(f),
    },
    require: (name) => (name === "@opencode/ui" ? ui : { defineWindow: (fn) => fn(ctx) }),
  })
  await update
  notice({ data: t.notices[0] })
  await update
  assert.match(text, /№1.*№2/)
  assert.equal(slot.at, "composer.toolbar")
  assert.equal(slots, 1)
  const view = { dark: true, Memo: (k, v, f) => f() }
  const rendered = JSON.stringify(slot.render(view, { server: "local" }))
  assert.match(rendered, /5 часов - осталось 75%/)
  assert.match(rendered, /Недельный лимит - осталось 38%/)
  assert.doesNotMatch(rendered, /3\/4|4\/4/)
  const props = { compact: false, sessionId: undefined }
  const meter = () => slot.render(view, props)
  const render = () => meter().children
  const svg = (i) => render()[i].children[0].props.image
  for (const [i, fraction] of [0.745, 0.3825].entries()) {
    const [x, y, w, h] = svg(i)
      .match(/viewBox="([^"]+)"/)[1]
      .split(" ")
      .map(Number)
    assert.equal(x + w / 2, 16)
    assert.equal(y + h / 2, 16)
    assert.equal(Math.round((27 * render()[i].props.w) / w), 22)
    assert.equal(render()[i + 2].props.w, 32)
    assert.match(svg(i), /stroke="#cdcdcd"/)
    assert.match(svg(i), /stroke-width="2"/)
    assert.match(svg(i), i === 0 ? /A 12.5 12.5 0 0 1/ : /A 12.5 12.5 0 1 0/)
    const angle = ((i === 0 ? 220 + 100 * fraction : 190 - 200 * fraction) * Math.PI) / 180
    assert.ok(svg(i).includes((16 + 12.5 * Math.cos(angle)).toFixed(4)))
    assert.ok(svg(i).includes((16 + 12.5 * Math.sin(angle)).toFixed(4)))
  }
  const active = (i) => render()[i + 2].children[0]
  assert.equal(refreshes, version)
  for (const [i, title] of ["5 часов - осталось 75%", "Недельный лимит - осталось 38%"].entries()) {
    assert.equal(render()[i + 2].props.hoverGroup, true)
    assert.equal(render()[i + 2].props.cursor, "default")
    assert.equal(active(i).props.revealOnHover, true)
    const [disc, upper, lower, tip] = active(i).children
    assert.deepEqual({ ...tip.props.pin }, { left: 36, top: -5 })
    assert.equal(disc.props.w, 32)
    assert.ok(Number.isInteger(disc.props.pin.left))
    assert.ok(Number.isInteger(disc.props.pin.top))
    for (const arc of [upper, lower]) {
      assert.equal(arc.props.pin.left + arc.props.w / 2, disc.props.pin.left + disc.props.radius)
      assert.equal(arc.props.pin.top + arc.props.h / 2, disc.props.pin.top + disc.props.radius)
    }
    assert.equal(disc.props.h, disc.props.w)
    assert.equal(disc.props.radius, disc.props.w / 2)
    assert.equal(disc.props.pin.left + disc.props.radius, 16)
    assert.equal(disc.props.pin.top + disc.props.radius, 16)
    assert.equal(tip.children[0].props, title)
    const reset = "Ближайший сброс - через " + ["1 ч 23 мин", "2 дн. 5 ч 9 мин"][i]
    assert.equal(tip.children[1].props, reset)
    assert.equal(render()[i + 2].props.label, title + "\n" + reset)
    assert.equal(tip.props.direction, "col")
    assert.equal(tip.name, "frame")
    assert.equal(tip.props.h, 42)
    assert.equal(tip.props.radius, 6)
    assert.equal(tip.props.fill, "surface-1")
    assert.equal(tip.props.border, "border-weak")
    assert.equal(tip.children[0].children.size, 12)
    assert.equal(tip.children[0].children.color, "text-chrome")
    assert.equal([upper, lower][i].props.scale, 1.08)
    assert.equal([upper, lower][1 - i].props.scale, 1)
    assert.match([upper, lower][1 - i].children[0].props.image, /stroke-opacity="0.35"/)
  }
  assert.doesNotMatch(rendered, /helpOpen|onPress|tooltip|"pointer"/)
  props.sessionId = "existing"
  props.compact = true
  for (const i of [0, 1]) assert.deepEqual({ ...active(i).children[3].props.pin }, { left: 36, top: -5 })
  view.reducedMotion = true
  assert.equal(active(0).children[1].props.scale, 1)
  services.Server.IsLocal = () => false
  assert.equal(slot.render(view, { server: "remote" }), null)
})

test("toolbar waits for a successful initial RPC and recovers after a service restart", async () => {
  let slot,
    connected,
    request,
    available = false,
    primary = 38.5,
    slots = 0
  const timers = []
  const services = {
    System: { Now: Date.now },
    Images: { FromSvg: (s) => s, Release() {} },
    Server: {
      IsLocal: () => true,
      OnEvent: () => ({ Connect() {} }),
      Connected: {
        Connect: (fn) => {
          connected = fn
        },
      },
      RpcAsync: async () =>
        available ? { ok: true, json: { rows: [{}], primary, secondary: 40.5 } } : { ok: false },
    },
  }
  const ui = new Proxy({}, { get: (_, name) => (props, children) => ({ name, props, children }) })
  const ctx = {
    GetService: (k) => services[k],
    FocusChanged: { Connect() {} },
    CreateSignal: () => ({ Fire() {}, Version: () => 1 }),
    AddSlot: (s) => {
      slot = s
      slots++
      return { Refresh() {} }
    },
  }
  vm.runInNewContext(readFileSync(new URL("./gui/init.js", import.meta.url), "utf8"), {
    module: {},
    task: {
      spawn: (f) => {
        request = f()
      },
      delay: (s, f) => {
        if (s === 1) timers.push(f)
      },
      defer: queueMicrotask,
    },
    require: (name) => (name === "@opencode/ui" ? ui : { defineWindow: (f) => f(ctx) }),
  })
  await request
  assert.equal(slots, 0)
  const recover = async () => {
    assert.equal(timers.length, 1)
    available = true
    timers.shift()()
    await request
    assert.equal(slots, 1)
  }
  await recover()
  const labels = () =>
    slot
      .render({ dark: true, Memo: (k, v, f) => f() }, {})
      .children.slice(2)
      .map((c) => c.props.label)
      .join(" ")
      .replaceAll("\n", " ")
  assert.match(labels(), /осталось 39%.*осталось 41%/)
  available = false
  connected(true)
  await request
  assert.match(labels(), /осталось 39%/)
  primary = 21.25
  await recover()
  assert.match(labels(), /осталось 21%.*осталось 41%/)
})

test("Desktop app module starts one hidden helper per launch and cancels pending restarts on quit", () => {
  const script = readFileSync(new URL("./gui/app.js", import.meta.url), "utf8")
  const starts = []
  for (let launch = 1; launch <= 2; launch++) {
    let dispose, exit, retry
    const process = {
      Spawn: (spec) => {
        starts.push(spec)
        return {
          Exited: {
            Connect(fn) {
              exit = fn
            },
          },
        }
      },
    }
    const ctx = {
      GetService: (name) => (name === "Process" ? process : null),
      Disposing: {
        Connect(fn) {
          dispose = fn
        },
      },
    }
    vm.runInNewContext(script, {
      module: {},
      require: () => ({ defineApp: (fn) => fn(ctx) }),
      task: {
        delay: (_, fn) => {
          retry = fn
        },
      },
    })
    assert.equal(starts.length, launch)
    assert.deepEqual([...starts.at(-1).args], ["--background"])
    assert.equal(starts.at(-1).detached, false)
    exit({ code: 1 })
    dispose()
    retry()
    assert.equal(starts.length, launch)
  }
})
test("the first fresh reading fills the ring without counting missing profiles as zero", async () => {
  const m = meter()
  const accounts = ["a", "b", "c", "d"].map((id) => ({ id }))
  const nums = new Map(accounts.map((c, i) => [c.id, i + 1]))
  const snap = () => m.snapshot(accounts, accounts[0], nums)
  const headers = new Headers({
    "x-codex-primary-used-percent": "40",
    "x-codex-secondary-used-percent": "20",
    "x-codex-primary-window-minutes": "300",
    "x-codex-secondary-window-minutes": "10080",
  })
  for (const a of accounts.slice(0, 3)) await m.observe(a.id, headers)
  assert.equal((await snap()).primary, 60)
  assert.equal((await snap()).rows[3].primary, null)
  await m.observe("d", headers)
  assert.equal((await snap()).primary, 60)
  assert.equal((await snap()).secondary, 80)
  await m.record("a", "лимит", null)
  assert.equal((await snap()).rows[0].reason, "лимит")
  accounts.shift()
  assert.equal((await snap()).primary, 60)
  assert.equal((await snap()).rows.length, 3)
})
test("independent windows from Russian Usage, stale rows and profile removal", async () => {
  const dir = await mkdtemp(join(tmpdir(), "usage-test-"))
  try {
    const source = readFileSync(new URL("../usage-window/read.js", import.meta.url), "utf8")
    const values = [
      [100, 52],
      [100, 38],
      [44, 34],
      [100, 69],
    ]
    const users = values.map((_, i) => ({ id: `demo${i}` }))
    const m = meter(null, dir)
    const snapshot = () => m.snapshot(users, users[0], new Map(users.map((u, i) => [u.id, i + 1])))
    await snapshot()
    const profiles = JSON.parse(await readFile(join(dir, "profiles.json"), "utf8"))
    for (const [i, [a, b]] of values.entries()) {
      const innerText = `Пятичасовой лимит\nДо сброса: 4 ч 8 мин\nОстается ${a}%\nНедельный лимит\nДо сброса: 4 дн.\nОстаётся ${b}%`
      const result = vm.runInNewContext(source, {
        location: { origin: "https://chatgpt.com", pathname: "/settings/usage" },
        document: { body: { innerText }, querySelectorAll: () => [] },
      })
      const name = `Demo ${i}`
      await writeFile(join(dir, profiles[i].key + ".confirmed"), JSON.stringify(name))
      await writeFile(
        join(dir, profiles[i].key + ".json"),
        JSON.stringify({ ...result, name, at: Date.now() }),
      )
    }
    const data = await snapshot()
    assert.equal(data.primary, 86)
    assert.equal(data.secondary, 48.25)
    const file = join(dir, profiles[3].key + ".json")
    await writeFile(file, JSON.stringify({ name: "Demo 3", primary: 100, secondary: null, at: Date.now() }))
    assert.equal((await snapshot()).primary, 86)
    assert.equal((await snapshot()).secondary, 124 / 3)
    await writeFile(
      file,
      JSON.stringify({ name: "Demo 3", primary: 100, secondary: 100, at: Date.now() - 700000 }),
    )
    assert.equal((await snapshot()).primary, 244 / 3)
    assert.equal((await snapshot()).rows[3].primary, null)
    users.pop()
    assert.equal((await snapshot()).secondary, 124 / 3)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("Usage accepts new names, not a substring or a different website", () => {
  const source = readFileSync(new URL("../usage-window/read.js", import.meta.url), "utf8")
  const read = (ariaLabel, origin = "https://chatgpt.com") =>
    vm.runInNewContext(source, {
      location: { origin, pathname: "/settings/usage" },
      document: {
        body: { innerText: "5-hour limit\n36% left\nWeekly limit\n32% remaining" },
        querySelectorAll: () => [{ ariaLabel }],
      },
    })
  for (const name of ["Ирина Ли", "Jane Doe", "Test User", "Алиса & Alex", "王 雨"]) {
    for (const prefix of ["Profile for ", "Профиль пользователя ", "Профиль: "]) {
      assert.deepEqual({ ...read(prefix + name) }, { primary: 36, secondary: 32, identity: name })
    }
  }
  assert.equal(read("Profile for Demo", "https://example.com"), null)
  assert.equal(read("Profile").identity, null)
})

test("Russian reset dates use their timezone and their own card, with relative fallback", () => {
  const source = readFileSync(new URL("../usage-window/read.js", import.meta.url), "utf8")
  const now = Date.parse("2026-12-23T14:33:00+03:00")
  const five = "Пятичасовой лимит\nДо сброса: 4 ч 1 мин\nОстается 1%"
  const week = "Недельный лимит\nДо сброса: 3 дн. 19 ч\nОстается 37%"
  const read = (nodes) =>
    vm.runInNewContext(source, {
      Date: class extends Date {
        static now() {
          return now
        }
      },
      location: { origin: "https://chatgpt.com", pathname: "/settings/usage" },
      document: {
        body: { innerText: five + "\n" + week },
        querySelectorAll: (s) => (s.startsWith("time") ? nodes : []),
      },
    })
  const exact = read([
    { title: "воскресенье, 27 декабря 2026 г. в 10:18:18 GMT+3", parentElement: { innerText: week } },
    { title: "среда, 23 декабря 2026 г. в 18:34:44 GMT+3", parentElement: { innerText: five } },
  ])
  assert.equal(exact.primaryReset, Date.parse("2026-12-23T15:34:44Z"))
  assert.equal(exact.secondaryReset, Date.parse("2026-12-27T07:18:18Z"))
  const fallback = read([])
  assert.equal(fallback.primaryReset, now + 241 * 60000)
  assert.equal(fallback.secondaryReset, now + 91 * 3600000)
})

test("countdown switches to the next account at expiry, handles timer-only updates and removal", async () => {
  let slot,
    time = 1000000000,
    request,
    timer,
    changed,
    images = 0,
    calls = 0
  const rows = [
    { primaryReset: time + 61500, secondaryReset: time + 300000 },
    { primaryReset: time + 7200000, secondaryReset: time - 2000 },
  ]
  const services = {
    System: { Now: () => time },
    Images: {
      FromSvg: (s) => {
        images++
        return s
      },
      Release() {},
    },
    Server: {
      IsLocal: () => true,
      OnEvent: (key) => ({
        Connect: (fn) => {
          if (key.endsWith(".changed")) changed = fn
        },
      }),
      RpcAsync: async () => {
        calls++
        return { ok: true, json: { rows: structuredClone(rows), primary: 50, secondary: 30 } }
      },
    },
  }
  const ui = new Proxy({}, { get: (_, name) => (props, children) => ({ name, props, children }) })
  const ctx = {
    GetService: (k) => services[k],
    FocusChanged: { Connect() {} },
    CreateSignal: () => ({ Fire() {}, Version: () => 1 }),
    AddSlot: (s) => {
      slot = s
      return { Refresh() {} }
    },
  }
  vm.runInNewContext(readFileSync(new URL("./gui/init.js", import.meta.url), "utf8"), {
    module: {},
    task: {
      spawn: (f) => {
        request = f()
      },
      delay: (s, f) => {
        if (s === 0.5 || s === 3) return
        timer = f
        return { cancel() {} }
      },
      defer: queueMicrotask,
    },
    require: (name) => (name === "@opencode/ui" ? ui : { defineWindow: (f) => f(ctx) }),
  })
  await request
  const label = (i) => slot.render({ dark: true, Memo: (k, v, f) => f() }, {}).children[i + 2].props.label
  assert.match(label(0), /через 1 мин$/)
  assert.match(label(1), /через 5 мин$/)
  time += 2000
  timer()
  assert.match(label(0), /меньше минуты$/)
  assert.equal(calls, 1)
  time += 60000
  timer()
  await request
  assert.match(label(0), /через 1 ч 58 мин$/)
  rows[0].primaryReset = time + 600000
  changed()
  await request
  assert.match(label(0), /через 10 мин$/)
  rows.shift()
  changed()
  await request
  assert.match(label(0), /через 1 ч 58 мин$/)
  assert.match(label(1), /Ближайший сброс - нет данных$/)
  assert.equal(images, 8)
})

test("provider reset time survives the short header cache cap and never uses it as a reset", async () => {
  const m = meter()
  const at = Math.floor(Date.now() / 1000) + 7200
  await m.observe(
    "demo",
    new Headers({
      "x-codex-primary-window-minutes": "10080",
      "x-codex-primary-used-percent": "40",
      "x-codex-secondary-window-minutes": "300",
      "x-codex-secondary-used-percent": "80",
      "x-codex-secondary-reset-at": String(at),
    }),
  )
  const {
    rows: [row],
  } = await m.snapshot([{ id: "demo" }], null, new Map([["demo", 1]]))
  assert.equal(row.primaryReset, at * 1000)
  assert.equal(row.secondaryReset, null)
})

test("headers: independent windows, reversed order, expired and invalid values", async () => {
  const m = meter()
  const snap = () => m.snapshot([{ id: "a" }], null, new Map([["a", 1]]))
  const set = (duration, used, reset) =>
    m.observe(
      "a",
      new Headers({
        "x-codex-secondary-used-percent": String(used),
        "x-codex-secondary-window-minutes": String(duration),
        "x-codex-secondary-reset-at": String(reset ?? 0),
      }),
    )
  assert.equal(await set(300, 0), true)
  assert.equal(await set(10080, 100), true)
  assert.equal(await set(300, -1), false)
  assert.equal(await set(300, 101), false)
  assert.equal(await set(60, 12), false)
  assert.equal((await snap()).primary, 100)
  assert.equal((await snap()).secondary, 0)
  await set(300, 20, 1)
  assert.equal((await snap()).primary, null)
  assert.equal((await snap()).secondary, 0)
})

test("expired legacy quota errors no longer persist after recovery", async () => {
  const m = meter({ get: async () => ({ at: Date.now() - 120000, until: null, reason: "исчерпан лимит" }) })
  const data = await m.snapshot([{ id: "a" }], null, new Map([["a", 1]]))
  assert.equal(data.rows[0].reason, null)
})

test("4 → 5 → 4: unconfirmed, mismatched and removed data excluded; changing label preserves identity", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "usage-lifecycle-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const accounts = Array.from({ length: 4 }, (_, i) => ({ id: `demo${i + 1}`, label: `OpenAI ${i + 1}` }))
  const m = meter(null, dir)
  const snap = () => m.snapshot(accounts, accounts[0], new Map(accounts.map((a, i) => [a.id, i + 1])))
  const profiles = async () => JSON.parse(await readFile(join(dir, "profiles.json"), "utf8"))
  const write = (p, ext, v) => writeFile(join(dir, p.key + ext), JSON.stringify(v))
  await snap()
  for (const p of await profiles()) {
    const name = "Demo " + p.number
    await write(p, ".confirmed", name)
    await write(p, ".json", { name, at: Date.now(), primary: 50, secondary: 20 })
  }
  assert.equal((await snap()).primary, 50)
  accounts.push({ id: "demo5", label: "OpenAI 5" })
  assert.equal((await snap()).primary, 50)
  assert.equal((await snap()).rows[4].confirmed, false)
  const fifth = (await profiles())[4]
  await write(fifth, ".json", { name: "Demo 5", at: Date.now(), primary: 100, secondary: 0 })
  assert.equal((await snap()).secondary, 20)
  assert.equal((await snap()).rows[4].secondary, null)
  await write(fifth, ".confirmed", "Wrong")
  assert.equal((await snap()).primary, 50)
  assert.equal((await snap()).rows[4].primary, null)
  await write(fifth, ".confirmed", "Demo 5")
  accounts[4].label = "Changed"
  const five = await snap()
  assert.equal(five.primary, 60)
  assert.equal(five.secondary, 16)
  assert.equal(five.rows[4].name, "Demo 5")
  assert.equal((await profiles())[4].key, fifth.key)
  accounts.pop()
  const four = await snap()
  assert.equal(four.rows.length, 4)
  assert.equal(four.primary, 50)
  assert.equal(four.secondary, 20)
  assert.equal((await profiles()).length, 4)
  accounts.length = 0
  assert.deepEqual(await snap(), { rows: [], primary: null, secondary: null })
  assert.deepEqual(await profiles(), [])
})

test("file watcher emits a GUI update when the helper publishes a sample", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "usage-watch-"))
  const changed = Promise.withResolvers()
  const bridge = await connectUsage(dir, () => changed.resolve())
  let timeout
  t.after(async () => {
    clearTimeout(timeout)
    bridge.close()
    await rm(dir, { recursive: true, force: true })
  })
  timeout = setTimeout(() => changed.reject(new Error("sample event missing")), 3000)
  await writeFile(join(dir, "a".repeat(32) + ".json"), "{}")
  await changed.promise
})

test("corrected bindings route both fresh readings and spend events, including after removal", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "usage-bind-"))
  const raw = profileLookup(null)
  const a = raw("first"),
    b = raw("third")
  const config = join(dir, "bindings.json")
  await writeFile(config, JSON.stringify({ [a]: b, [b]: a }))
  const lookup = profileLookup(dir)
  const bridge = await connectUsage(dir, async () => {}, lookup)
  t.after(async () => {
    bridge.close()
    await rm(dir, { recursive: true, force: true })
  })
  const m = meter(null, dir, lookup)
  const accounts = [{ id: "third" }, { id: "first" }]
  for (const [key, name, primary] of [
    [a, "A", 92],
    [b, "B", 5],
  ]) {
    await writeFile(join(dir, key + ".confirmed"), JSON.stringify(name))
    await writeFile(
      join(dir, key + ".json"),
      JSON.stringify({ name, primary, secondary: 80, at: Date.now() }),
    )
  }
  const snapshot = () =>
    m.snapshot(
      accounts,
      accounts[0],
      new Map([
        ["third", 1],
        ["first", 3],
      ]),
    )
  const result = await snapshot()
  assert.deepEqual(
    result.rows.map((r) => [r.number, r.name, r.primary, r.active]),
    [
      [1, "A", 92, true],
      [3, "B", 5, false],
    ],
  )
  bridge.request("third", "spent")
  accounts.pop()
  assert.equal((await snapshot()).primary, 92)
  assert.equal(await readFile(join(dir, a + ".spent"), "utf8"), "")
  assert.equal(lookup("new"), raw("new"))
  await writeFile(config, JSON.stringify({ [a]: a, [b]: a }))
  assert.throws(() => profileLookup(dir), /Invalid/)
})

test("Desktop credential events drive the actual server RPC, profile file and ring without a chat request", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "usage-rpc-"))
  const original = process.env.LOCALAPPDATA
  process.env.LOCALAPPDATA = root
  let close, methods, slot
  const events = new Map(),
    storage = new Map(),
    hooks = {}
  const accounts = [1, 2, 3, 4].map((n) => ({
    label: `OpenAI ${n}`,
    id: `mock${n}`,
    type: "credential",
    method: "oauth",
  }))
  const folder = join(root, "OpenCodeUsage", "data")
  const send = (type, data = {}) => {
    for (const [prefix, fn] of events) if (type.startsWith(prefix)) fn({ data })
  }
  t.after(async () => {
    close?.()
    if (original === undefined) delete process.env.LOCALAPPDATA
    else process.env.LOCALAPPDATA = original
    await rm(root, { force: true, recursive: true, maxRetries: 3 })
  })
  close = await plugin.setup({
    storage: { get: async (k) => storage.get(k), set: async (k, v) => storage.set(k, v) },
    session: { hook: (key, handler) => (hooks[key] = handler) },
    integration: {
      get: async () => ({ connections: accounts }),
      connection: { active: async () => accounts[0] },
    },
    rpc: {
      register: async (_, handlers) => {
        methods = handlers
        return { events: { emit: async (name, value) => send("rpc.local-openai-rotation." + name, value) } }
      },
    },
  })
  const services = {
    System: { Now: Date.now },
    Images: { FromSvg: (s) => s, Release() {} },
    Server: {
      IsLocal: () => true,
      OnEvent: (key) => ({ Connect: (handler) => events.set(key, handler) }),
      RpcAsync: async (_, method, input) => ({ ok: true, json: { output: await methods[method](input) } }),
    },
  }
  const ui = new Proxy({}, { get: (_, name) => (props, children) => ({ name, props, children }) })
  const ctx = {
    GetService: (k) => services[k],
    FocusChanged: { Connect() {} },
    CreateSignal: () => ({ Fire() {}, Version: () => 1 }),
    AddSlot: (s) => {
      slot = s
      return { Refresh() {} }
    },
  }
  vm.runInNewContext(readFileSync(new URL("./gui/init.js", import.meta.url), "utf8"), {
    module: {},
    task: { spawn: (f) => f(), delay() {}, defer: queueMicrotask },
    require: (name) => (name === "@opencode/ui" ? ui : { defineWindow: (f) => f(ctx) }),
  })
  const waitFor = async (expected) => {
    for (let i = 0; i < 100; i++) {
      if (await expected()) return
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    assert.fail("Expected profile or UI update did not arrive")
  }
  const profiles = async () =>
    readFile(join(folder, "profiles.json"), "utf8")
      .then(JSON.parse)
      .catch(() => [])
  const title = () =>
    slot
      .render({ dark: true, Memo: (k, v, f) => f() }, {})
      .children.slice(2)
      .map((c) => c.props.label)
      .join(" ")
      .replaceAll("\n", " ")
  const sample = async (p, a, b, availableResets = 0) => {
    const name = "Account " + p.number
    await writeFile(join(folder, p.key + ".confirmed"), JSON.stringify(name))
    await writeFile(
      join(folder, p.key + ".json"),
      JSON.stringify({ name, primary: a, secondary: b, availableResets, at: Date.now() }),
    )
  }
  await waitFor(async () => (await profiles()).length === 4)
  const first = await profiles()
  await sample(first[0], 40, null)
  await waitFor(() => title().match(/осталось 40% Ближайший сброс.*Недельный лимит - нет данных/))
  for (const p of first) await sample(p, 40, 60)
  await waitFor(() => title().includes("осталось 60%") && !title().includes("/4"))
  accounts.push({ ...accounts[0], id: "mock5", label: "OpenAI 5" })
  send("credential.updated")
  await waitFor(async () => (await profiles()).length === 5 && title().includes("осталось 40%"))
  assert.doesNotMatch(title(), /\d+\/\d+/)
  const fifth = (await profiles())[4]
  await sample(fifth, 90, 10)
  await waitFor(() => title().match(/осталось 50%.*осталось 50%/))
  const snapshot = await methods.limits({})
  assert.equal(snapshot.autoResume, false)
  assert.deepEqual(await methods.autoResume({ enabled: true }), { autoResume: true, waiting: 0 })
  assert.equal(storage.get("auto-resume-on-quota"), true)
  assert.equal((await methods.limits({})).autoResume, true)
  await methods.autoResume({ enabled: false })
  assert.equal(storage.get("auto-resume-on-quota"), false)
  assert.equal(snapshot.rows[4].name, "Account 5")
  assert.equal(snapshot.rows[4].number, 5)
  assert.equal(snapshot.rows[4].primary, 90)
  assert.equal(snapshot.rows[4].secondary, 10)
  assert.doesNotMatch(JSON.stringify(snapshot), /mock5|credentialID|access_token|cookie/)
  const ref = snapshot.rows[4].ref
  assert.equal((await methods.manage({ action: "reset", ref })).ok, false)
  await sample(fifth, 90, 10, 2)
  assert.equal((await methods.limits({})).rows[4].availableResets, 2)
  assert.equal((await methods.manage({ action: "reset", ref })).ok, true)
  assert.equal(await readFile(join(folder, fifth.key + ".showreset"), "utf8"), "")
  assert.equal((await methods.manage({ action: "open", ref })).ok, true)
  accounts.push({ ...accounts[0], id: "mock6", label: "OpenAI 6" })
  send("credential.updated")
  await waitFor(async () => (await profiles()).length === 6)
  await sample(fifth, 95, 15, 2)
  await waitFor(() => title().match(/осталось 51% Ближайший сброс.*осталось 51% Ближайший сброс/))
  assert.doesNotMatch(title(), /5\/6/)
  accounts.pop()
  assert.equal(await readFile(join(folder, fifth.key + ".showusage"), "utf8"), "")
  assert.equal((await methods.manage({ action: "refresh" })).ok, true)
  assert.equal(await readFile(join(folder, "all.refresh"), "utf8"), "")
  assert.equal((await methods.manage({ action: "open", ref: "../invalid" })).ok, false)
  accounts.pop()
  send("integration.updated")
  await waitFor(async () => (await profiles()).length === 4 && title().match(/осталось 40%.*осталось 60%/))
  assert.equal((await methods.manage({ action: "reset", ref })).ok, false)
  assert.equal((await methods.manage({ action: "open", ref })).ok, false)
})

test("manual reset counts are scoped to Usage, separate from history, credit balances and scheduled times", () => {
  const source = readFileSync(new URL("../usage-window/read.js", import.meta.url), "utf8")
  const read = (section) =>
    vm.runInNewContext(source, {
      location: { origin: "https://chatgpt.com", pathname: "/settings/usage" },
      document: {
        body: {
          innerText: `Пятичасовой лимит\nДо сброса: 1 ч 30 мин\nОстается 5%\nНедельный лимит\nОстается 71%\n${section}\nКредиты\nДоступно\n45`,
        },
        querySelectorAll: () => [],
      },
    }).availableResets
  const heading =
    "Сброс лимита использования\nВоспользуйтесь сбросом, чтобы восстановить 5-часовой лимит, недельный лимит или оба сразу.\n"
  assert.equal(read(heading + "Доступно\n0\nИстория\nПоследние 30 дней"), 0)
  assert.equal(read(heading + "Доступно\n3"), 3)
  assert.equal(read(heading + "Загрузка данных о сбросе лимитов использования…"), undefined)
  assert.equal(read(heading + "История\nДоступно\n4"), undefined)
  assert.equal(read("Usage limit resets\nAvailable: 1"), 1)
  assert.equal(read(""), undefined)
})

test("settings page localizes every installed catalog, follows language and uses the selected account", async () => {
  const folder = new URL("./gui/locales/", import.meta.url)
  const catalog = (id) => JSON.parse(readFileSync(new URL(id + ".json", folder), "utf8"))
  let lang = "en",
    page,
    language,
    route,
    withdrawals = 0,
    refreshes = 0,
    local = true,
    verified = 0
  const actions = []
  let autoResume = false
  let consent = false,
    now = Date.now(),
    confirmSpec
  const services = {
    System: { Now: () => now },
    Dialog: {
      ConfirmAsync: async (spec) => {
        confirmSpec = spec
        return consent
      },
    },
    Process: {
      RunAsync: async ({ args }) => {
        actions.push([...args])
        return { ok: true, code: 0 }
      },
    },
    App: { RouteChanged: { Connect: (handler) => (route = handler) } },
    I18n: {
      T: (k) => catalog(lang)[k],
      Changed: { Connect: (handler) => (language = handler) },
      Number: (n, o) => (o?.style === "percent" ? Math.round(n * 100) + "%" : String(n)),
      Date: () => "12:00",
    },
    Server: {
      IsLocal: () => local,
      RpcAsync: async (id, method, input, options) => {
        if (method === "limits") return { ok: true, json: { output: { rows } } }
        if (method === "autoResume") {
          autoResume = input.enabled
          return { ok: true, json: { output: { autoResume, waiting: 0 } } }
        }
        actions.push([id, method, input.action, input.ref, options.server])
        return { ok: true, json: { output: { ok: true } } }
      },
    },
  }
  const ui = new Proxy({}, { get: (_, name) => (props, children) => ({ name, props, children }) })
  const ctx = {
    GetService: (k) => services[k],
    AddSettingsPage: (spec) => {
      page = spec
      return { Refresh: () => refreshes++, Withdraw: () => withdrawals++ }
    },
  }
  const module = {}
  let refreshDelay
  vm.runInNewContext(readFileSync(new URL("./gui/accounts.js", import.meta.url), "utf8"), {
    module,
    require: () => ui,
    task: {
      spawn: (f) => f(),
      delay: (s) => {
        refreshDelay = s
        return { cancel() {} }
      },
    },
  })
  const rows = Array.from({ length: 6 }, (_, i) => ({
    number: i + 1,
    name: `User ${i + 1}`,
    ref: `ref${i}`,
    active: i === 5,
    primary: i * 10,
    secondary: 100 - i,
    availableResets: i === 3 ? 2 : 0,
    primaryReset: Date.now() + 600000,
    at: now,
  }))
  const panel = module.exports(
    ctx,
    () => ({ rows, autoResume, waiting: autoResume ? 2 : 0 }),
    () => verified++,
  )
  assert.equal(page.title, "ChatGPT accounts")
  const list = () => page.render().children[1].children
  const controls = (i) => (list()[i].name === "row" ? list()[i].children[1] : list()[i].children).children
  const reset = () => list()[3].children[0].children[1].children[1]
  assert.equal(list().length, 6)
  assert.equal(controls(3)[0].children[1].props.value, 30)
  assert.equal(controls(3)[1].children[1].props.value, 97)
  assert.equal(reset().props.text, "Use reset")
  await reset().props.onPress()
  assert.ok(confirmSpec.body.includes("User 4") && confirmSpec.body.includes("2 → 1"))
  assert.equal(actions.length, 0)
  await controls(3)[2].props.onPress()
  consent = true
  await Promise.all([reset().props.onPress(), reset().props.onPress()])
  assert.deepEqual(actions, [
    ["local-openai-rotation", "manage", "open", "ref3", "local"],
    ["--use-reset", "ref3", "2", String(now)],
  ])
  rows[3] = { ...rows[3], availableResets: 1, primary: 90, secondary: 99 }
  panel.refresh()
  assert.equal(controls(3)[0].children[1].props.value, 30)
  now += 125
  assert.equal(controls(3)[0].children[1].props.value, 60)
  assert.equal(controls(3)[1].children[1].props.value, 98)
  assert.equal(controls(2)[0].children[1].props.value, 20)
  assert.equal(
    page.render({ reducedMotion: true }).children[1].children[3].children[1].children[0].children[1].props
      .value,
    90,
  )
  now += 125
  assert.equal(controls(3)[0].children[1].props.value, 90)
  rows[3].availableResets = 0
  panel.refresh()
  assert.equal(list()[3].name, "settingsRow")
  assert.ok(refreshes > 0)
  assert.equal(controls(3)[2].name, "iconButton")
  route({ kind: "settings", settingsPage: page.id })
  assert.equal(verified, 3)
  await page.renderActions().props.onPress()
  assert.equal(page.renderActions().props.loading, true)
  assert.ok(refreshDelay >= 30)
  now += 17000
  for (const row of rows.slice(1)) row.at = now
  rows[0].confirmed = false
  panel.refresh()
  assert.equal(page.renderActions().props.loading, false)
  const card = () => page.render().children[2].children[0]
  assert.equal(card().children.name, "switch")
  assert.equal(card().children.props.checked, false)
  await card().children.props.onChange({ checked: true })
  assert.equal(card().children.props.checked, true)
  assert.match(card().props.title, /Waiting: 2/)
  const files = readdirSync(folder).filter((f) => f.endsWith(".json"))
  for (const file of files) {
    lang = file.slice(0, -5)
    language()
    const data = catalog(lang)
    assert.deepEqual(Object.keys(data), Object.keys(catalog("en")))
    assert.ok(Object.values(data).every((v) => v.trim().length))
    assert.equal(page.title, data.title)
    assert.ok(card().props.title.startsWith(data.resume))
    assert.equal(card().props.description, data.resumeHint)
    assert.equal(page.renderActions().props.text, data.refresh)
    assert.ok(list()[5].props.title.endsWith(data.active))
    assert.ok(list()[5].props.description.startsWith(data.balance))
  }
  assert.equal(withdrawals, files.length)
  local = false
  assert.equal(page.renderActions().props.disabled, true)
  assert.equal(page.render().name, "text")
})

async function pausedSessions(t, enabled = true) {
  const root = await mkdtemp(join(tmpdir(), "quota-resume-"))
  const original = process.env.LOCALAPPDATA
  process.env.LOCALAPPDATA = root
  const hooks = {},
    events = [],
    switches = [],
    runs = new Map()
  const folder = join(root, "OpenCodeUsage", "data")
  const accounts = ["a", "b"].map((id) => ({ id, type: "credential", method: "oauth" }))
  const model = { providerID: "openai", id: "demo", variant: "high" }
  const storage = new Map([["auto-resume-on-quota", enabled]])
  let active = accounts[0],
    methods,
    close
  t.after(async () => {
    close?.()
    if (original === undefined) delete process.env.LOCALAPPDATA
    else process.env.LOCALAPPDATA = original
    await rm(root, { force: true, recursive: true, maxRetries: 3 })
  })
  const context = {
    storage: { get: async (k) => storage.get(k), set: async (k, v) => storage.set(k, v) },
    rpc: {
      register: async (_, handlers) => {
        methods = handlers
        return { events: { emit: async (name) => events.push(name) } }
      },
    },
    session: {
      hook: (key, handler) => (hooks[key] = handler),
      get: async ({ sessionID }) => ({ time: runs.get(sessionID) }),
    },
    integration: { get: async () => ({ connections: accounts }), connection: { active: async () => active } },
    model: { list: async () => [{ id: model.id, providerID: "openai", variants: [{ id: "high" }] }] },
    credential: {
      activate: async ({ credentialID }) => {
        switches.push(credentialID)
        active = accounts.find((a) => a.id === credentialID)
      },
    },
  }
  close = await plugin.setup(context)
  async function settings() {
    let remote
    const dispose = await plugin.setup({
      ...context,
      session: { hook: () => {} },
      rpc: { register: async (_, handlers) => {
        remote = handlers
        return { events: { emit: async () => {} } }
      } },
    })
    t.after(dispose)
    return remote
  }
  const refs = (await methods.limits({})).rows.map((r) => r.ref)
  async function sample(n, primary, secondary, at = Date.now()) {
    const name = `Demo ${n}`
    await writeFile(join(folder, refs[n] + ".confirmed"), JSON.stringify(name))
    await writeFile(join(folder, refs[n] + ".json"), JSON.stringify({ name, primary, secondary, at }))
  }
  await sample(0, 0, 10)
  await sample(1, 10, 0)
  async function request(sessionID) {
    runs.set(sessionID, { busy: 1 })
    await hooks["model.request"]({ sessionID, kind: "primary", model })
  }
  async function retry(sessionID, attempt = 2, status = 429, message = "usage_limit_reached") {
    const e = { sessionID, attempt, model, error: { status, message } }
    await hooks.retry(e)
    return e.decision
  }
  async function wait(n) {
    for (let i = 0; i < 100; i++) {
      if ((await methods.limits({})).waiting === n) return
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    assert.fail(`expected ${n} sessions`)
  }
  async function exhaust() {
    await request("first")
    assert.equal((await retry("first")).retry, true)
    await request("first")
    const result = retry("first", 3)
    await wait(1)
    return { result }
  }
  return { methods, hooks, sample, request, retry, wait, exhaust, switches, runs, accounts, settings, context }
}

test("a running project sees Desktop toggles and sharing quota errors", { timeout: 5000 }, async (t) => {
  const s = await pausedSessions(t, false)
  s.accounts.pop()
  await s.request("night")
  const desktop = await s.settings()
  await desktop.autoResume({ enabled: true })
  const result = s.retry("night", 2, 200, "subscription_sharing_usage_limit_exceeded")
  await new Promise((resolve) => setTimeout(resolve, 100))
  assert.equal((await s.methods.limits({})).waiting, 1)
  assert.equal((await desktop.limits({})).waiting, 1)
  await desktop.autoResume({ enabled: false })
  assert.equal((await result).retry, false)
})

test("temporary session lookup failure keeps the original retry alive", { timeout: 5000 }, async (t) => {
  const s = await pausedSessions(t)
  const get = s.context.session.get
  let failures = 0
  s.context.session.get = async () => { failures++; throw Error("offline") }
  const { result } = await s.exhaust()
  await new Promise((resolve) => setTimeout(resolve, 100))
  assert.ok(failures > 0)
  s.context.session.get = get
  await s.sample(0, 100, 100)
  assert.deepEqual(await result, { retry: true, delay: 0 })
})

test(
  "quota recovery wakes all waiting sessions exactly once on a fractional balance",
  { timeout: 5000 },
  async (t) => {
    const s = await pausedSessions(t)
    const { result } = await s.exhaust()
    await s.request("second")
    const second = s.retry("second")
    await s.wait(2)
    await s.sample(0, 100, 100, Date.now() - 700000)
    await s.sample(1, 0, 1)
    await new Promise((resolve) => setTimeout(resolve, 90))
    assert.equal((await s.methods.limits({})).waiting, 2)
    await s.sample(1, 0.01, 0.05)
    for (const decision of await Promise.all([result, second]))
      assert.deepEqual(decision, { retry: true, delay: 0 })
    assert.deepEqual(s.switches, ["b", "a", "b"])
    await s.wait(0)
  },
)
test(
  "stopped or replaced runs cannot restart, disabling releases pending retries",
  { timeout: 5000 },
  async (t) => {
    const s = await pausedSessions(t)
    const { result } = await s.exhaust()
    await s.request("cancelled")
    const cancelled = s.retry("cancelled")
    await s.wait(2)
    await s.hooks["experimental.idle"]({ sessionID: "cancelled" })
    assert.equal((await cancelled).retry, false)
    await s.request("replaced")
    const replaced = s.retry("replaced")
    await s.wait(2)
    await new Promise((resolve) => setTimeout(resolve, 60))
    s.runs.set("replaced", { busy: 2 })
    await s.sample(1, 0, 0)
    assert.equal((await replaced).retry, false)
    await s.methods.autoResume({ enabled: false })
    assert.equal((await result).retry, false)
    await s.sample(1, 90, 90)
    await s.wait(0)
    assert.deepEqual(s.switches, ["b", "a"])
  },
)
test(
  "no auto-resume on authentication, policy, throughput or network errors",
  { timeout: 5000 },
  async (t) => {
    const s = await pausedSessions(t)
    s.accounts.pop()
    for (const [status, message] of [
      [401, "needs_auth"],
      [403, "unsupported_country"],
      [400, "content_policy_violation"],
      [503, "offline"],
      [429, "tokens per minute"],
    ]) {
      await s.request("other")
      assert.equal((await s.retry("other", 2, status, message)).retry, false)
    }
    await s.wait(0)
  },
)
