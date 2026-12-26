using System.Diagnostics;

try
{
    if (args is not (["install"] or ["uninstall"]))
        throw new ArgumentException("Run Install.cmd or Uninstall.cmd.");
    var home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
    var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    if (string.IsNullOrEmpty(home) || string.IsNullOrEmpty(local))
        throw new IOException("Windows profile unavailable.");
    if (Process.GetProcessesByName("opencode-desktop").Length > 0 ||
        Process.GetProcessesByName("UsageWindow").Length > 0)
        throw new IOException("Close OpenCode Desktop and UsageWindow before continuing.");
    using var mutex = new Mutex(true, @"Local\OpenCodeRotationSetup", out var owner);
    if (!owner) throw new IOException("Setup is already running.");
    new Installer(Path.Combine(home, ".config", "opencode"), Path.Combine(local, "OpenCodeUsage"),
        AppContext.BaseDirectory).Run(args[0] == "install");
    Console.WriteLine("Done. Start OpenCode Desktop.");
    return 0;
}
catch (Exception error)
{
    Console.Error.WriteLine(error.Message);
    return 1;
}
