using System.IO;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;

sealed partial class UsageWindow
{
    static bool IsUsage(Page p) => p.web.Source is Uri u && u.Scheme == "https" && u.Host == "chatgpt.com" && u.IsDefaultPort && u.AbsolutePath == "/settings/usage";
    async Task Start(Page p)
    {
        if (p.started || p.tab.IsDisposed) return;
        p.started = true;
        var bar = new Panel { Dock = DockStyle.Top, Height = 50, Padding = new Padding(10, 6, 6, 6) };
        var site = new Label { Dock = DockStyle.Top, Height = 28, Padding = new Padding(10, 0, 0, 0), TextAlign = ContentAlignment.MiddleLeft, BackColor = SystemColors.ControlLight };
        bar.Controls.AddRange([p.info, p.confirm, p.refresh]);
        p.tab.Controls.Add(p.web);
        p.tab.Controls.Add(bar);
        p.tab.Controls.Add(site);
        p.info.Text = "Подключение к ChatGPT…";
        p.Status("start");
        try
        {
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Root, "profiles", p.profile.key));
            if (p.tab.IsDisposed) return;
            if (!p.web.Visible)
            {
                p.tab.Size = new Size(1060, 700);
                p.web.Size = new Size(1060, 620);
            }
            _ = p.web.Handle;
            await p.web.EnsureCoreWebView2Async(env);
            if (p.tab.IsDisposed) return;
            var core = p.web.CoreWebView2;
            configureBrowser?.Invoke(core);
            core.Settings.IsPasswordAutosaveEnabled = false;
            core.Settings.IsGeneralAutofillEnabled = false;
            core.Settings.IsWebMessageEnabled = true;
            core.WebMessageReceived += (_, e) =>
            {
                if (!IsUsage(p) || !Uri.TryCreate(e.Source, UriKind.Absolute, out var source) ||
                    source.GetLeftPart(UriPartial.Path) != Usage || e.WebMessageAsJson != "\"quota-changed\"") return;
                _ = Read(p);
            };
            core.SourceChanged += (_, _) => site.Text = p.web.Source?.GetLeftPart(UriPartial.Authority) ?? "";
            core.NewWindowRequested += (_, e) => { e.Handled = true; if (Uri.TryCreate(e.Uri, UriKind.Absolute, out var u) && u.Scheme == "https") core.Navigate(e.Uri); };
            core.NavigationStarting += (_, e) =>
            {
                if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out var next) || next.Scheme != "https") { e.Cancel = true; return; }
                p.generation++;
                core.MemoryUsageTargetLevel = CoreWebView2MemoryUsageTargetLevel.Normal;
                p.loaded = false;
                p.confirm.Enabled = false;
                p.shown = null;
                p.lastFetch = DateTime.UtcNow;
                if (Uri.TryCreate(e.Uri, UriKind.Absolute, out var u) &&
                   (u.Host == "auth.openai.com" || u.AbsolutePath.StartsWith("/auth/")))
                {
                    try { p.Unlink(); } catch (IOException) { }
                    UpdateMessage();
                }
            };
            async Task Observe()
            {
                if (p.tab.IsDisposed || !IsUsage(p) || p.loaded) return;
                p.loaded = true;
                p.info.Text = "Ожидание данных Usage…";
                try
                {
                    await core.ExecuteScriptAsync($$"""
                        (() => {
                          if(location.origin!=="https://chatgpt.com" || location.pathname!=="/settings/usage")return
                          const sample=()=>{{Script}}
                          let previous=JSON.stringify(sample())
                          const observer=new MutationObserver(()=>{
                            if(location.pathname!=="/settings/usage")return
                            const values=JSON.stringify(sample())
                            if(values===previous)return
                            previous=values
                            window.chrome.webview.postMessage("quota-changed")
                          })
                          observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:["aria-label","title","datetime","disabled","aria-disabled"]})
                        })()
                        """);
                    await Read(p);
                }
                catch (Exception ex) { p.loaded = false; p.Status("observe " + ex.GetType().Name); }
            }
            core.DOMContentLoaded += async (_, _) => await Observe();
            core.NavigationCompleted += async (_, e) =>
            {
                if (!e.IsSuccess || !IsUsage(p)) p.Status($"navigation {e.WebErrorStatus} usage={IsUsage(p)}");
                if (e.IsSuccess) await Observe();
                else
                {
                    p.loaded = false;
                    p.info.Text = "Страница недоступна. Нажмите «Открыть Usage».";
                }
            };
            p.refresh.Click += (_, _) => core.Navigate(Usage);
            p.confirm.Click += async (_, _) => await Confirm(p);
            p.refresh.Enabled = true;
            p.ready = true;
            core.Navigate(Usage);
        }
        catch (Exception e) { if (!p.tab.IsDisposed) { p.info.Text = "Ошибка WebView2: " + e.GetType().Name; p.Status("start " + e.GetType().Name); } }
    }
    async Task Confirm(Page p)
    {
        if (!p.ready || p.tab.IsDisposed || !p.confirm.Enabled) return;
        try
        {
            if (p.confirmed) p.Unlink();
            else if (IsUsage(p) && p.shown?.identity is string name)
            {
                var tmp = p.marker + ".tmp";
                File.WriteAllText(tmp, JsonSerializer.Serialize(name));
                File.Move(tmp, p.marker, true);
                p.boundName = name;
                p.confirmed = true;
                p.tab.Text = p.Caption;
                p.shown = null;
            }
            UpdateMessage();
            await Read(p);
            if (p.confirmed && !p.tab.IsDisposed && pages.Values.FirstOrDefault(q => !q.confirmed) is Page next)
                tabs.SelectedTab = next.tab;
        }
        catch (IOException) { p.info.Text = "Не удалось сохранить привязку. Повторите попытку."; }
    }
    async Task Read(Page p)
    {
        if (!p.ready || p.tab.IsDisposed) return;
        if (p.busy) { p.readAgain = true; return; }
        p.busy = true;
        try
        {
            if (!IsUsage(p))
            {
                p.confirm.Enabled = false;
                p.info.Text = "Завершите вход на сайте и нажмите «Открыть Usage».";
                return;
            }
            if (!p.loaded) return;
            var generation = p.generation;
            p.web.CoreWebView2.Resume();
            var result = await p.web.ExecuteScriptAsync(Script);
            if (p.tab.IsDisposed || generation != p.generation || !IsUsage(p)) return;
            var data = JsonSerializer.Deserialize<Limits>(result);
            p.Status($"values={data?.primary != null}/{data?.secondary != null} named={data?.identity != null} match={p.Expected == data?.identity} confirmed={p.confirmed}");
            if (data == null || (data.primary == null && data.secondary == null) || data.primary is < 0 or > 100 || data.secondary is < 0 or > 100)
            {
                p.confirm.Enabled = false;
                p.info.Text = "Проценты пока не найдены. Проверьте раздел Usage.";
                return;
            }
            if (string.IsNullOrWhiteSpace(data.identity) || (p.Expected != null && data.identity != p.Expected))
            {
                p.info.Text = p.Expected == null ? "Ожидание имени профиля ChatGPT…" : "Ожидается профиль " + p.Expected + ". Сверьте аккаунт на сайте.";
                p.confirm.Enabled = false;
                if (data.identity != null) { File.Delete(p.file); p.shown = null; }
                return;
            }
            p.confirm.Enabled = true;
            p.confirm.Text = p.confirmed ? "Отменить привязку" : "Подтвердить аккаунт";
            static string F(double? x) => x.HasValue ? $"{x}%" : "—";
            var summary = $"5 часов: {F(data.primary)}    Неделя: {F(data.secondary)}";
            if (!p.confirmed) { p.info.Text = $"{data.identity}  ·  {summary}"; p.shown = data; return; }
            if (p.revealReset && data.availableResets != null)
            {
                p.revealReset = false;
                await p.web.ExecuteScriptAsync("""
                    (() => {
                      if(location.origin!=="https://chatgpt.com" || location.pathname!=="/settings/usage")return
                      const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT)
                      while(walker.nextNode()){
                        const node=walker.currentNode
                        if(/^(сброс лимита использования|usage limit resets?|usage resets?|limit resets?)$/i.test(node.textContent.trim()) && node.parentElement.getClientRects().length){
                          node.parentElement.scrollIntoView({block:"center",behavior:"instant"})
                          return
                        }
                      }
                    })()
                    """);
                if (p.tab.IsDisposed || generation != p.generation || !p.confirmed || !IsUsage(p)) return;
            }
            if (data == p.shown) return;
            var json = JsonSerializer.Serialize(new { data.primary, data.secondary, data.primaryReset, data.secondaryReset, data.availableResets, name = data.identity, at = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() });
            File.WriteAllText(p.file + ".tmp", json);
            File.Move(p.file + ".tmp", p.file, true);
            p.shown = data;
            if (!Visible || tabs.SelectedTab != p.tab)
                await p.web.CoreWebView2.TrySuspendAsync();
            p.info.Text = $"{summary}    Обновлено в {DateTime.Now:HH:mm:ss}";
            if (p.refreshAfterRead)
            {
                p.refreshAfterRead = false;
                Request(p, true);
            }
        }
        catch (Exception e) { if (!p.tab.IsDisposed) { p.info.Text = "Ошибка обновления: " + e.GetType().Name; p.Status("read " + e.GetType().Name); } }
        finally
        {
            p.busy = false;
            if (p.readAgain && !p.tab.IsDisposed) { p.readAgain = false; _ = Read(p); }
        }
    }
}
