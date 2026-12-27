import rotation from "../../openai-rotation/server.js"
import { registerRotation } from "../../openai-rotation/rotation.js"
import { accountDirectory } from "../../openai-rotation/accounts.js"
import { meter } from "../../openai-rotation/limits.js"
export default {
  id: "rotation-check",
  async setup(ctx) {
    const mode = process.env.ROTATION_SCENARIO
    if (
      !mode ||
      process.env.OPENAI_API_KEY !== "fake-local-only" ||
      !process.env.OPENCODE_DB?.endsWith("rotation-isolated-v2.db")
    )
      throw Error("Use isolated test runner")
    let count = 0,
      calls = 0
    const accounts = new Set()
    const connections = ["a", "b", "c"].map((id) => ({ id, type: "credential", method: "oauth" }))
    if (["four", "all4", "remove", "fifth", "remove5"].includes(mode))
      connections.push({ id: "d", type: "credential", method: "oauth" })
    if (mode === "remove5") connections.push({ id: "e", type: "credential", method: "oauth" })
    if (mode === "resume")
      connections.push(...["d", "e", "f"].map((id) => ({ id, type: "credential", method: "oauth" })))
    let active = connections[0]
    const context = {
      session: ctx.session,
      rpc: ctx.rpc,
      model: ctx.model,
      integration: { get: async () => ({ connections }), connection: { active: async () => active } },
      credential: {
        activate: async ({ credentialID }) => {
          active = connections.find((c) => c.id === credentialID)
        },
      },
    }
    if (mode === "resume" || mode === "interrupt") {
      const usage = meter()
      let sessionID
      await ctx.session.hook("model.request", (e) => {
        if (e.kind === "primary") sessionID = e.sessionID
      })
      let recovered = false,
        queue
      queue = await registerRotation(context, {
        ...accountDirectory(context),
        usage,
        enabled: false,
        readEnabled: async () => (await ctx.storage.get("mock-resume")) === true,
        events: { emit: async () => {} },
        notify: async () => {},
        snapshot: async () => ({
          rows: connections.map((c) => ({
            ref: usage.ref(c.id),
            primary: recovered && c.id === "b" ? 0.1 : 0,
            secondary: 10,
            at: Date.now(),
          })),
        }),
        bridge: {
          request(_, action) {
            if (action !== "refresh") return
            console.error("PROBE paused", queue.status().waiting)
            if (mode === "interrupt")
              setTimeout(() => {
                console.error("PROBE interrupt")
                void ctx.session.interrupt({ sessionID, resume: false })
              }, 100)
            setTimeout(() => {
              recovered = true
              queue.check()
            }, mode === "resume" ? 3500 : 500)
          },
        },
      })
      await ctx.storage.set("mock-resume", true)
      setTimeout(() => queue.close(), 15000).unref()
    } else await rotation.setup(context)
    await ctx.tool.hook("execute.after", (e) => console.error("PROBE tool", ++calls, e.tool, e.status))
    await ctx.session.hook("model.request", (e) =>
      console.error("PROBE request", e.kind, e.model.id, e.model.variant),
    )
    await ctx.session.hook("http.request", async (e) => {
      if (e.model.providerID !== "openai") return
      if (e.kind !== "primary") {
        e.response = new Response("", { status: 400 })
        return
      }
      count++
      if (mode === "add" && count === 2) connections.push({ id: "d", type: "credential", method: "oauth" })
      if (mode === "fifth" && count === 3) connections.push({ id: "e", type: "credential", method: "oauth" })
      if (mode === "remove5" && count === 2) connections.splice(2, 1)
      if (mode === "remove5" && active.id === "c") throw Error("removed profile selected")
      if (((mode === "remove5" && count === 4) || (mode === "fifth" && count === 5)) && active.id !== "e")
        throw Error("new profile not selected")
      if (mode === "remove" && count === 2) connections.splice(2, 1)
      if (mode === "remove" && active.id === "c") throw Error("deleted account used")
      accounts.add(active.id)
      console.error("PROBE attempt", count, "profiles", accounts.size)
      if (mode === "resume" && count === 8 && active.id !== "b") throw Error("wrong resumed account")
      const tool = ["tool", "resume"].includes(mode) && count === 1
      const fail =
        !tool &&
        count <=
          ({
            resume: 7,
            interrupt: 3,
            tool: 2,
            chain: 2,
            exhaust: 3,
            four: 3,
            all4: 4,
            add: 3,
            remove: 2,
            fifth: 4,
            remove5: 3,
          }[mode] ?? 1)
      if (fail && ["429", "401", "region", "503", "policy"].includes(mode)) {
        const region = mode === "region"
        const policy = mode === "policy"
        e.response = Response.json(
          {
            error: {
              message: region
                ? "Country or region is not supported"
                : policy
                  ? "content_policy_violation"
                  : "test failure",
            },
          },
          { status: region ? 403 : policy ? 400 : Number(mode) },
        )
        return
      }
      const msg = {
        type: "message",
        id: "msg_check",
        role: "assistant",
        status: "completed",
        content: [{ type: "output_text", text: "CHECK_OK", annotations: [] }],
      }
      const call = {
        type: "function_call",
        id: "fc_test",
        call_id: "call_check",
        name: "read",
        arguments: JSON.stringify({ path: "rotation-check/config.json" }),
        status: "completed",
      }
      const quota = {
        type: "error",
        code: "usage_limit_reached",
        message: "ChatGPT usage limit reached. Check ChatGPT Settings → Usage for details.",
      }
      if (mode === "resume") {
        quota.code = "subscription_sharing_usage_limit_exceeded"
        quota.message = "The ChatGPT user has reached their Subscription Sharing usage limit."
      }
      const events = tool
        ? [
            {
              type: "response.created",
              response: {
                id: "resp_tool",
                created_at: 1700000000,
                model: e.model.id,
                status: "in_progress",
                output: [],
              },
            },
            {
              type: "response.output_item.added",
              output_index: 0,
              item: { ...call, arguments: "", status: "in_progress" },
            },
            {
              type: "response.function_call_arguments.delta",
              item_id: call.id,
              output_index: 0,
              delta: call.arguments,
            },
            { type: "response.output_item.done", output_index: 0, item: call },
            {
              type: "response.completed",
              response: {
                id: "resp_tool",
                status: "completed",
                output: [call],
                usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
              },
            },
          ]
        : fail
          ? [
              mode === "failed"
                ? { type: "response.failed", response: { id: "resp_err", status: "failed", error: quota } }
                : quota,
            ]
          : [
              {
                type: "response.created",
                response: {
                  id: "resp_check",
                  created_at: 1700000000,
                  model: e.model.id,
                  status: "in_progress",
                  output: [],
                },
              },
              {
                type: "response.output_item.added",
                output_index: 0,
                item: { ...msg, content: [], status: "in_progress" },
              },
              {
                type: "response.output_text.delta",
                item_id: msg.id,
                output_index: 0,
                content_index: 0,
                delta: "CHECK_OK",
              },
              { type: "response.output_item.done", output_index: 0, item: msg },
              {
                type: "response.completed",
                response: {
                  id: "resp_check",
                  status: "completed",
                  output: [msg],
                  usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
                },
              },
            ]
      e.response = new Response(
        events
          .map((v, i) => `event: ${v.type}\ndata: ${JSON.stringify({ ...v, sequence_number: i })}\n\n`)
          .join(""),
        { headers: { "content-type": "text/event-stream" } },
      )
    })
    await ctx.session.hook("retry", (e) =>
      console.error("PROBE retry", e.attempt, e.error.type, e.decision.retry, e.decision.delay),
    )
  },
}
