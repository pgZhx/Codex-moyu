using System;
using System.Collections.Generic;
using System.Globalization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Shapes;

namespace CodexMoyu
{
    internal sealed partial class ControlPanel
    {
        private readonly Dictionary<string, TextBlock> summaries = new Dictionary<string, TextBlock>();
        private readonly Dictionary<string, TextBlock> registrations = new Dictionary<string, TextBlock>();
        private readonly Dictionary<string, Button> connects = new Dictionary<string, Button>();
        private readonly Dictionary<string, Button> disconnects = new Dictionary<string, Button>();
        private readonly Dictionary<string, Button> probes = new Dictionary<string, Button>();

        private static string AppName(string key) { return key == "codex" ? "Codex" : "Antigravity"; }

        private static Border AppIcon(string key)
        {
            bool codex = key == "codex";
            Grid drawing = new Grid { Width = 25, Height = 25 };
            if (codex)
            {
                drawing.Children.Add(new Path { Data = Geometry.Parse("M3,5 L10,12 3,19 M13,19 H22"),
                    Stroke = Brushes.White, StrokeLineJoin = PenLineJoin.Round, StrokeThickness = 2.6, StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round });
            }
            else
            {
                LinearGradientBrush gradient = new LinearGradientBrush();
                gradient.GradientStops.Add(new GradientStop(InkColor("#A44A30"), 0));
                gradient.GradientStops.Add(new GradientStop(InkColor("#C46B47"), .48));
                gradient.GradientStops.Add(new GradientStop(InkColor("#8B563C"), 1));
                drawing.Children.Add(new Path { Data = Geometry.Parse("M2,20 C8,19 8,5 12.5,5 S17,19 23,20"), StrokeThickness = 4.3,
                    Stroke = gradient, StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round });
            }
            return new Border { Width = 46, Height = 46, CornerRadius = new CornerRadius(13), Background = Ink(codex ? "#463F37" : "#F5E5D9"),
                Child = drawing, Margin = new Thickness(0, 0, 14, 0) };
        }

        private static Color InkColor(string hex) { return (Color)ColorConverter.ConvertFromString(hex); }

        private void InitApps()
        {
            Grid summary = Get<Grid>("AppSummary");
            foreach (string id in new[] { "codex", "antigravity" })
            {
                string key = id, name = AppName(id);
                Button open = new Button { HorizontalContentAlignment = HorizontalAlignment.Stretch, Padding = new Thickness(22, 0, 20, 0) };
                Grid.SetColumn(open, id == "codex" ? 0 : 2);
                open.Click += delegate { Navigate("Apps"); };
                open.ToolTip = "管理 " + name + " 接入";
                System.Windows.Automation.AutomationProperties.SetName(open, open.ToolTip.ToString());
                Grid box = new Grid();
                StackPanel block = new StackPanel { Orientation = Orientation.Horizontal };
                block.Children.Add(AppIcon(id));
                StackPanel text = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
                text.Children.Add(new TextBlock { Text = name, FontSize = 19, FontWeight = FontWeights.SemiBold });
                TextBlock details = new TextBlock { Text = "读取中…", Style = Style("Muted"), FontWeight = FontWeights.Normal, Margin = new Thickness(0, 3, 0, 0) };
                text.Children.Add(details);
                summaries.Add(id, details);
                block.Children.Add(text);
                box.Children.Add(block);
                box.Children.Add(new Path { Data = (Geometry)view.FindResource("Chevron"), Width = 12, Height = 12, Style = Style("Glyph"),
                    HorizontalAlignment = HorizontalAlignment.Right, VerticalAlignment = VerticalAlignment.Center, Stroke = Ink("#888075") });
                open.Content = box;
                summary.Children.Add(open);

                Grid detail = new Grid();
                detail.RowDefinitions.Add(new RowDefinition { Height = new GridLength(46) });
                detail.RowDefinitions.Add(new RowDefinition());
                detail.RowDefinitions.Add(new RowDefinition { Height = new GridLength(38) });
                StackPanel header = new StackPanel { Orientation = Orientation.Horizontal };
                header.Children.Add(AppIcon(id));
                header.Children.Add(new TextBlock { Text = name, FontSize = 19, FontWeight = FontWeights.SemiBold });
                detail.Children.Add(header);
                TextBlock registered = new TextBlock { Style = Style("Muted"), HorizontalAlignment = HorizontalAlignment.Right };
                registrations[id] = registered;
                detail.Children.Add(registered);
                TextBlock explain = new TextBlock { TextWrapping = TextWrapping.Wrap, Style = Style("Muted"), LineHeight = 22,
                    Text = key == "codex" ? "提交任务时开始，审批、中断、结束时收起。接入后请在 Codex 的 /hooks 审核 5 个事件，再新建对话。" :
                        "桌面版 2.38 起支持。首次模型调用时开始，提问或结束时收起。接入后请新建对话测试。" };
                Grid.SetRow(explain, 1);
                detail.Children.Add(explain);
                StackPanel actions = new StackPanel { Orientation = Orientation.Horizontal };
                Grid.SetRow(actions, 2);
                Button check = new Button { Content = "检查环境", Margin = new Thickness(0, 0, 10, 0) };
                check.Click += delegate {
                    Execute("check", new { provider = key }, null, delegate(Reply reply) {
                        Feedback(name + "  " + reply.version + "  ·  环境检查通过" + (reply.desktopRunning ? "，已识别桌面窗口。" : "，请先打开应用窗口。"), false, 12000);
                    });
                };
                Button connect = new Button { Content = "接入应用", Style = Style("Primary"), Margin = new Thickness(0, 0, 10, 0) };
                connects[id] = connect;
                connect.Click += delegate { Connect(key, "live"); };
                Button probe = new Button { Content = "仅诊断", Margin = new Thickness(0, 0, 10, 0), ToolTip = "登记事件，只记录活动，不打开网站" };
                probes[id] = probe;
                probe.Click += delegate { Connect(key, "probe"); };
                Button remove = new Button { Content = "解除接入", Foreground = Ink("#A13C30"), Style = Style("Quiet") };
                disconnects[id] = remove;
                remove.Click += delegate {
                    ShowDialog("解除 " + name + " 接入？", "将先暂停当前休息，并移除本工具为 " + name + " 登记的事件。其他应用的接入、网站和登录资料会保留。", "解除接入", delegate {
                        Dismiss(); Execute("disconnect", new { provider = key }, name + " 已解除接入。");
                    });
                };
                actions.Children.Add(connect);
                actions.Children.Add(check);
                actions.Children.Add(probe);
                actions.Children.Add(remove);
                detail.Children.Add(actions);
                Get<Border>(key == "codex" ? "CodexCard" : "AntigravityCard").Child = detail;
            }
        }

        private void Connect(string key, string mode)
        {
            string app = AppName(key);
            string location = key == "codex" ? "Codex 用户目录的 hooks.json" : @"%USERPROFILE%\.gemini\config\hooks.json";
            string body = (mode == "live" ? "启用任务联动" : "仅记录任务事件，不打开网站") + "。安装会结束本轮休息，备份并合并到 " + location
                + "。保留当前联动开关设置。" + (key == "codex" ? "\n接入后需要你在 /hooks 里审核本工具的命令。" : "\n全局配置也由 CLI 读取，插件只联动前台桌面窗口。");
            ShowDialog((mode == "live" ? "接入 " : "诊断 ") + app, body, "确认接入", delegate {
                Dismiss();
                Execute("connect", new { provider = key, mode = mode }, key == "codex" ?
                    "已登记。请在 /hooks 里审核 5 个 Codex Moyu 事件。" : "已登记。请在 Antigravity 新建对话测试，必要时重启应用。");
            });
        }

        private void RenderApps()
        {
            foreach (string key in summaries.Keys)
            {
                AppStatus app = state.apps[key];
                string text = app.disabled ? "应用中已停用" : !app.recorded ? "未接入" : app.issue == "unreadable" ? "配置无法读取" : !app.complete ? "需要修复" :
                    app.mode == "probe" ? "仅诊断" : "已接入";
                string suffix = app.recorded ? "  ·  " + app.registered + "/" + app.total + " 事件" : "";
                summaries[key].Text = text;
                summaries[key].ToolTip = text + suffix;
                summaries[key].Foreground = Ink(app.complete && app.mode == "live" ? "#994B2D" : app.recorded ? "#944328" : "#71695E");
                registrations[key].Text = text + suffix;
                registrations[key].Foreground = summaries[key].Foreground;
                connects[key].Content = !app.recorded ? "接入应用" : !app.complete ? "修复接入" : app.mode == "probe" ? "启用联动" : "重新接入";
                connects[key].IsEnabled = !app.disabled && app.issue != "unreadable";
                probes[key].IsEnabled = connects[key].IsEnabled;
                disconnects[key].Visibility = app.recorded ? Visibility.Visible : Visibility.Collapsed;
                probes[key].Visibility = app.recorded && app.complete && app.mode == "probe" ? Visibility.Collapsed : Visibility.Visible;
            }
        }

        private string ActivityText(Activity entry)
        {
            switch (entry.kind)
            {
                case "probe": return "诊断事件  ·  " + entry.@event;
                case "controller_started": return "后台已启动";
                case "controller_stopped": return "后台已退出";
                case "controller_error": return "窗口操作未确认，请检查专用 Edge";
                case "hook_incomplete": return "接入不完整，已跳过本轮";
                case "hook_error": return "未能处理事件，请检查配置和接入状态";
                case "focus_not_granted": return "Windows 未允许自动回焦";
                case "break_skipped": return entry.reason == "short_turn" ? "任务很快完成，未打开窗口" : "应用已切出，本轮跳过";
                case "break_start": return "开始休息";
                case "break_end": return "结束休息  ·  " + TimeText(entry.durationSeconds)
                    + (entry.reason == "time_limit" ? "  ·  到达上限" : entry.reason == "manual" ? "  ·  手动收起" : "");
                case "hook":
                    switch (entry.@event)
                    {
                        case "UserPromptSubmit": return "收到新任务";
                        case "PermissionRequest": return "等待用户操作";
                        case "Interrupt": return "任务中断";
                        case "Stop": return "任务结束";
                        case "SessionEnd": return "会话结束";
                    }
                    break;
            }
            return "本机状态更新";
        }

        internal void RenderHistory(List<Activity> entries)
        {
            if (closed || entries == null) return;
            StackPanel list = Get<StackPanel>("Events");
            list.Children.Clear();
            Visible("HistoryEmpty", entries.Count == 0);
            foreach (Activity entry in entries)
            {
                DateTimeOffset time;
                string label = DateTimeOffset.TryParse(entry.at, CultureInfo.InvariantCulture, DateTimeStyles.None, out time)
                    ? time.ToLocalTime().ToString(time.LocalDateTime.Date == DateTime.Today ? "HH:mm:ss" : "MM-dd HH:mm") : "—";
                DockPanel row = new DockPanel { Height = 51 };
                row.Children.Add(new TextBlock { Text = label, Style = Style("Muted"), Width = 104 });
                row.Children.Add(new Ellipse { Width = 8, Height = 8, Margin = new Thickness(0, 0, 16, 0),
                    Fill = Ink((entry.kind ?? "").EndsWith("error") ? "#A13C30" : entry.kind == "break_start" ? "#C16643" : "#C8C1B4") });
                row.Children.Add(new TextBlock { Text = String.IsNullOrEmpty(entry.provider) ? "本机" : AppName(entry.provider), Style = Style("Muted"), Width = 118 });
                row.Children.Add(new TextBlock { Text = ActivityText(entry), FontSize = 14 });
                list.Children.Add(new Border { Child = row, BorderBrush = Ink("#EAE6DF"), BorderThickness = new Thickness(0, 0, 0, 1) });
            }
        }
    }
}
