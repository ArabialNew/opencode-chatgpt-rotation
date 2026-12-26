using System.Text.Json;
using System.Text.Json.Nodes;

sealed class Installer(string configDir, string usageDir, string source)
{
    const string Name = "local-openai-rotation";
    const string Entry = "./" + Name;
    readonly string config = Path.Combine(configDir, "opencode.json");
    readonly string plugin = Path.Combine(configDir, Name);
    readonly string app = Path.Combine(usageDir, "app");
    readonly string suffix = "." + Guid.NewGuid().ToString("N");

    public void Run(bool install)
    {
        if (File.Exists(config + "c")) throw new IOException("Found opencode.jsonc. Only opencode.json is supported.");
        var exists = File.Exists(config);
        var settings = exists ? JsonNode.Parse(File.ReadAllText(config))!.AsObject() : new JsonObject();
        if (settings.ContainsKey("plugin")) throw new IOException("This release requires OpenCode Desktop v2 with a plugins array.");
        var plugins = (settings["plugins"] ??= new JsonArray()).AsArray();
        for (int i = plugins.Count - 1; i >= 0; i--)
            if (plugins[i] is JsonValue value && value.TryGetValue<string>(out var text) && text == Entry)
                plugins.RemoveAt(i);
        if (install) plugins.Add(Entry);

        if (Directory.Exists(plugin) && JsonNode.Parse(File.ReadAllText(Path.Combine(plugin, "package.json")))?["name"]?.ToString() != Name)
            throw new IOException("Unexpected plugin directory.");
        if (Directory.Exists(app) && !File.Exists(Path.Combine(app, "UsageWindow.exe")))
            throw new IOException("Unexpected application directory.");
        Directory.CreateDirectory(configDir);
        Directory.CreateDirectory(usageDir);
        var moved = new Stack<string>();
        var added = new Stack<string>();
        try
        {
            File.WriteAllText(config + suffix, settings.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
            if (install) Stage();
            foreach (var target in new[] { app, plugin })
            {
                if (Directory.Exists(target))
                {
                    Directory.Move(target, target + suffix + ".old");
                    moved.Push(target);
                }
                if (!install) continue;
                Directory.Move(target + suffix, target);
                added.Push(target);
            }
            if (exists) File.Replace(config + suffix, config, config + suffix + ".bak");
            else File.Move(config + suffix, config);
        }
        catch
        {
            foreach (var target in added) Directory.Move(target, target + suffix);
            foreach (var target in moved) Directory.Move(target + suffix + ".old", target);
            throw;
        }
        finally
        {
            File.Delete(config + suffix);
            foreach (var target in new[] { app, plugin })
                if (Directory.Exists(target + suffix)) Directory.Delete(target + suffix, true);
        }
        foreach (var target in moved) Directory.Delete(target + suffix + ".old", true);
    }

    void Stage()
    {
        var payload = Path.GetFullPath(Path.Combine(source, "..", "plugin"));
        CopyTree(payload, plugin + suffix);
        CopyTree(source, app + suffix);
        foreach (var module in new[] { "app.js", "accounts.js" })
        {
            var script = Path.Combine(plugin + suffix, "gui", module);
            var js = File.ReadAllText(script);
            const string marker = "\"__USAGE_WINDOW__\"";
            if (!js.Contains(marker) || !File.Exists(Path.Combine(app + suffix, "UsageWindow.exe")))
                throw new IOException("Incomplete archive. Extract the entire ZIP first.");
            File.WriteAllText(script, js.Replace(marker, JsonSerializer.Serialize(Path.Combine(app, "UsageWindow.exe"))));
        }
    }

    static void CopyTree(string from, string to)
    {
        var files = Directory.GetFiles(from, "*", SearchOption.AllDirectories);
        foreach (var file in files)
        {
            var destination = Path.Combine(to, Path.GetRelativePath(from, file));
            Directory.CreateDirectory(Path.GetDirectoryName(destination)!);
            File.Copy(file, destination);
        }
    }
}
