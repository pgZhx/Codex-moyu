using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace CodexMoyu
{
    internal static class PanelProgram
    {
        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [STAThread]
        private static void Main()
        {
            SetProcessDPIAware();
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            try
            {
                string node = GetPath("CODEX_MOYU_PANEL_NODE", ".exe");
                string bridge = GetPath("CODEX_MOYU_PANEL_BRIDGE", ".mjs");
                Application.Run(new ControlPanel(node, bridge));
            }
            catch (Exception ex)
            {
                MessageBox.Show("无法打开联动面板。\r\n" + ex.Message +
                    "\r\n请通过 Codex-Moyu 的面板启动入口重试。",
                    "Codex Moyu · 联动开关", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        private static string GetPath(string variable, string extension)
        {
            string value = Environment.GetEnvironmentVariable(variable);
            if (String.IsNullOrWhiteSpace(value))
                throw new InvalidOperationException("缺少环境变量 " + variable + "。");
            string root = Path.GetPathRoot(value);
            if (!Path.IsPathRooted(value) || root.Length < 3 || root.EndsWith(":"))
                throw new InvalidOperationException(variable + " 必须是完整的绝对文件路径。");
            string path = Path.GetFullPath(value);
            if (!String.Equals(Path.GetExtension(path), extension, StringComparison.OrdinalIgnoreCase)
                || !File.Exists(path))
                throw new InvalidOperationException(variable + " 指向的 " + extension + " 文件不存在或无效。");
            return path;
        }
    }

    internal sealed class BridgeState
    {
        internal bool Enabled;
        internal bool Installed;
        internal bool Running;
        internal string Mode;
        internal string Phase;
        internal string Notice;
    }

    internal sealed class BridgeRequest
    {
        internal string Command;
        internal int Timeout;
    }

    internal sealed class PanelBridge
    {
        private readonly string node;
        private readonly string bridge;

        internal PanelBridge(string node, string bridge)
        {
            this.node = node;
            this.bridge = bridge;
        }

        internal BridgeState Execute(BridgeRequest request)
        {
            if (request.Command != "status" && request.Command != "enable" && request.Command != "disable")
                throw new InvalidOperationException("不支持的桥接命令。");
            ProcessStartInfo info = new ProcessStartInfo();
            info.FileName = node;
            info.Arguments = QuoteArgument(bridge) + " " + request.Command;
            info.WorkingDirectory = Path.GetDirectoryName(bridge);
            info.UseShellExecute = false;
            info.CreateNoWindow = true;
            info.RedirectStandardOutput = true;
            info.RedirectStandardError = true;
            info.StandardOutputEncoding = new UTF8Encoding(false);
            info.StandardErrorEncoding = new UTF8Encoding(false);

            using (Process process = new Process())
            {
                process.StartInfo = info;
                Stopwatch clock = Stopwatch.StartNew();
                if (!process.Start())
                    throw new InvalidOperationException("Node 桥接未能启动，请检查启动路径。");
                Task<string> stdout = process.StandardOutput.ReadToEndAsync();
                Task<string> stderr = process.StandardError.ReadToEndAsync();
                // Observe read faults even if a timeout disposes the pipes first.
                ObserveFault(stdout);
                ObserveFault(stderr);
                if (!process.WaitForExit(Remaining(clock, request.Timeout)) ||
                    !Task.WaitAll(new Task[] { stdout, stderr }, Remaining(clock, request.Timeout)))
                {
                    string stopError = "";
                    try
                    {
                        // Only this invocation's Node process; never its children or other processes.
                        if (!process.HasExited) process.Kill();
                    }
                    catch (Exception ex)
                    {
                        stopError = " 无法终止本次桥接：" + ex.Message;
                    }
                    throw new TimeoutException("桥接超时，未能确认结果。请点击刷新确认实际状态后重试。" + stopError);
                }
                return Parse(stdout.Result, stderr.Result, process.ExitCode, request.Command);
            }
        }

        private static void ObserveFault(Task task)
        {
            task.ContinueWith(delegate(Task failed) { GC.KeepAlive(failed.Exception); },
                TaskContinuationOptions.OnlyOnFaulted | TaskContinuationOptions.ExecuteSynchronously);
        }

        private static int Remaining(Stopwatch clock, int timeout)
        {
            return (int)Math.Max(0L, timeout - clock.ElapsedMilliseconds);
        }

        private static string QuoteArgument(string value)
        {
            StringBuilder quoted = new StringBuilder("\"");
            int slashes = 0;
            foreach (char c in value)
            {
                if (c == '\\') { slashes++; continue; }
                quoted.Append('\\', c == '"' ? slashes * 2 + 1 : slashes);
                quoted.Append(c);
                slashes = 0;
            }
            quoted.Append('\\', slashes * 2);
            return quoted.Append('"').ToString();
        }

        private static BridgeState Parse(string output, string stderr, int exitCode, string command)
        {
            Dictionary<string, object> json = null;
            try { json = new JavaScriptSerializer().DeserializeObject(output.Trim()) as Dictionary<string, object>; }
            catch (ArgumentException) { }
            catch (InvalidOperationException) { }
            object error;
            string message = json != null && json.TryGetValue("error", out error) ? error as string : null;
            if (exitCode != 0 || !String.IsNullOrWhiteSpace(message))
                throw new InvalidOperationException(!String.IsNullOrWhiteSpace(message) ? message :
                    "桥接执行失败（退出码 " + exitCode + "）。" + ShortDetail(stderr));
            if (json == null)
                throw new InvalidOperationException("桥接未返回有效 JSON。请检查 Node 和面板桥接版本。" + ShortDetail(stderr));
            object enabled, installed, running, mode, phase, notice;
            if (!json.TryGetValue("enabled", out enabled) || !(enabled is bool) ||
                !json.TryGetValue("installed", out installed) || !(installed is bool) ||
                !json.TryGetValue("running", out running) || !(running is bool) ||
                !json.TryGetValue("mode", out mode) || !(mode is string) ||
                ((string)mode != "live" && (string)mode != "probe") ||
                !json.TryGetValue("phase", out phase) || !(phase is string) ||
                ((string)phase != "working" && (string)phase != "idle" && (string)phase != "waiting") ||
                !json.TryGetValue("notice", out notice) || !(notice is string) ||
                !json.TryGetValue("error", out error) || (error != null && !(error is string)))
                throw new InvalidOperationException("桥接状态字段不完整或格式错误。请更新面板与桥接为同一版本。");
            if ((command == "enable" && !(bool)enabled) || (command == "disable" && (bool)enabled))
                throw new InvalidOperationException("桥接返回的开关状态与请求不一致，请刷新确认后重试。");
            return new BridgeState { Enabled = (bool)enabled, Installed = (bool)installed,
                Running = (bool)running, Mode = (string)mode, Phase = (string)phase, Notice = (string)notice };
        }

        private static string ShortDetail(string value)
        {
            value = (value ?? "").Trim();
            return value.Length > 240 ? value.Substring(0, 240) + "…" : value;
        }
    }

    internal sealed class ControlPanel : Form
    {
        private static readonly Color Teal = Color.FromArgb(25, 83, 78);
        private static readonly Color Muted = Color.FromArgb(109, 114, 109);
        private static readonly Color Paper = Color.FromArgb(248, 246, 239);
        private readonly PanelBridge bridge;
        private readonly BackgroundWorker worker = new BackgroundWorker();
        private readonly Timer timer = new Timer();
        private readonly ToolTip hints = new ToolTip();
        private readonly List<Font> fonts = new List<Font>();
        private readonly Label status;
        private readonly Label notice;
        private readonly Button toggle;
        private readonly Button refresh;
        private BridgeState state;
        private bool statusValid;
        private bool switching;
        private string queuedToggle;
        private string activeCommand;
        private string switchError;
        private Stopwatch switchClock;

        internal ControlPanel(string node, string script)
        {
            bridge = new PanelBridge(node, script);
            SuspendLayout();
            Name = "MoyuControlPanel";
            AccessibleName = Name;
            Text = "Codex Moyu · 联动开关";
            Font = MakeFont(10F, FontStyle.Regular);
            AutoScaleDimensions = new SizeF(96F, 96F);
            AutoScaleMode = AutoScaleMode.Dpi;
            ClientSize = new Size(520, 410);
            BackColor = Paper;
            ForeColor = Teal;
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;

            AddLabel("本机专用窗口", 32, 22, 456, 22, 9F, Muted, FontStyle.Regular);
            AddLabel("摸鱼联动", 30, 49, 458, 51, 26F, Teal, FontStyle.Bold);
            status = AddLabel("正在读取状态…", 32, 112, 246, 34, 11F, Muted, FontStyle.Bold);
            status.Name = "SwitchStatus";
            status.AccessibleName = status.Name;
            status.BackColor = Color.FromArgb(233, 233, 225);
            status.TextAlign = ContentAlignment.MiddleCenter;
            refresh = AddButton("刷新状态", "RefreshStatus", 388, 112, 100, 34, 9F);
            refresh.BackColor = Paper;
            refresh.ForeColor = Teal;
            refresh.FlatAppearance.BorderSize = 1;
            refresh.FlatAppearance.BorderColor = Color.FromArgb(207, 216, 204);
            refresh.TabIndex = 1;
            refresh.Click += delegate { RefreshStatus(true); };

            toggle = AddButton("等待状态确认", "ToggleMoyu", 32, 168, 456, 64, 15F);
            toggle.BackColor = Teal;
            toggle.ForeColor = Color.White;
            toggle.TabIndex = 0;
            toggle.Enabled = false;
            toggle.Click += ToggleClick;
            AddLabel("关闭：暂停并收起专用娱乐窗口。\r\n开启：从下一次 Prompt 生效。",
                32, 246, 456, 45, 10F, Muted, FontStyle.Regular);
            notice = AddLabel("正在连接本机联动状态…", 32, 299, 456, 53, 9F, Muted, FontStyle.Regular);
            notice.Name = "SwitchNotice";
            notice.AccessibleName = notice.Name;
            notice.AutoEllipsis = true;
            Label line = AddLabel("", 32, 364, 456, 1, 9F, Muted, FontStyle.Regular);
            line.BackColor = Color.FromArgb(222, 225, 215);
            AddLabel("关掉这个面板不会改变开关状态。仅控制本机专用窗口。",
                32, 377, 456, 22, 9F, Muted, FontStyle.Regular);

            worker.DoWork += delegate(object sender, DoWorkEventArgs args)
            {
                args.Result = bridge.Execute((BridgeRequest)args.Argument);
            };
            worker.RunWorkerCompleted += CommandCompleted;
            timer.Interval = 2000;
            timer.Tick += delegate { RefreshStatus(false); };
            Shown += delegate { RefreshStatus(false); };
            FormClosing += PanelClosing;
            ResumeLayout(false);
        }

        private Font MakeFont(float size, FontStyle style)
        {
            Font font = new Font("Microsoft YaHei UI", size, style, GraphicsUnit.Point);
            fonts.Add(font);
            return font;
        }

        private Label AddLabel(string text, int x, int y, int width, int height, float size, Color color, FontStyle style)
        {
            Label label = new Label { Text = text, Bounds = new Rectangle(x, y, width, height),
                Font = MakeFont(size, style), ForeColor = color, UseMnemonic = false };
            Controls.Add(label);
            return label;
        }

        private Button AddButton(string text, string id, int x, int y, int width, int height, float size)
        {
            Button button = new Button { Name = id, AccessibleName = id, Text = text,
                Bounds = new Rectangle(x, y, width, height), Font = MakeFont(size, FontStyle.Bold),
                FlatStyle = FlatStyle.Flat, UseVisualStyleBackColor = false, UseMnemonic = false };
            button.FlatAppearance.BorderSize = 0;
            Controls.Add(button);
            return button;
        }

        private void RefreshStatus(bool manual)
        {
            if (worker.IsBusy || switching) return;
            if (manual) switchError = null;
            StartCommand("status", 5000);
        }

        private void StartCommand(string command, int timeout)
        {
            timer.Stop();
            activeCommand = command;
            worker.RunWorkerAsync(new BridgeRequest { Command = command, Timeout = timeout });
        }

        private void ToggleClick(object sender, EventArgs args)
        {
            if (switching || !statusValid || state == null) return;
            switching = true;
            switchClock = Stopwatch.StartNew();
            queuedToggle = state.Enabled ? "disable" : "enable";
            switchError = null;
            RenderButtons();
            ShowNotice("正在切换，请稍候（最多 25 秒）。完成前请勿关闭面板。", false);
            if (!worker.IsBusy) StartToggle();
        }

        private void StartToggle()
        {
            string command = queuedToggle;
            queuedToggle = null;
            StartCommand(command, (int)Math.Max(1L, 25000L - switchClock.ElapsedMilliseconds));
        }

        private void CommandCompleted(object sender, RunWorkerCompletedEventArgs args)
        {
            if (IsDisposed || Disposing) return;
            bool wasToggle = activeCommand != "status";
            if (args.Error != null)
            {
                bool failedSwitch = wasToggle || switching;
                statusValid = false;
                switching = false;
                queuedToggle = null;
                string text = (failedSwitch ? "切换未能确认：" : "刷新失败：") + args.Error.Message +
                    " 请检查启动路径/桥接后点击刷新，确认实际状态再重试。";
                if (failedSwitch) switchError = text;
                RenderState();
                ShowNotice(text, true);
            }
            else
            {
                state = (BridgeState)args.Result;
                statusValid = true;
                if (wasToggle) switching = false;
                RenderState();
                if (queuedToggle != null)
                {
                    StartToggle();
                    return;
                }
                ShowNotice(String.IsNullOrEmpty(switchError) ? StateNotice() : switchError + " " + StateNotice(),
                    !String.IsNullOrEmpty(switchError));
            }
            RenderButtons();
            timer.Start();
        }

        private void RenderState()
        {
            status.Text = state == null ? "状态未知" :
                (state.Enabled ? "已开启" : "已关闭") + (statusValid ? "" : " · 上次确认");
            status.ForeColor = state != null && state.Enabled ? Teal : Muted;
            status.BackColor = state != null && state.Enabled ?
                Color.FromArgb(222, 238, 227) : Color.FromArgb(233, 233, 225);
        }

        private void RenderButtons()
        {
            toggle.Text = switching ? "正在切换…" : state == null ? "等待状态确认" :
                state.Enabled ? "关闭摸鱼联动" : "开启摸鱼联动";
            toggle.Enabled = statusValid && !switching;
            toggle.BackColor = toggle.Enabled ? Teal : Color.FromArgb(221, 227, 219);
            refresh.Enabled = !switching;
        }

        private string StateNotice()
        {
            string text = state.Notice.Trim();
            if (text.Length != 0) return text;
            if (!state.Installed) text = "尚未安装联动，请先完成 Codex-Moyu 安装。";
            if (state.Mode == "probe") text += " 当前为诊断模式，不会控制娱乐窗口。";
            if (text.Length != 0) return text.Trim();
            if (!state.Running) return "后台当前未运行。";
            return state.Phase == "working" ? "后台工作中。" :
                state.Phase == "waiting" ? "后台等待中。" : "后台空闲中。";
        }

        private void ShowNotice(string text, bool error)
        {
            notice.Text = text;
            notice.AccessibleDescription = text;
            notice.ForeColor = error ? Color.FromArgb(149, 66, 44) : Muted;
            hints.SetToolTip(notice, text);
        }

        private void PanelClosing(object sender, FormClosingEventArgs args)
        {
            if (worker.IsBusy || switching)
            {
                args.Cancel = true;
                ShowNotice(switching ? "正在切换，暂不能关闭。请等待本次操作完成后再关闭（最多 25 秒）。" :
                    "正在读取状态，暂不能关闭。请等待读取完成后再关闭（最多 5 秒）。", false);
                return;
            }
            timer.Stop();
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                timer.Dispose();
                worker.Dispose();
                hints.Dispose();
            }
            base.Dispose(disposing);
            if (disposing) foreach (Font font in fonts) font.Dispose();
        }
    }
}
