using System.IO;
using System.Text;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;

static class Check
{
    [STAThread] static int Main() => UsageWindow.CheckWindow();
}

sealed partial class UsageWindow
{
    protected override bool ShowWithoutActivation => true;
    static void Expect(bool ok, string detail)
    {
        if (!ok) throw new Exception(detail);
        Console.WriteLine("OK " + detail);
    }
    static async Task Until(Func<bool> test, string step)
    {
        var end = DateTime.UtcNow.AddSeconds(25);
        while (!test())
        {
            if (DateTime.UtcNow > end) throw new Exception("Timeout: " + step);
            await Task.Delay(50);
        }
    }
    static Profile Demo(int n) => new(n.ToString("x32"), n, "OpenAI " + n, n <= 4 ? "Demo " + n : null);
    static void Publish(int count)
    {
        var path = Path.Combine(Data, "profiles.json");
        File.WriteAllText(path + ".tmp", JsonSerializer.Serialize(Enumerable.Range(1, count).Select(Demo)));
        File.Move(path + ".tmp", path, true);
    }
    static void Stub(CoreWebView2 core)
    {
        core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
        core.WebResourceRequested += (_, args) =>
        {
            var n = Convert.ToInt32(Path.GetFileName(core.Environment.UserDataFolder), 16);
            var html = args.Request.Uri == Usage ? $"""
                <!doctype html><meta charset="UTF-8">
                <button aria-label="Profile for Demo {n}">Profile</button>
                <section><div>5-hour limit</div><div id="timer" title="{DateTime.UtcNow.AddHours(2):O}">Resets in 2h</div><div id="short">{n * 10}% left</div></section>
                <section><div>Weekly limit</div><div title="{DateTime.UtcNow.AddDays(3):O}">Resets in 3d</div><div id="week">40% left</div></section>
                <section style="margin-top:1100px;height:850px"><h2>Usage limit resets</h2><div>Available</div><div id="count">2</div>
                <button id="use" onclick="document.querySelector('dialog').showModal()">Use reset</button></section>
                <dialog>Reset usage limits?
                <label><input type="radio" name="window" checked>5 hours</label>
                <label><input type="radio" name="window" id="both">Both limits</label>
                <button onclick="if(!document.getElementById('both').checked)return;window.used=(window.used||0)+1;document.getElementById('count').textContent='1';document.getElementById('short').textContent='100% left';document.getElementById('week').textContent='100% left';this.parentNode.close()">Confirm reset</button></dialog>
                """ : "";
            args.Response = core.Environment.CreateWebResourceResponse(new MemoryStream(Encoding.UTF8.GetBytes(html)),
                200, "OK", "Content-Type: text/html; charset=utf-8");
        };
    }
    public static int CheckWindow()
    {
        Root = Path.Combine(Path.GetTempPath(), "opencode", "usage-offline-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(Data);
        ApplicationConfiguration.Initialize();
        int result = 1;
        using (var form = new UsageWindow(true, Stub) { Opacity = 0, StartPosition = FormStartPosition.Manual, Location = new Point(-5000, -5000) })
        {
            _ = form.Handle;
            form.BeginInvoke(async () =>
            {
                try { await form.RunChecks(); result = 0; }
                catch (Exception e)
                {
                    Console.Error.WriteLine(e);
                    foreach (var page in form.pages.Values) Console.Error.WriteLine(page.profile.number + " " + page.info.Text);
                }
                finally { Application.ExitThread(); }
            });
            Application.Run();
        }
        for (var i = 0; i < 200; i++)
        {
            try { Directory.Delete(Root, true); break; }
            catch (Exception e) when (i < 199 && e is IOException or UnauthorizedAccessException) { Thread.Sleep(100); }
        }
        return result;
    }
    async Task RunChecks()
    {
        for (var i = 1; i <= 4; i++) File.WriteAllText(Path.Combine(Data, Demo(i).key + ".confirmed"), "1");
        Publish(5);
        Sync();
        var unconfirmed = pages[Demo(5).key];
        await Until(() => pages.Values.Count(p => File.Exists(p.file)) == 4, "confirmed profiles ready");
        Expect(!Visible && !ShowInTaskbar && !unconfirmed.started && !File.Exists(unconfirmed.file), "no browser or popup for pending login at startup");
        ShowPage(unconfirmed);
        await Until(() => unconfirmed.confirm.Enabled, "explicitly opened pending login");
        Expect(Visible && tabs.SelectedTab == unconfirmed.tab && !File.Exists(unconfirmed.file), "explicit open loads only the selected login");
        Close();
        Publish(4);
        await Until(() => pages.Count == 4 && pages.Values.All(p => File.Exists(p.file)), "four legacy logins");
        Expect(!Visible, "four confirmed profiles start hidden");
        var idle = pages[Demo(1).key];
        var recent = pages[Demo(2).key];
        var generation = idle.generation;
        var other = recent.generation;
        idle.lastFetch = DateTime.UtcNow.AddHours(-8);
        RefreshIdle();
        await Until(() => idle.generation > generation && idle.shown != null, "unattended reload");
        Expect(!Visible && recent.generation == other, "hidden refresh after eight hours skips fresh profiles");
        generation = idle.generation;
        idle.shown = null;
        idle.lastFetch = DateTime.UtcNow.AddSeconds(-3);
        Request(idle, true);
        Expect(idle.refreshAfterRead && idle.generation == generation, "spend event preserves the in-flight page");
        await Read(idle);
        await Until(() => idle.generation > generation && idle.shown != null, "pending spend verified");
        Expect(!idle.refreshAfterRead && !Visible, "pending spend refreshed once without opening a window");
        Publish(5);
        await Until(() => pages.Count == 5 && Visible, "show on new profile");
        var fifth = pages[Demo(5).key];
        Expect(tabs.SelectedTab == fifth.tab, "new tab selected automatically");
        await Until(() => fifth.confirm.Enabled, "Usage parsed for fifth profile");
        Expect(!File.Exists(fifth.file) && fifth.shown?.identity == "Demo 5", "unconfirmed account cannot publish");
        await Confirm(fifth);
        await Until(() => File.Exists(fifth.file), "confirmation persisted");
        var json = JsonDocument.Parse(File.ReadAllText(fifth.file)).RootElement;
        Expect(json.GetProperty("primary").GetDouble() == 50 && json.GetProperty("secondary").GetDouble() == 40 &&
            json.GetProperty("name").GetString() == "Demo 5", "fifth account publishes both windows");
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        Expect(Math.Abs(json.GetProperty("primaryReset").GetInt64() - now - 7200000) < 30000 &&
            Math.Abs(json.GetProperty("secondaryReset").GetInt64() - now - 259200000) < 30000, "independent reset times reach disk");
        var updated = now + 3600000;
        await fifth.web.ExecuteScriptAsync($"document.getElementById('timer').title=new Date({updated}).toISOString()");
        await Until(() => File.ReadAllText(fifth.file).Contains($"\"primaryReset\":{updated}"), "timer-only update");
        Expect(fifth.shown?.primary == 50, "changed timer published with unchanged percentage");
        Expect(json.GetProperty("availableResets").GetInt32() == 2, "manual reset count is independent of scheduled dates");
        tabs.SelectedIndex = 0;
        File.WriteAllText(Path.Combine(Data, fifth.profile.key + ".showreset"), "");
        await Until(() => tabs.SelectedTab == fifth.tab && !fifth.busy, "requested account shown");
        Expect(await fifth.web.ExecuteScriptAsync("window.scrollY>0 && !window.used") == "true", "opens reset section without spending");
        await fifth.web.ExecuteScriptAsync("document.getElementById('count').textContent='0'");
        await Until(() => fifth.shown?.availableResets == 0, "reset balance change");
        Expect(File.ReadAllText(fifth.file).Contains("\"availableResets\":0"), "zero balance published");
        Close();
        Expect(!Visible && !IsDisposed, "closing the login window keeps background mode");
        var target = pages[Demo(2).key];
        string[] RequestArgs()
        {
            using var sample = JsonDocument.Parse(File.ReadAllText(target.file));
            return ["--use-reset", target.profile.key, "2", sample.RootElement.GetProperty("at").ToString()];
        }
        var args = RequestArgs();
        Expect(!await SendReset(["--use-reset", target.profile.key, "1", args[3]]), "balance mismatch rejected");
        Expect(!await SendReset(["--use-reset", target.profile.key, "2", "1"]), "expired request rejected");
        await target.web.ExecuteScriptAsync("document.getElementById('use').disabled=true");
        Expect(!await SendReset(args), "disabled site action rejected");
        await target.web.ExecuteScriptAsync("document.getElementById('use').disabled=false");
        Expect(await SendReset(args), "confirmed reset via background process");
        Expect(!Visible && target.shown is { primary: 100, secondary: 100, availableResets: 1 }, "both limits restored in background");
        Expect(!await SendReset(args) && await target.web.ExecuteScriptAsync("window.used") == "1", "replayed reset rejected");
        Expect(pages[Demo(1).key].shown?.primary == 10 && pages[Demo(3).key].shown?.availableResets == 2, "other accounts unchanged");
        target = pages[Demo(3).key];
        await target.web.ExecuteScriptAsync("""
            document.querySelector("h2").textContent="Сброс лимита использования"
            document.querySelector("h2 + div").textContent="Доступно"
            const button = document.getElementById("use")
            button.textContent="Использовать сброс"
            button.onclick=()=>{
              document.getElementById("count").textContent="1"
              document.getElementById("short").textContent="100% left"
            }
            """);
        Expect(await SendReset(RequestArgs()) && target.shown is { primary: 100, secondary: 40, availableResets: 1 },
            "Russian one-step action publishes only actual changes");
        Publish(5);
        await fifth.web.ExecuteScriptAsync("document.getElementById('short').textContent='17% left'");
        await Until(() => File.ReadAllText(fifth.file).Contains("\"primary\":17"), "live DOM update");
        Expect(!Visible, "repeated profile events do not reopen login");
        await fifth.web.ExecuteScriptAsync("document.querySelector('button').ariaLabel='Profile for Demo 55'");
        await Until(() => !File.Exists(fifth.file), "wrong profile discarded");
        Expect(!fifth.confirm.Enabled, "wrong identity cannot publish");
        Publish(4);
        await Until(() => pages.Count == 4 && fifth.tab.IsDisposed, "removed profile disposed");
        Expect(!File.Exists(fifth.file) && !File.Exists(fifth.marker) && !Visible, "removal clears binding and sample");
        Publish(5);
        await Until(() => Visible && pages.Count == 5, "re-add");
        Expect(!pages[Demo(5).key].confirmed, "re-add needs fresh confirmation");
        await Until(() => pages[Demo(5).key].confirm.Enabled, "re-added profile ready");
        Publish(0);
        await Until(() => pages.Count == 0, "all test browsers closed");
    }
}
