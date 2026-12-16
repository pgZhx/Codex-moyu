using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Markup;

namespace CodexMoyu
{
    internal static class PanelProgram
    {
        private static string RequiredPath(string name, string extension)
        {
            string path = Environment.GetEnvironmentVariable(name);
            if (String.IsNullOrEmpty(path) || !Path.IsPathRooted(path) || !File.Exists(path)
                || !String.Equals(Path.GetExtension(path), extension, StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("启动文件不存在。请重新运行 control.cmd。");
            return Path.GetFullPath(path);
        }

        private static string Resource(string name)
        {
            using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
            using (StreamReader reader = new StreamReader(stream, Encoding.UTF8)) return reader.ReadToEnd();
        }

        internal static Window Load(string script)
        {
            string markup = Resource("ControlPanel.xaml").Replace("<!--THEME-->", Resource("PanelTheme.xaml"))
                .Replace("<!--ART-->", Resource("PanelArt.xaml"))
                .Replace("__PANEL__", Assembly.GetExecutingAssembly().GetName().Name);
            Window window = (Window)XamlReader.Parse(markup);
            string root = Path.GetDirectoryName(Path.GetDirectoryName(script));
            Uri directory = new Uri(Path.GetFullPath(root) + Path.DirectorySeparatorChar, UriKind.Absolute);
            // Load private faces from this copy only. No registry or permanent font installation.
            string faces = "./fonts/#Anthropic Serif Web Display Light, ./fonts/#Anthropic Serif Web, ./fonts/#Anthropic Serif Web Text Light, "
                + "Anthropic Serif Web Display Light, Anthropic Serif Web, Anthropic Serif, ./fonts/#Moyu Serif, "
                + "Georgia, Noto Serif SC, Source Han Serif SC, SimSun";
            window.FontFamily = new System.Windows.Media.FontFamily(directory, faces);
            window.Resources["ArtPath"] = Path.Combine(root, "art");
            window.Resources["AppearanceMode"] = Environment.GetEnvironmentVariable("CODEX_MOYU_APPEARANCE") ?? "system";
            PanelPalette.FollowSystem(window);
            window.Icon = (System.Windows.Media.ImageSource)window.FindResource("Logo");
            double scale = Math.Min(1, Math.Min((SystemParameters.WorkArea.Width - 12) / 928,
                (SystemParameters.WorkArea.Height - 12) / 650));
            window.Width = Math.Floor(928 * scale);
            window.Height = Math.Floor(650 * scale);
            return window;
        }

        [STAThread]
        private static void Main()
        {
            try
            {
                string node = RequiredPath("CODEX_MOYU_PANEL_NODE", ".exe");
                string script = RequiredPath("CODEX_MOYU_PANEL_BRIDGE", ".mjs");
                string key;
                using (SHA256 sha = SHA256.Create())
                    key = "Local\\Moyu-" + BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(script.ToUpperInvariant()))).Substring(0, 24);
                bool first;
                using (EventWaitHandle show = new EventWaitHandle(false, EventResetMode.AutoReset, key, out first))
                {
                    if (!first) { show.Set(); return; }
                    Application app = new Application();
                    Window window = Load(script);
                    using (PanelBridge bridge = new PanelBridge(node, script))
                    using (ControlPanel panel = new ControlPanel(window, bridge))
                    {
                        RegisteredWaitHandle waiter = ThreadPool.RegisterWaitForSingleObject(show, delegate {
                            window.Dispatcher.BeginInvoke(new Action(panel.Restore));
                        }, null, Timeout.Infinite, false);
                        try { app.Run(window); } finally { waiter.Unregister(null); }
                    }
                }
            }
            catch (Exception error)
            {
                MessageBox.Show("面板未能启动，请通过 control.cmd 重试。\n" + error.GetBaseException().Message,
                    "Codex Moyu", MessageBoxButton.OK, MessageBoxImage.Error);
            }
        }
    }

    internal sealed class Site
    {
        public string name { get; set; }
        public string url { get; set; }
        public bool enabled { get; set; }
    }

    internal sealed class Settings
    {
        public List<Site> sites { get; set; }
        public string siteMode { get; set; }
        public string focusMode { get; set; }
        public int openDelaySeconds { get; set; }
        public int maxBreakMinutes { get; set; }
        public bool motionEnabled { get; set; }
        public bool resumePlayback { get; set; }
    }

    internal sealed class AppStatus
    {
        public bool recorded { get; set; }
        public string issue { get; set; }
        public bool installed { get; set; }
        public bool complete { get; set; }
        public bool disabled { get; set; }
        public int registered { get; set; }
        public int total { get; set; }
        public string mode { get; set; }
    }

    internal sealed class Today
    {
        public int count { get; set; }
        public long seconds { get; set; }
    }

    internal sealed class Activity
    {
        public string at { get; set; }
        public string kind { get; set; }
        public string provider { get; set; }
        public string reason { get; set; }
        public string @event { get; set; }
        public int durationSeconds { get; set; }
    }

    internal sealed class Reply
    {
        public string error { get; set; }
        public string notice { get; set; }
        public bool warning { get; set; }
        public bool enabled { get; set; }
        public bool installed { get; set; }
        public bool foreign { get; set; }
        public bool running { get; set; }
        public string appVersion { get; set; }
        public string appearance { get; set; }
        public string controllerVersion { get; set; }
        public string controllerUpdate { get; set; }
        public string phase { get; set; }
        public string stage { get; set; }
        public string provider { get; set; }
        public long delaySince { get; set; }
        public long openAt { get; set; }
        public long playingSince { get; set; }
        public long limitAt { get; set; }
        public long snoozeUntil { get; set; }
        public string mode { get; set; }
        public int siteCount { get; set; }
        public int openDelaySeconds { get; set; }
        public int maxBreakMinutes { get; set; }
        public bool motionEnabled { get; set; }
        public string focusMode { get; set; }
        public Today today { get; set; }
        public Dictionary<string, AppStatus> apps { get; set; }
        public string revision { get; set; }
        public Settings settings { get; set; }
        public Reply status { get; set; }
        public List<Activity> events { get; set; }
        public bool desktopRunning { get; set; }
        public string version { get; set; }
    }

    // The child is a private line-oriented pipe, never a web UI. Only one request
    // can be in flight so periodic updates cannot consume a command's response.
    internal sealed class PanelBridge : IDisposable
    {
        private readonly string node, script;
        private readonly JavaScriptSerializer json = new JavaScriptSerializer();
        private readonly SemaphoreSlim serial = new SemaphoreSlim(1, 1);
        private Process child;
        private StreamWriter writer;
        private bool disposed;

        internal PanelBridge(string node, string script)
        {
            this.node = node;
            this.script = script;
        }

        private void Start()
        {
            if (child != null && !child.HasExited) return;
            Disconnect(false);
            ProcessStartInfo info = new ProcessStartInfo {
                FileName = node, Arguments = "\"" + script + "\" serve", WorkingDirectory = Path.GetDirectoryName(script),
                UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true, RedirectStandardOutput = true,
                RedirectStandardError = true, StandardOutputEncoding = new UTF8Encoding(false)
            };
            child = Process.Start(info);
            child.BeginErrorReadLine();
            writer = new StreamWriter(child.StandardInput.BaseStream, new UTF8Encoding(false));
            writer.AutoFlush = true;
        }

        internal async Task<Reply> Call(string action, object data = null)
        {
            await serial.WaitAsync();
            try
            {
                if (disposed) throw new ObjectDisposedException("控制面板");
                Reply reply;
                try
                {
                    Start();
                    await writer.WriteLineAsync(json.Serialize(new { action = action, data = data }));
                    Task<string> read = child.StandardOutput.ReadLineAsync();
                    int timeout = action == "connect" || action == "disconnect" ? 90000 : action == "check" ? 55000 :
                        action == "status" || action == "settings" || action == "activity" ? 6000 : 25000;
                    using (CancellationTokenSource cancel = new CancellationTokenSource())
                    {
                        if (await Task.WhenAny(read, Task.Delay(timeout, cancel.Token)) != read)
                            throw new TimeoutException("操作超时，请刷新确认状态。");
                        cancel.Cancel();
                    }
                    string line = await read;
                    if (String.IsNullOrEmpty(line)) throw new IOException("面板连接已关闭，请点击刷新重试。");
                    reply = json.Deserialize<Reply>(line);
                    if (reply == null) throw new IOException("面板返回了空数据。");
                }
                catch
                {
                    Disconnect(true);
                    throw;
                }
                if (!String.IsNullOrEmpty(reply.error)) throw new InvalidOperationException(reply.error);
                return reply;
            }
            finally { serial.Release(); }
        }

        private void Disconnect(bool timeout)
        {
            if (child == null) return;
            if (writer != null) { try { writer.Dispose(); } catch (IOException) { } writer = null; }
            if (timeout) { try { if (!child.HasExited) child.Kill(); } catch (Exception) { } }
            child.Dispose();
            child = null;
        }

        public void Dispose()
        {
            disposed = true;
            Disconnect(false);
        }
    }
}
