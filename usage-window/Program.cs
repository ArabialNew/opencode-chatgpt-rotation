using System.Text.Json;
using System.IO;
using System.Text.RegularExpressions;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

record Profile(string key, int number, string label, string? name);
record Limits(double? primary, double? secondary, string? identity, double? primaryReset, double? secondaryReset, int? availableResets);

sealed partial class UsageWindow : Form
{
    const string Usage = "https://chatgpt.com/settings/usage";
    static string Root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OpenCodeUsage");
    static string Data => Path.Combine(Root, "data");
    static readonly string Script = new StreamReader(typeof(UsageWindow).Assembly.GetManifestResourceStream("UsageWindow.read.js")!).ReadToEnd();
    readonly TabControl tabs = new() { Dock = DockStyle.Fill, Padding = new Point(16, 8) };
    readonly Dictionary<string, Page> pages = new();
    readonly bool background;
    readonly FileSystemWatcher watcher;
    readonly Action<CoreWebView2>? configureBrowser;
    bool syncing;
    readonly Label message = new() { Dock = DockStyle.Top, Height = 42, TextAlign = ContentAlignment.MiddleLeft, Padding = new Padding(12, 0, 0, 0) };
    sealed class Page
    {
        public required Profile profile;
        public required TabPage tab;
        public readonly WebView2 web = new() { Dock = DockStyle.Fill };
        public readonly Label info = new() { Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleLeft, AutoEllipsis = true };
        public readonly Button confirm = new() { Text = "Подтвердить аккаунт", Dock = DockStyle.Right, Width = 194, Enabled = false };
        public readonly Button refresh = new() { Text = "Открыть Usage", Dock = DockStyle.Right, Width = 145, Enabled = false };
        public bool ready, confirmed, busy, loaded, readAgain;
        public bool revealReset;
        public bool resetting;
        public string? boundName;
        public string? Expected => profile.name ?? boundName;
        public string Caption => $"№{profile.number}   {(Expected ?? profile.label)?.Replace("&", "&&")}";
        public int generation;
        public DateTime lastFetch;
        public DateTime lastSpent;
        public Limits? shown;
        public CancellationTokenSource? pending;
        public string file => Path.Combine(Data, profile.key + ".json");
        public string marker => Path.Combine(Data, profile.key + ".confirmed");
        string? lastStatus;
        public void Status(string state)
        {
            if (lastStatus == state || tab.IsDisposed) return;
            lastStatus = state;
            try { File.WriteAllText(Path.Combine(Data, profile.key + ".state"), state); }
            catch (IOException) { }
        }
        public void Unlink()
        {
            confirmed = false;
            boundName = null;
            shown = null;
            confirm.Text = "Подтвердить аккаунт";
            tab.Text = Caption;
            File.Delete(marker);
            File.Delete(file);
        }
    }

    [STAThread]
    static void Main(string[] args)
    {
        if (args is ["--use-reset", ..])
        {
            Environment.ExitCode = SendReset(args).GetAwaiter().GetResult() ? 0 : 13;
            return;
        }
        var silent = args.Contains("--background");
        Directory.CreateDirectory(Data);
        using var mutex = new Mutex(false, @"Local\OpenCodeUsageWindow");
        bool acquired;
        try { acquired = mutex.WaitOne(silent ? 8000 : 0); }
        catch (AbandonedMutexException) { acquired = true; }
        if (!acquired)
        {
            if (!silent) File.WriteAllText(Path.Combine(Data, "show.window"), "");
            else Environment.ExitCode = 12;
            return;
        }
        ApplicationConfiguration.Initialize();
        using var form = new UsageWindow(silent);
        if (silent)
        {
            _ = form.Handle;
            using var self = System.Diagnostics.Process.GetCurrentProcess();
            using var desktop = System.Diagnostics.Process.GetProcessesByName("opencode-desktop")
                .FirstOrDefault(p => p.SessionId == self.SessionId);
            if (desktop == null) return;
            desktop.Exited += (_, _) =>
            {
                if (!form.IsDisposed) form.BeginInvoke((Action)Application.ExitThread);
            };
            desktop.EnableRaisingEvents = true;
            form.Sync();
            Application.Run();
        }
        else Application.Run(form);
        mutex.ReleaseMutex();
    }
    UsageWindow(bool silent, Action<CoreWebView2>? configure = null)
    {
        configureBrowser = configure;
        background = silent;
        ShowInTaskbar = !silent;
        Text = "Лимиты ChatGPT · OpenCode";
        Font = new Font("Segoe UI", 10);
        AutoScaleMode = AutoScaleMode.Dpi;
        StartPosition = FormStartPosition.CenterScreen;
        Size = new Size(1080, 800);
        MinimumSize = new Size(820, 580);
        Controls.Add(tabs);
        Controls.Add(message);
        Shown += (_, _) => { if (!background) Sync(); };
        FormClosing += (_, e) =>
        {
            if (background && e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true; Hide(); ShowInTaskbar = false;
                foreach (var p in pages.Values)
                {
                    p.revealReset = false;
                    if (p.tab == tabs.SelectedTab) Request(p, true);
                }
            }
        };
        watcher = new FileSystemWatcher(Data) { SynchronizingObject = this, NotifyFilter = NotifyFilters.FileName | NotifyFilters.LastWrite };
        watcher.Created += (_, e) => Changed(e.Name);
        watcher.Changed += (_, e) => Changed(e.Name);
        watcher.Renamed += (_, e) => Changed(e.Name);
        watcher.Error += (_, _) => Sync();
        HandleCreated += (_, _) =>
        {
            watcher.EnableRaisingEvents = true;
            if (background && resetListener == null) BeginInvoke((Action)ListenForResets);
        };
        var refresh = new System.Windows.Forms.Timer { Interval = 30000 };
        refresh.Tick += (_, _) => RefreshIdle();
        if (background) refresh.Start();
        Disposed += (_, _) => { refresh.Dispose(); watcher.Dispose(); resetListener?.Cancel(); };
    }
}
