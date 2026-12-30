const plugin = require("@opencode/plugin")

module.exports = plugin.defineApp((ctx) => {
  const process = ctx.GetService("Process")
  let disposed = false,
    failures = 0
  ctx.Disposing.Connect(() => {
    disposed = true
  })
  function start() {
    if (disposed) return
    const child = process.Spawn({
      program: "__USAGE_WINDOW__",
      args: ["--background"],
      detached: false,
    })
    child.Exited.Connect((exit) => {
      if (disposed || exit.code === 0 || exit.code === 12) return
      failures++
      task.delay(Math.min(30, 2 ** Math.min(failures, 5)), start)
    })
  }
  start()
})
