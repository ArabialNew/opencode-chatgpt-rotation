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
      if (++failures <= 3) task.delay(failures * 2, start)
      else ctx.GetService("Toast").Error("Лимиты ChatGPT", "Не удалось запустить фоновое обновление.")
    })
  }
  start()
})
