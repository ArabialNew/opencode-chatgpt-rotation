using System.IO;
using System.IO.Pipes;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

sealed partial class UsageWindow
{
    static readonly string ResetScript = new StreamReader(typeof(UsageWindow).Assembly.GetManifestResourceStream("UsageWindow.reset.js")!).ReadToEnd();
    static string PipeName => "OpenCodeUsage-" + Path.GetFileName(Root) + "-" + SessionId;
    static readonly int SessionId = System.Diagnostics.Process.GetCurrentProcess().SessionId;
    CancellationTokenSource? resetListener;

    static async Task<bool> SendReset(string[] args)
    {
        if (args is not ["--use-reset", var key, var count, var at] ||
            !Regex.IsMatch(key, @"\A[a-f0-9]{32}\z") || !int.TryParse(count, out _) || !long.TryParse(at, out _)) return false;
        try
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(32));
            using var pipe = new NamedPipeClientStream(".", PipeName, PipeDirection.InOut, PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);
            await pipe.ConnectAsync(1500, timeout.Token);
            await pipe.WriteAsync(Encoding.ASCII.GetBytes($"{key} {count} {at}\n"), timeout.Token);
            var reply = new byte[1];
            return await pipe.ReadAsync(reply, timeout.Token) == 1 && reply[0] == 1;
        }
        catch (Exception) { return false; }
    }

    async void ListenForResets()
    {
        if (IsDisposed || resetListener != null) return;
        resetListener = new CancellationTokenSource();
        var token = resetListener.Token;
        while (!token.IsCancellationRequested)
        {
            try
            {
                using var pipe = new NamedPipeServerStream(PipeName, PipeDirection.InOut, 1, PipeTransmissionMode.Byte,
                    PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);
                await pipe.WaitForConnectionAsync(token);
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
                timeout.CancelAfter(2000);
                using var reader = new StreamReader(pipe, Encoding.ASCII, false, 128, true);
                var input = new char[64];
                var size = 0;
                while (size < input.Length && await reader.ReadAsync(input.AsMemory(size, 1), timeout.Token) == 1 && input[size] != '\n') size++;
                var line = size < input.Length && input[size] == '\n' ? new string(input, 0, size) : null;
                var ok = line?.Split(' ') is [var key, var count, var at] &&
                    int.TryParse(count, out var balance) && long.TryParse(at, out var sample) &&
                    pages.TryGetValue(key, out var page) && await ApplyReset(page, balance, sample);
                await pipe.WriteAsync(new byte[] { ok ? (byte)1 : (byte)0 }, token);
            }
            catch (Exception) when (!token.IsCancellationRequested) { await Task.Delay(250); }
            catch (Exception) { return; }
        }
    }

    bool Bound(Page p, string name, int generation)
    {
        if (IsDisposed || p.tab.IsDisposed || !p.confirmed || p.generation != generation ||
            !IsUsage(p) || p.Expected != name || p.boundName != name || (Visible && tabs.SelectedTab == p.tab)) return false;
        var profiles = JsonSerializer.Deserialize<Profile[]>(File.ReadAllText(Path.Combine(Data, "profiles.json")));
        var marker = File.ReadAllText(p.marker);
        return profiles?.Any(x => x.key == p.profile.key && (x.name == null || x.name == name)) == true &&
            (marker == "1" ? p.profile.name == name : JsonSerializer.Deserialize<string>(marker) == name);
    }

    async Task<bool> ApplyReset(Page p, int count, long sample)
    {
        if (count < 1 || p.resetting || !p.loaded || p.Expected is not string name ||
            p.shown?.availableResets != count || p.shown.identity != name ||
            DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - sample is < 0 or > 600000) return false;
        var generation = p.generation;
        if (!Bound(p, name, generation)) return false;
        using var snapshot = JsonDocument.Parse(File.ReadAllText(p.file));
        if (snapshot.RootElement.GetProperty("at").GetInt64() != sample) return false;
        p.resetting = true;
        p.pending?.Cancel();
        var submitted = false;
        try
        {
            var before = p.shown;
            if (DateTime.UtcNow - p.lastFetch > TimeSpan.FromSeconds(25))
            {
                var deadline = Environment.TickCount64 + 8000;
                p.web.Reload();
                while (!p.tab.IsDisposed && Environment.TickCount64 < deadline &&
                       (generation == p.generation || p.shown?.availableResets == null)) await Task.Delay(100);
                if (generation == p.generation || p.shown?.identity != name || p.shown.availableResets != count) return false;
                generation = p.generation;
                before = p.shown;
            }
            async Task<string?> Press(string phase)
            {
                if (!Bound(p, name, generation)) return "stop";
                var js = $"{ResetScript}(() => {Script}, {JsonSerializer.Serialize(name)}, {count}, \"{phase}\")";
                return JsonSerializer.Deserialize<string>(await p.web.ExecuteScriptAsync(js).WaitAsync(TimeSpan.FromSeconds(2)));
            }
            if (await Press("start") != "pressed") return false;
            submitted = true;
            var phase = "confirm";
            var started = Environment.TickCount64;
            while (Environment.TickCount64 - started < 12000 && Bound(p, name, generation))
            {
                await Task.Delay(150);
                if (p.shown is { } after && after.availableResets == count - 1 &&
                    (after.primary > before.primary || after.secondary > before.secondary)) return true;
                if (phase == "done" || p.shown?.availableResets != count) continue;
                var result = await Press(phase);
                if (result == "selected") phase = "selected";
                else if (result != "wait" || Environment.TickCount64 - started > 3000) phase = "done";
            }
            if (!Bound(p, name, generation)) return false;
            p.web.Reload();
            while (Environment.TickCount64 - started < 24000 && !p.tab.IsDisposed)
            {
                await Task.Delay(200);
                if (p.generation != generation && p.shown is { } fresh && fresh.identity == name &&
                    fresh.availableResets == count - 1 && (fresh.primary > before.primary || fresh.secondary > before.secondary))
                    return true;
            }
            return false;
        }
        finally
        {
            p.resetting = false;
            if (submitted && !p.tab.IsDisposed) await Read(p);
        }
    }
}
