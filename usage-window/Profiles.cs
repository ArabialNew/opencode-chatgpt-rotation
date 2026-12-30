using System.Text.RegularExpressions;
using System.IO;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;

sealed partial class UsageWindow
{
    void RefreshIdle()
    {
        var now = DateTime.UtcNow;
        foreach (var p in pages.Values)
        {
            var age = now - p.lastFetch;
            if (age >= TimeSpan.FromMinutes(8) || (p.shown == null && age >= TimeSpan.FromSeconds(30)))
                Request(p, false);
        }
    }
    void Changed(string? file)
    {
        if (IsDisposed || file == null) return;
        if (file == "profiles.json") { Sync(); return; }
        if (file == "show.window") { ShowPage(pages.Values.FirstOrDefault(p => !p.confirmed)); return; }
        if (file.EndsWith(".showreset") || file.EndsWith(".showusage"))
        {
            if (!pages.TryGetValue(Path.GetFileNameWithoutExtension(file), out var selected)) return;
            try { if (!File.Exists(Path.Combine(Data, file))) return; File.Delete(Path.Combine(Data, file)); }
            catch (IOException) { return; }
            selected.revealReset = file.EndsWith(".showreset") && selected.confirmed;
            ShowPage(selected);
            if (selected.ready && selected.confirmed && selected.loaded)
            {
                if (!IsUsage(selected)) selected.web.CoreWebView2.Navigate(Usage);
                else if (DateTime.UtcNow - selected.lastFetch > TimeSpan.FromSeconds(15)) selected.web.Reload();
                else _ = Read(selected);
            }
            return;
        }
        if (file == "all.verify" || file == "all.refresh")
        {
            foreach (var p in pages.Values) Request(p, file == "all.refresh");
        }
        else if (file.EndsWith(".spent") && pages.TryGetValue(file[..^6], out var page))
        {
            var now = DateTime.UtcNow;
            if (now - page.lastSpent < TimeSpan.FromMilliseconds(250)) return;
            page.lastSpent = now;
            Request(page, true);
            foreach (var other in pages.Values)
                if (other != page && now - other.lastFetch > TimeSpan.FromMinutes(8)) Request(other, false);
        }
    }
    void StartSelected()
    {
        if (IsDisposed || Disposing) return;
        var page = pages.Values.FirstOrDefault(p => p.tab == tabs.SelectedTab);
        if (page != null) _ = Start(page);
    }
    void ShowPage(Page? page)
    {
        if (page != null) tabs.SelectedTab = page.tab;
        StartSelected();
        if (!ShowInTaskbar) ShowInTaskbar = true;
        if (!Visible) Show();
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Activate();
    }
    async void Request(Page p, bool spent)
    {
        if (!p.ready || !p.confirmed || p.tab.IsDisposed || !IsUsage(p) || p.pending != null || p.resetting) return;
        if (Visible && tabs.SelectedTab == p.tab) return;
        var age = DateTime.UtcNow - p.lastFetch;
        if (!spent && age.TotalSeconds < 15) return;
        using var pending = new CancellationTokenSource();
        p.pending = pending;
        try
        {
            var delay = spent ? Math.Max(0, 2 - age.TotalSeconds) : 0;
            if (delay > 0) await Task.Delay(TimeSpan.FromSeconds(delay), pending.Token);
            if (p.tab.IsDisposed || !p.confirmed || !IsUsage(p) || p.resetting || (Visible && tabs.SelectedTab == p.tab)) return;
            if (p.shown == null && (DateTime.UtcNow - p.lastFetch).TotalSeconds < 15)
            {
                p.refreshAfterRead = true;
                return;
            }
            p.refreshAfterRead = false;
            p.lastFetch = DateTime.UtcNow;
            p.web.CoreWebView2.Resume();
            p.web.Reload();
        }
        catch (OperationCanceledException) { }
        catch (InvalidOperationException) { }
        finally { p.pending = null; }
    }
    void Sync()
    {
        if (syncing || IsDisposed) return;
        syncing = true;
        try { SyncProfiles(); }
        finally { syncing = false; }
    }
    void SyncProfiles()
    {
        Profile[] profiles;
        try
        {
            profiles = JsonSerializer.Deserialize<Profile[]>(File.ReadAllText(Path.Combine(Data, "profiles.json")))!
                .Where(x => Regex.IsMatch(x.key, "^[0-9a-f]{32}$")).DistinctBy(x => x.key).ToArray();
        }
        catch { message.Text = "Ожидание списка аккаунтов из OpenCode…"; return; }
        Page? added = null;
        foreach (var p in pages.Values.Where(p => !profiles.Any(x => x.key == p.profile.key)).ToList())
        {
            pages.Remove(p.profile.key);
            p.pending?.Cancel();
            tabs.TabPages.Remove(p.tab);
            p.tab.Dispose();
            foreach (var ext in new[] { ".confirmed", ".json", ".state", ".spent", ".showusage", ".showreset" })
            {
                try { File.Delete(Path.Combine(Data, p.profile.key + ext)); } catch (IOException) { }
            }
        }
        foreach (var account in profiles)
        {
            if (!pages.TryGetValue(account.key, out var p))
            {
                p = new Page { profile = account, tab = new TabPage() };
                try
                {
                    if (File.Exists(p.marker))
                    {
                        var saved = File.ReadAllText(p.marker);
                        p.boundName = saved == "1" ? account.name : JsonSerializer.Deserialize<string>(saved);
                        p.confirmed = !string.IsNullOrWhiteSpace(p.boundName) &&
                            (account.name == null || account.name == p.boundName);
                    }
                }
                catch (Exception e) when (e is IOException or JsonException) { }
                if (!p.confirmed) added ??= p;
                pages.Add(account.key, p);
                tabs.TabPages.Add(p.tab);
                if (p.confirmed) _ = Start(p);
            }
            p.profile = account;
            p.tab.Text = p.Caption;
        }
        UpdateMessage();
        if (added != null && initialized && (background || Visible)) ShowPage(added);
        else if (added != null) tabs.SelectedTab = added.tab;
        if (Visible) StartSelected();
        initialized = true;
    }
    void UpdateMessage()
    {
        var count = pages.Values.Count(p => !p.confirmed);
        message.Text = count > 0
            ? $"Ожидают привязки: {count}. Войдите в соответствующий аккаунт ChatGPT, сверьте имя и нажмите «Подтвердить аккаунт»."
            : "Все аккаунты подключены. Окно можно закрыть — лимиты обновляются в фоне.";
    }
}
