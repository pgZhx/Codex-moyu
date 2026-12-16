using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using Forms = System.Windows.Forms;

namespace CodexMoyu
{
    internal sealed partial class ControlPanel : IDisposable
    {
        private static readonly string[] Pages = { "Home", "Sites", "Options", "Apps", "History" };
        private readonly Window view;
        private readonly PanelBridge bridge;
        internal readonly PanelMotion Motion;
        private readonly DispatcherTimer poll = new DispatcherTimer();
        private readonly DispatcherTimer tick = new DispatcherTimer();
        private Forms.NotifyIcon tray;
        private Forms.ToolStripMenuItem trayToggle, traySnooze, trayPause;
        private System.Drawing.Icon icon;
        private Reply state;
        private string page = "Home";
        private bool closed, busy, reading, dirty, valid;
        private bool allowClose, dialog;
        private long messageUntil;
        private IInputElement previousFocus;
        private Action confirm;
        private static readonly DateTime Epoch = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc);

        internal ControlPanel(Window window, PanelBridge client)
        {
            view = window;
            bridge = client;
            Motion = new PanelMotion(window);
            Label("Version", "v" + (Environment.GetEnvironmentVariable("CODEX_MOYU_VERSION") ?? "0.5.1"));
            foreach (string name in Pages)
            {
                string key = name;
                Get<RadioButton>("Nav" + key).Checked += delegate { Navigate(key); };
            }
            Get<Grid>("TitleBar").MouseLeftButtonDown += Drag;
            Get<StackPanel>("Brand").MouseLeftButtonDown += Drag;
            Button("Close").Click += delegate { view.Close(); };
            Button("Minimize").Click += delegate { view.WindowState = WindowState.Minimized; };
            Button("GoSites").Click += delegate { Navigate("Sites"); };
            Button("GoApps").Click += delegate { Navigate("Apps"); };
            Button("Refresh").Click += delegate { Refresh(true); };
            Button("UpdateController").Click += delegate {
                if (state == null || state.controllerUpdate != "ready") return;
                ShowDialog("切换到当前版本的后台？", "将重启空闲的摸鱼助手后台，保留现有网站、开关和应用接入。不会下载文件。",
                    "切换后台", delegate { Dismiss(); Execute("update-controller", null, "后台已切换到当前版本。"); });
            };
            Button("Pause").Click += delegate { PauseNow(); };
            Button("Toggle").Click += delegate { Toggle(); };
            Button("Secondary").Click += delegate { Secondary(); };
            Button("Cancel").Click += delegate { Dismiss(); };
            Button("Confirm").Click += delegate { if (confirm != null) confirm(); };
            InitGlass();
            var appearance = Get<StackPanel>("Appearance");
            foreach (RadioButton choice in appearance.Children)
            {
                if (Object.Equals(choice.Tag, view.Resources["AppearanceMode"]))
                {
                    choice.IsChecked = true;
                    Slide(Get<Grid>("AppearanceLens"), true, appearance.Children.IndexOf(choice) * choice.Width, false, false);
                }
                choice.Checked += ChooseAppearance;
            }
            InitSettings();
            InitApps();
            view.PreviewKeyDown += OnKey;
            view.Closing += Closing;
            view.Closed += delegate { closed = true; };
            view.ContentRendered += OnReady;
            view.StateChanged += WindowStateChanged;
            view.Activated += delegate {
                if (closed) return;
                PanelPalette.FollowSystem(view);
                RenderMotion();
                if (state != null) Refresh(false);
            };
            Microsoft.Win32.SystemEvents.UserPreferenceChanged += OnUserPreferenceChanged;
            view.Deactivated += delegate { RenderMotion(); };
            poll.Interval = TimeSpan.FromSeconds(3);
            poll.Tick += delegate { Refresh(false); };
            tick.Interval = TimeSpan.FromMilliseconds(500);
            tick.Tick += delegate {
                if (messageUntil > 0 && Now >= messageUntil) ResetMessage();
                if (page == "Home" && state != null) RenderClock();
            };
        }

        private async void ChooseAppearance(object sender, RoutedEventArgs args)
        {
            var tab = (RadioButton)sender;
            string mode = (string)tab.Tag;
            view.Resources["AppearanceMode"] = mode;
            ClearEdges();
            PanelPalette.FollowSystem(view);
            Slide(Get<Grid>("AppearanceLens"), true, ((StackPanel)tab.Parent).Children.IndexOf(tab) * tab.Width,
                Animate, false);
            try { await bridge.Call("appearance", new { appearance = mode }); }
            catch (Exception)
            {
                if (!closed && (string)view.Resources["AppearanceMode"] == mode)
                    Feedback("当前外观已切换，但未能记住选择。", true);
            }
        }

        private void OnUserPreferenceChanged(object sender, Microsoft.Win32.UserPreferenceChangedEventArgs args)
        {
            if (view.Dispatcher.HasShutdownStarted) return;
            view.Dispatcher.BeginInvoke(new Action(delegate {
                if (closed) return;
                PanelPalette.FollowSystem(view);
                RenderMotion();
            }));
        }

        private void OnReady(object sender, EventArgs args)
        {
            view.ContentRendered -= OnReady;
            InitTray();
            poll.Start();
            tick.Start();
            Refresh(false);
        }

        private T Get<T>(string name) where T : FrameworkElement { return (T)view.FindName(name); }
        private Button Button(string name) { return Get<Button>(name); }
        private void Label(string name, string value)
        {
            TextBlock label = Get<TextBlock>(name);
            if (label.Text != value) label.Text = value;
        }
        private void Visible(string name, bool show) { Get<FrameworkElement>(name).Visibility = show ? Visibility.Visible : Visibility.Collapsed; }
        private Style Style(string name) { return (Style)view.FindResource(name); }
        private static long Now { get { return (long)(DateTime.UtcNow - Epoch).TotalMilliseconds; } }
        private static string TimeText(long seconds)
        {
            seconds = Math.Max(0, seconds);
            return (seconds >= 3600 ? (seconds / 3600).ToString("00") + ":" : "")
                + ((seconds / 60) % 60).ToString("00") + ":" + (seconds % 60).ToString("00");
        }

        private static Brush Ink(string hex)
        {
            SolidColorBrush b = new SolidColorBrush((Color)ColorConverter.ConvertFromString(hex));
            b.Freeze();
            return b;
        }

        private void Drag(object sender, MouseButtonEventArgs args)
        {
            if (!dialog && args.ButtonState == MouseButtonState.Pressed) view.DragMove();
        }

        private void OnKey(object sender, KeyEventArgs args)
        {
            if (args.Key == Key.Escape && heldSwitch != null) { EndSwitch(null); args.Handled = true; return; }
            if (args.Key == Key.Escape && stretching != null) { EndScrub(null); args.Handled = true; return; }
            if (dialog)
            {
                if (args.Key == Key.Escape) { Dismiss(); args.Handled = true; }
                else if (args.Key == Key.Enter && !(Keyboard.FocusedElement is Button))
                {
                    if (confirm != null) confirm();
                    args.Handled = true;
                }
                return;
            }
            if (args.Key == Key.F5) { Refresh(true); args.Handled = true; return; }
            if (busy || Keyboard.Modifiers != ModifierKeys.Control) return;
            if (args.Key >= Key.D1 && args.Key <= Key.D5) Navigate(Pages[args.Key - Key.D1]);
            else if (args.Key == Key.S && dirty) Save();
            else if (args.Key == Key.N && page == "Sites" && Button("AddSite").IsEnabled) EditSite(-1);
            else if (args.Key == Key.Z && page == "Sites") UndoRemove();
            else if (args.Key == Key.P) PauseNow();
            else if (args.Key == Key.Enter) Toggle();
            else return;
            args.Handled = true;
        }

        internal void Navigate(string key)
        {
            if (busy || dialog || closed || page == key) return;
            string before = page;
            page = key;
            RadioButton tab = Get<RadioButton>("Nav" + key);
            tab.IsChecked = true;
            Label("PageTitle", tab.Content.ToString());
            foreach (string name in Pages) Visible(name, name == key);
            Visible("EditBar", key == "Options" || key == "Sites");
            ChangePage(before, key, tab);
            if ((key == "Sites" || key == "Options") && !dirty && !busy) LoadSettings();
            if (key == "History") Refresh(true);
            ResetMessage();
            RenderMotion();
        }

        private void ResetMessage()
        {
            messageUntil = 0;
            string message = "最小化到系统托盘，关闭面板不影响联动。";
            if (page == "Home" && state != null)
            {
                if (state.warning) { Feedback(state.notice, true, 0); return; }
                if (state.installed && state.mode == "live")
                {
                    string delay = state.openDelaySeconds > 0 ? "延迟 " + state.openDelaySeconds + " 秒" : "立即打开";
                    string limit = state.maxBreakMinutes > 0 ? "上限 " + state.maxBreakMinutes + " 分钟" : "不限时";
                    string focus = state.focusMode == "always" ? "总是返回" : state.focusMode == "never" ? "仅收起" : "智能回焦";
                    message = delay + "    ·    " + limit + "    ·    " + focus;
                }
            }
            if (page == "Sites") message = "网站使用独立的 Edge 登录资料。上下箭头可以调整轮换顺序。";
            if (page == "Options") message = "打开延迟可设为 0–300 秒，单次休息上限可设为 0–180 分钟。";
            if (page == "Apps") message = "诊断模式只记录事件。接入后请在对应应用新建对话测试。";
            if (page == "History") message = "记录只保存在本机。今日统计按休息结束时的本地日期计算。";
            Feedback(message, false, 0);
        }

        private void Feedback(string message, bool error = false, int milliseconds = 6000)
        {
            if (closed) return;
            TextBlock feedback = Get<TextBlock>("Feedback");
            feedback.Text = (message ?? "").Trim().Replace("\n", "  ");
            feedback.ToolTip = message;
            feedback.SetResourceReference(TextBlock.ForegroundProperty, error ? "Alert" : milliseconds == 0 ? "Secondary" : "Success");
            messageUntil = milliseconds == 0 ? 0 : Now + milliseconds;
        }

        private async void Refresh(bool manual)
        {
            if (closed || reading || busy || dialog) return;
            reading = true;
            try
            {
                Reply reply = await bridge.Call("status");
                if (closed || busy) return;
                Render(reply);
                if (page == "History" && view.IsVisible) RenderHistory((await bridge.Call("activity")).events);
                if (manual) Feedback("已刷新本机状态。");
            }
            catch (Exception ex)
            {
                valid = false;
                if (closed) return;
                Label("Service", "状态未确认");
                Visible("UpdateController", false);
                Visible("LocalHint", true);
                Label("LocalHint", "请刷新本机状态");
                if (state != null) Label("Version", "v" + state.appVersion);
                Label("Headline", "读取状态失败");
                Label("Description", "请检查配置文件，修复后点击右上方刷新。");
                SetButtons();
                Feedback(ex.Message, true, 12000);
            }
            finally { reading = false; }
        }

        private async void Execute(string action, object data, string success, Action<Reply> complete = null)
        {
            if (busy || closed || dialog) return;
            busy = true;
            SetButtons();
            Feedback(action == "check" || action == "connect" ? "正在检查本机环境，请稍候…" : "正在处理…", false, 90000);
            try
            {
                Reply reply = await bridge.Call(action, data);
                if (closed) return;
                if (complete != null) complete(reply);
                else Render(reply);
                Reply status = reply.status ?? reply;
                if (status.warning) Feedback(status.notice, true, 12000);
                else if (success != null) Feedback(success);
            }
            catch (Exception ex) { Feedback(ex.Message, true, 14000); }
            finally
            {
                busy = false;
                if (!closed) SetButtons();
            }
        }

        private void SetButtons()
        {
            bool can = !busy && valid && state != null && !state.foreign;
            Button("Toggle").IsEnabled = can;
            Button("Secondary").IsEnabled = can;
            Get<StackPanel>("Navigation").IsEnabled = !busy;
            Button("Pause").IsEnabled = can && (state.phase == "working" || state.phase == "waiting");
            Button("Refresh").IsEnabled = !busy;
            Button("UpdateController").IsEnabled = can && state.controllerUpdate == "ready";
            Get<Grid>("Sites").IsEnabled = !busy && !loading && draft != null;
            Get<Grid>("Options").IsEnabled = !busy && !loading && draft != null;
            Get<Grid>("Apps").IsEnabled = !busy && state != null && !state.foreign;
            Button("Save").IsEnabled = can && dirty && !loading;
            Button("Revert").IsEnabled = !busy && !loading;
            Visible("Working", busy);
            bool animate = busy && Animate;
            Get<ProgressBar>("Working").IsIndeterminate = animate;
            Get<ProgressBar>("Working").Value = animate ? 0 : 100;
            if (tray == null) return;
            trayToggle.Enabled = can && state.installed && (state.enabled || state.mode != "repair");
            trayToggle.Text = state != null && state.enabled ? "关闭联动" : "开启联动";
            traySnooze.Enabled = can && state.installed && state.enabled && state.mode == "live";
            traySnooze.Text = Snoozed ? "结束专注" : "专注 30 分钟";
            trayPause.Enabled = Button("Pause").IsEnabled;
            trayPause.Text = state != null && state.phase == "waiting" ? "结束等待" : "收起本轮";
        }

        private bool Snoozed { get { return state != null && state.snoozeUntil > Now; } }
        private void Toggle()
        {
            if (busy || !valid || state == null || state.foreign) return;
            if (!state.installed || (state.mode == "repair" && !state.enabled)) { Navigate("Apps"); return; }
            Execute(state.enabled ? "disable" : "enable", null, state.enabled ? "已关闭联动。" : "已开启联动，从下一轮任务生效。");
        }
        private void Secondary()
        {
            if (state == null || busy || !valid || state.foreign) return;
            if (state.enabled && state.mode == "repair") { Navigate("Apps"); return; }
            if (!state.enabled || !state.installed || state.mode != "live") { Navigate("Sites"); return; }
            int minutes = Snoozed ? 0 : 30;
            Execute("snooze", new { minutes = minutes }, minutes == 0 ? "已结束专注，下一轮恢复联动。" : "已开始 30 分钟专注，期间不会弹窗。");
        }
        private void PauseNow()
        {
            if (!valid || state == null || state.foreign) return;
            if (state.phase == "waiting") Execute("pause", null, "已结束等待。下一次提交任务即可联动。");
            else if (state.phase == "working") Execute("pause", null, "本轮已收起。下次提交任务会恢复。");
        }

        internal void Render(Reply next)
        {
            if (next == null || next.today == null || next.apps == null || !next.apps.ContainsKey("codex")
                || !next.apps.ContainsKey("antigravity")) throw new InvalidDataException("状态信息不完整，请重新启动面板。");
            bool started = state == null;
            state = next;
            valid = true;
            if (started) EnterGlass();
            bool update = next.controllerUpdate != null;
            bool matches = next.running && !String.IsNullOrEmpty(next.controllerVersion) && next.controllerVersion == next.appVersion;
            Label("Service", next.warning ? "需要检查" : update ? "后台版本不同" : next.running ? "后台已连接" : "后台待命");
            Label("Version", "v" + next.appVersion + (matches ? "  ·  版本一致" : ""));
            Get<TextBlock>("Version").ToolTip = "面板 v" + next.appVersion + "\n后台 " +
                (!next.running ? "未启动" : String.IsNullOrEmpty(next.controllerVersion) ? "未标记版本" : "v" + next.controllerVersion);
            Label("LocalHint", next.controllerUpdate == "busy" ? "本轮结束后可切换" : "仅在本机运行");
            Visible("LocalHint", next.controllerUpdate != "ready");
            Visible("UpdateController", next.controllerUpdate == "ready");
            Get<System.Windows.Shapes.Ellipse>("ServiceDot").SetResourceReference(System.Windows.Shapes.Shape.FillProperty, next.warning ? "Alert" : "Dot");
            Label("SiteCount", next.siteCount.ToString());
            Label("TodayCount", next.today.count.ToString());
            Label("ToggleText", !next.installed ? "接入应用" : next.mode == "repair" && !next.enabled ? "检查接入" : next.enabled ? "关闭联动" : "开启联动");
            bool settings = !next.enabled || !next.installed || next.mode != "live";
            Label("SecondaryText", next.enabled && next.mode == "repair" ? "管理接入" : settings ? "设置网站" : Snoozed ? "结束专注" : "专注 30 分钟");
            Get<System.Windows.Shapes.Path>("SecondaryGlyph").Data = Geometry.Parse(settings ?
                "M12,2 A10,10 0 1 0 12,22 A10,10 0 1 0 12,2 M2,12 H22 M12,2 C6,6 6,18 12,22 C18,18 18,6 12,2" :
                "M12,2 A10,10 0 1 0 12,22 A10,10 0 1 0 12,2 M12,7 V13 L16,15");
            Visible("Pause", next.phase == "working" || next.phase == "waiting");
            Button("Pause").Content = next.phase == "waiting" ? "结束等待" : "收起本轮";
            Button("Pause").ToolTip = next.phase == "waiting" ? "解除当前会话的联动，不影响原任务  Ctrl+P" : "暂停媒体，收起专用窗口  Ctrl+P";
            bool active = next.enabled && next.installed && !Snoozed && next.mode == "live";
            Get<Grid>("TideLayer").Opacity = active ? .95 : .82;
            Get<Border>("Hero").SetResourceReference(Border.BackgroundProperty, Snoozed ? "HeroFocus" : active ? "HeroActive" : "HeroOff");
            Get<System.Windows.Shapes.Ellipse>("StateDot").SetResourceReference(System.Windows.Shapes.Shape.FillProperty, active ? "Dot" : "Inactive");
            RenderClock();
            RenderApps();
            SetButtons();
            if (messageUntil == 0) ResetMessage();
            RenderMotion();
        }

        private void RenderMotion()
        {
            bool visible = state != null && page == "Home" && !dialog && view.IsVisible &&
                view.IsActive && view.WindowState != WindowState.Minimized;
            Motion.Update(visible, state != null && Animate && view.IsVisible && view.WindowState != WindowState.Minimized);
            if (!Animate || !ClearGlass || !view.IsVisible) RestGlass();
        }

        private void RenderProgress(Reply s, long now)
        {
            // A settings edit changes the next round, never the running clock.
            double countdown = s.delaySince > 0 ? s.openAt - s.delaySince : s.openDelaySeconds * 1000.0;
            double duration = s.limitAt - s.playingSince;
            bool delay = s.stage == "delay" && countdown > 0;
            bool limited = s.stage == "playing" && duration > 0 && s.playingSince > 0;
            Border track = Get<Border>("ProgressTrack");
            bool animate = track.IsVisible && Animate;
            Visible("ProgressTrack", delay || limited);
            if (!delay && !limited) return;
            double value = delay ? 1 - (s.openAt - now) / countdown : (s.limitAt - now) / duration;
            ScaleTransform scale = (ScaleTransform)Get<Border>("ProgressFill").RenderTransform;
            double fraction = Math.Max(0, Math.Min(1, value));
            if (animate)
                scale.BeginAnimation(ScaleTransform.ScaleXProperty, new DoubleAnimation(fraction, TimeSpan.FromMilliseconds(440)));
            else
            {
                scale.BeginAnimation(ScaleTransform.ScaleXProperty, null);
                scale.ScaleX = fraction;
            }
        }

        private void RenderClock()
        {
            if (!valid) return;
            long now = Now;
            Reply s = state;
            long elapsed = s.playingSince > 0 ? Math.Max(0, now - s.playingSince) / 1000 : 0;
            Label("TodayTime", TimeText(s.today.seconds));
            string title, tag, detail = s.notice;
            string app = s.provider == "antigravity" ? "Antigravity" : "Codex";
            if (s.foreign) { tag = "安装目录"; title = "请切换到原副本"; }
            else if (!s.installed) { tag = "首次使用"; title = "先接入桌面应用"; detail = "选择 Codex 或 Antigravity，让等待任务的时间变成一段小休息。"; }
            else if (s.mode == "repair" && s.phase == "idle") { tag = "应用接入"; title = "需要检查接入"; }
            else if (!s.enabled) { tag = "自动联动"; title = "联动已关闭"; detail = "现在不会打开网站，开启后从下一轮任务生效。"; }
            else if (s.mode == "probe") { tag = "仅记录事件"; title = "诊断模式"; detail = "到「应用接入」切换到正式联动，即可自动打开网站。"; }
            else if (Snoozed) { tag = "暂时不弹窗"; title = "专注中  " + TimeText((s.snoozeUntil - now + 999) / 1000); }
            else if (s.stage == "delay") {
                tag = app + " 正在工作"; title = "准备休息  " + TimeText((s.openAt - now + 999) / 1000);
                if (!s.warning) detail = "任务提前结束或切换到其他应用时，会跳过本轮休息。";
            }
            else if (s.stage == "opening") { tag = app + " 正在工作"; title = "正在打开网站"; }
            else if (s.stage == "playing") {
                tag = app + " 正在工作";
                title = "休息中  " + TimeText(elapsed);
                if (s.limitAt > 0) detail = "最晚 " + TimeText((s.limitAt - now + 999) / 1000) + " 后收起，任务提前结束也会立即收起。";
            }
            else if (s.stage == "returning") { tag = "任务状态已更新"; title = "正在收起窗口"; }
            else if (s.phase == "waiting") { tag = app + " 需要你"; title = "等待你的操作"; }
            else {
                tag = "等待下一轮任务"; title = "联动已开启";
                if (!s.warning && s.siteCount > 0 && (detail ?? "").StartsWith("已开启"))
                    detail = (s.openDelaySeconds == 0 ? "提交后立即" : "任务持续 " + s.openDelaySeconds + " 秒后") + "打开网站，结束时自动收起。";
            }
            RenderProgress(s, now);
            Label("Eyebrow", tag);
            Label("Headline", title);
            Label("Description", detail);
            Get<TextBlock>("Description").ToolTip = detail;
        }

        private void ShowDialog(string title, string body, string ok, Action accept, bool fields = false)
        {
            if (dialog || busy) return;
            previousFocus = Keyboard.FocusedElement;
            dialog = true;
            RenderMotion();
            confirm = accept;
            Label("DialogTitle", title);
            Label("DialogBody", body);
            Label("DialogError", "");
            Visible("DialogBody", !String.IsNullOrWhiteSpace(body));
            Visible("SiteFields", fields);
            Button("Confirm").Content = ok;
            Get<Grid>("MainLayout").IsEnabled = false;
            ShowSheet();
            if (fields) Get<TextBox>("SiteUrl").Focus();
            else Button("Cancel").Focus();
        }

        private void Dismiss()
        {
            dialog = false;
            RenderMotion();
            confirm = null;
            HideSheet();
            Get<Grid>("MainLayout").IsEnabled = true;
            FrameworkElement opener = previousFocus as FrameworkElement;
            if (opener != null && opener.IsVisible && opener.IsEnabled) Keyboard.Focus(opener);
            else if (page == "Sites") Button("AddSite").Focus();
            else Get<RadioButton>("Nav" + page).Focus();
            previousFocus = null;
        }

        [DllImport("user32.dll")]
        private static extern bool DestroyIcon(IntPtr handle);

        private System.Drawing.Icon TrayIcon()
        {
            DrawingVisual drawing = new DrawingVisual();
            using (DrawingContext dc = drawing.RenderOpen())
            {
                dc.DrawEllipse(Ink("#FAF5E9"), null, new Point(32, 32), 32, 32);
                dc.DrawImage(view.Icon, new Rect(5, 10, 54, 42));
            }
            RenderTargetBitmap frame = new RenderTargetBitmap(64, 64, 96, 96, PixelFormats.Pbgra32);
            frame.Render(drawing);
            PngBitmapEncoder png = new PngBitmapEncoder();
            png.Frames.Add(BitmapFrame.Create(frame));
            using (MemoryStream stream = new MemoryStream())
            {
                png.Save(stream);
                stream.Position = 0;
                using (System.Drawing.Bitmap bitmap = new System.Drawing.Bitmap(stream))
                {
                    IntPtr handle = bitmap.GetHicon();
                    try { return (System.Drawing.Icon)System.Drawing.Icon.FromHandle(handle).Clone(); }
                    finally { DestroyIcon(handle); }
                }
            }
        }

        private void InitTray()
        {
            icon = TrayIcon();
            tray = new Forms.NotifyIcon { Icon = icon, Text = "Codex Moyu · 双击打开面板" };
            Forms.ContextMenuStrip menu = new Forms.ContextMenuStrip();
            menu.Items.Add("打开控制面板", null, delegate { Restore(); });
            menu.Items.Add(new Forms.ToolStripSeparator());
            trayToggle = new Forms.ToolStripMenuItem("联动开关", null, delegate { Toggle(); });
            trayPause = new Forms.ToolStripMenuItem("收起本轮", null, delegate { PauseNow(); });
            traySnooze = new Forms.ToolStripMenuItem("专注 30 分钟", null, delegate { Secondary(); });
            menu.Items.Add(trayToggle);
            menu.Items.Add(trayPause);
            menu.Items.Add(traySnooze);
            menu.Items.Add(new Forms.ToolStripSeparator());
            menu.Items.Add("退出面板", null, delegate { Restore(); view.Close(); });
            tray.ContextMenuStrip = menu;
            tray.DoubleClick += delegate { Restore(); };
            SetButtons();
        }

        private void WindowStateChanged(object sender, EventArgs args)
        {
            if (view.WindowState != WindowState.Minimized || tray == null) return;
            tray.Visible = true;
            view.Hide();
            tick.Stop();
            poll.Interval = TimeSpan.FromSeconds(8);
            RenderMotion();
        }

        internal void Restore()
        {
            if (closed) return;
            if (tray != null) tray.Visible = false;
            if (!view.IsVisible) view.Show();
            view.WindowState = WindowState.Normal;
            view.Activate();
            tick.Start();
            poll.Interval = TimeSpan.FromSeconds(3);
            RenderMotion();
            Refresh(false);
        }

        private void Closing(object sender, CancelEventArgs args)
        {
            if (allowClose) return;
            if (dialog) { args.Cancel = true; Dismiss(); return; }
            if (busy) { args.Cancel = true; Feedback("正在保存或检查设置，请等操作完成后再关闭。"); return; }
            if (!dirty) return;
            args.Cancel = true;
            ShowDialog("放弃未保存的更改？", "网站和联动偏好还有更改未保存。取消后可以按 Ctrl+S 保存。", "放弃并关闭", delegate {
                Dismiss();
                allowClose = true;
                view.Close();
            });
        }

        public void Dispose()
        {
            closed = true;
            Microsoft.Win32.SystemEvents.UserPreferenceChanged -= OnUserPreferenceChanged;
            RestGlass();
            Motion.Dispose();
            poll.Stop();
            tick.Stop();
            if (tray != null) { tray.Visible = false; tray.ContextMenuStrip.Dispose(); tray.Dispose(); }
            if (icon != null) icon.Dispose();
        }
    }
}
