using System.Text.Json.Nodes;

var root = Directory.CreateTempSubdirectory("Rotation Тест ").FullName;
try
{
    var config = Directory.CreateDirectory(Path.Combine(root, "config")).FullName;
    var usage = Directory.CreateDirectory(Path.Combine(root, "usage")).FullName;
    var file = Path.Combine(config, "opencode.json");
    var script = Path.Combine(config, "local-openai-rotation", "gui", "app.js");
    var helper = Path.Combine(usage, "app", "UsageWindow.exe");
    var profile = Path.Combine(usage, "data.txt");
    var source = Path.GetFullPath(args[0]);
    void Run(bool install) => new Installer(config, usage, source).Run(install);
    void Check(bool success, string name)
    {
        if (!success) throw new Exception(name);
        Console.WriteLine("OK " + name);
    }

    Run(true);
    Check(File.Exists(helper) && !File.ReadAllText(script).Contains("__USAGE_WINDOW__"), "clean install");
    Check(!File.ReadAllText(Path.Combine(config, "local-openai-rotation", "gui", "accounts.js")).Contains("__USAGE_WINDOW__"), "reset helper path");
    File.WriteAllText(profile, "saved");
    const string existing = """{"plugins":["other"],"extra":{"value":"тест"}}""";
    File.WriteAllText(file, existing);
    Run(true);
    Run(true);
    Check(JsonNode.DeepEquals(JsonNode.Parse(File.ReadAllText(file)),
        JsonNode.Parse("""{"plugins":["other","./local-openai-rotation"],"extra":{"value":"тест"}}""")), "repeat install");
    Check(Directory.GetFiles(config, "*.bak").Any(p => File.ReadAllText(p) == existing), "backup");
    File.WriteAllText(file, "{");
    try { Run(false); throw new Exception("Invalid JSON accepted"); }
    catch (System.Text.Json.JsonException) { }
    Check(File.Exists(script) && File.ReadAllText(file) == "{", "invalid config preserved");
    File.WriteAllText(file, existing);
    Run(true);
    Run(false);
    Check(!File.Exists(helper) && !File.Exists(script) && File.ReadAllText(profile) == "saved" &&
        JsonNode.DeepEquals(JsonNode.Parse(File.ReadAllText(file)), JsonNode.Parse(existing)), "uninstall");
}
finally
{
    Directory.Delete(root, true);
}
