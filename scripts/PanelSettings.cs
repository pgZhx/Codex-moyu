using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Shapes;

namespace CodexMoyu
{
    internal sealed partial class ControlPanel
    {
        private Settings draft;
        private string revision, savedValues;
        private bool loading;
        private readonly Stack<KeyValuePair<int, Site>> removed = new Stack<KeyValuePair<int, Site>>();
        private readonly Dictionary<string, Button> presets = new Dictionary<string, Button>();

        private void InitSettings()
        {
            AddPreset("抖音", "https://www.douyin.com/");
            AddPreset("哔哩哔哩", "https://www.bilibili.com/");
            AddPreset("小红书", "https://www.xiaohongshu.com/");
            AddPreset("YouTube", "https://www.youtube.com/");
            Get<ScrollViewer>("SiteScroll").ScrollChanged += delegate(object sender, ScrollChangedEventArgs e) {
                // The background stays behind the list. Reproject only the
                // rows crossing the viewport after their layout offset changes.
                if (!ClearGlass || e.VerticalChange == 0) return;
                var viewport = (ScrollViewer)sender;
                foreach (FrameworkElement row in Get<StackPanel>("SiteList").Children)
                {
                    double y = row.TranslatePoint(new Point(), viewport).Y;
                    if (y >= e.ViewportHeight) break;
                    if (y + row.ActualHeight > 0) row.InvalidateVisual();
                }
            };
            Button("UndoRemove").Click += delegate { UndoRemove(); };
            Button("AddSite").Click += delegate { EditSite(-1); };
            Button("Save").Click += delegate { Save(); };
            Button("Revert").Click += delegate {
                if (!dirty) LoadSettings();
                else ShowDialog("重新载入设置？", "未保存的网站和联动偏好会被本机已保存的设置替换。", "重新载入",
                    delegate { Dismiss(); LoadSettings(); });
            };
            WireNumber("DelaySeconds", "Delay", 300);
            WireNumber("LimitMinutes", "Limit", 180);
            foreach (string name in new[] { "ModeAll", "ModeRotate", "ModeRandom", "FocusSmart", "FocusAlways", "FocusNever" })
                Get<RadioButton>(name).Checked += delegate(object sender, RoutedEventArgs e) {
                    MoveSegment((RadioButton)sender);
                    Changed();
                    Hints();
                };
            Get<CheckBox>("Resume").Click += delegate { Changed(); };
            Get<CheckBox>("Motion").Click += delegate { Changed(); RenderMotion(); };
            SetButtons();
        }

        private void AddPreset(string name, string address)
        {
            Button button = new Button { Content = "＋ " + name, Margin = new Thickness(0, 0, 8, 0),
                Padding = new Thickness(10, 4, 10, 4), FontSize = 13, MinHeight = 32, Height = 32,
                ToolTip = address, FontWeight = FontWeights.Normal };
            button.Click += delegate { Add(new Site { name = name, url = address, enabled = true }); };
            Get<StackPanel>("Presets").Children.Add(button);
            presets.Add(address, button);
        }

        private void WireNumber(string name, string prefix, int max)
        {
            TextBox field = Get<TextBox>(name);
            field.TextChanged += delegate { Changed(); };
            field.GotKeyboardFocus += delegate { field.SelectAll(); };
            Button(prefix + "Up").Click += delegate { Increment(field, 1, max); };
            Button(prefix + "Down").Click += delegate { Increment(field, -1, max); };
            field.PreviewKeyDown += delegate(object sender, KeyEventArgs e) {
                if (e.Key != Key.Up && e.Key != Key.Down) return;
                Increment(field, e.Key == Key.Up ? 1 : -1, max);
                e.Handled = true;
            };
        }

        private static void Increment(TextBox field, int delta, int max)
        {
            int number;
            if (!Int32.TryParse(field.Text, out number)) number = 0;
            field.Text = Math.Min(max, Math.Max(0, number + delta)).ToString();
        }

        private void Hints()
        {
            Label("SiteModeHint", Get<RadioButton>("ModeRotate").IsChecked == true ? "按列表顺序，每轮只打开一个网站。" :
                Get<RadioButton>("ModeRandom").IsChecked == true ? "每轮随机选一个，尽量避免重复。" : "每个已启用的网站各开一个窗口。");
            Label("FocusHint", Get<RadioButton>("FocusAlways").IsChecked == true ? "每次都尝试返回发起任务的应用。" :
                Get<RadioButton>("FocusNever").IsChecked == true ? "暂停并收起，不主动切换前台应用。" : "只在专用 Edge 位于前台时返回。");
        }

        // A drag that returns to its starting point (or a remove followed by
        // undo) should not leave the Save button or close warning activated.
        private string EditorValues()
        {
            return new System.Web.Script.Serialization.JavaScriptSerializer().Serialize(new object[] {
                Get<TextBox>("DelaySeconds").Text, Get<TextBox>("LimitMinutes").Text,
                Get<CheckBox>("Resume").IsChecked, Get<CheckBox>("Motion").IsChecked,
                Get<RadioButton>("ModeRotate").IsChecked, Get<RadioButton>("ModeRandom").IsChecked,
                Get<RadioButton>("FocusAlways").IsChecked, Get<RadioButton>("FocusNever").IsChecked, draft.sites
            });
        }

        private void Changed()
        {
            if (loading || draft == null) return;
            MarkDirty(EditorValues() != savedValues);
        }

        private void MarkDirty(bool value)
        {
            dirty = value;
            Visible("DirtyMark", value);
            Label("EditHint", value ? "网站与偏好将一起保存，下一轮生效。" : "修改后请保存，下一轮生效。");
            SetButtons();
        }

        private async void LoadSettings()
        {
            if (loading || busy) return;
            loading = true;
            Get<Grid>("Sites").IsEnabled = Get<Grid>("Options").IsEnabled = false;
            try
            {
                Reply reply = await bridge.Call("settings");
                if (!closed) Populate(reply);
            }
            catch (Exception ex) { Feedback(ex.Message, true, 12000); }
            finally { loading = false; if (!closed) SetButtons(); }
        }

        internal void Populate(Reply reply)
        {
            if (reply.settings == null || reply.settings.sites == null || String.IsNullOrEmpty(reply.revision))
                throw new InvalidOperationException("没有读到完整设置，请重新载入。");
            loading = true;
            try
            {
                draft = reply.settings;
                removed.Clear();
                revision = reply.revision;
                Get<TextBox>("DelaySeconds").Text = draft.openDelaySeconds.ToString();
                Get<TextBox>("LimitMinutes").Text = draft.maxBreakMinutes.ToString();
                Get<CheckBox>("Resume").IsChecked = draft.resumePlayback;
                Get<CheckBox>("Motion").IsChecked = draft.motionEnabled;
                Get<RadioButton>(draft.siteMode == "rotate" ? "ModeRotate" : draft.siteMode == "random" ? "ModeRandom" : "ModeAll").IsChecked = true;
                Get<RadioButton>(draft.focusMode == "always" ? "FocusAlways" : draft.focusMode == "never" ? "FocusNever" : "FocusSmart").IsChecked = true;
                Hints();
                RenderSites();
                savedValues = EditorValues();
                MarkDirty(false);
            }
            finally { loading = false; }
        }

        private void Save()
        {
            if (!dirty || busy || dialog || draft == null || !valid || loading) return;
            int delay, limit;
            if (!Int32.TryParse(Get<TextBox>("DelaySeconds").Text, out delay) || delay < 0 || delay > 300)
            { Navigate("Options"); Feedback("打开延迟请输入 0 到 300 之间的整数。", true); Get<TextBox>("DelaySeconds").Focus(); return; }
            if (!Int32.TryParse(Get<TextBox>("LimitMinutes").Text, out limit) || limit < 0 || limit > 180)
            { Navigate("Options"); Feedback("休息上限请输入 0 到 180 之间的整数。", true); Get<TextBox>("LimitMinutes").Focus(); return; }
            if (!draft.sites.Any(s => s.enabled)) { Navigate("Sites"); Feedback("请至少启用一个网站。", true); return; }
            draft.openDelaySeconds = delay;
            draft.maxBreakMinutes = limit;
            draft.resumePlayback = Get<CheckBox>("Resume").IsChecked == true;
            draft.motionEnabled = Get<CheckBox>("Motion").IsChecked == true;
            draft.siteMode = Get<RadioButton>("ModeRotate").IsChecked == true ? "rotate" : Get<RadioButton>("ModeRandom").IsChecked == true ? "random" : "all";
            draft.focusMode = Get<RadioButton>("FocusAlways").IsChecked == true ? "always" : Get<RadioButton>("FocusNever").IsChecked == true ? "never" : "smart";
            Execute("save", new { settings = draft, revision = revision }, "已保存网站和联动偏好，下一轮任务生效。", delegate(Reply reply) {
                Populate(reply);
                Render(reply.status);
            });
        }

        private static string Canonical(string input)
        {
            string address = input.Trim();
            if (address.Length == 0 || address.Contains("\\") || address.Any(Char.IsControl)) return null;
            // Accept a bare hostname with a port or a path containing a colon.
            if (!address.Contains("://") && !System.Text.RegularExpressions.Regex.IsMatch(address, @"^[a-zA-Z][a-zA-Z0-9+.-]*:(?!\d+(?:[/?#]|$))"))
                address = "https://" + address;
            Uri uri;
            if (!Uri.TryCreate(address, UriKind.Absolute, out uri) || String.IsNullOrEmpty(uri.Host) ||
                (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps) || !String.IsNullOrEmpty(uri.UserInfo)) return null;
            return uri.AbsoluteUri;
        }

        private void EditSite(int index)
        {
            if (draft == null || busy || loading) return;
            bool adding = index < 0;
            if (adding && draft.sites.Count >= 8) { Feedback("已达到 8 个网站的上限。", true); return; }
            Site item = adding ? new Site { name = "", url = "", enabled = true } : draft.sites[index];
            TextBox name = Get<TextBox>("SiteName"), url = Get<TextBox>("SiteUrl");
            name.Text = item.name;
            url.Text = item.url;
            ShowDialog(adding ? "添加网站" : "编辑网站", "", adding ? "添加到列表" : "应用修改", delegate {
                string address = Canonical(url.Text);
                if (address == null || address.Length > 4096)
                { Label("DialogError", "请输入有效的 HTTP(S) 网址，不能含用户名或密码。"); url.Focus(); return; }
                if (draft.sites.Any(s => s != item && Canonical(s.url) == address))
                { Label("DialogError", "同一网址已经在列表里了。"); url.Focus(); return; }
                item.name = String.IsNullOrWhiteSpace(name.Text) ? new Uri(address).Host : name.Text.Trim();
                if (item.name.Length > 100) item.name = item.name.Substring(0, 100);
                item.url = address;
                Dismiss();
                if (adding) Add(item);
                else { RenderSites(); Changed(); }
            }, true);
            url.SelectAll();
        }

        private void Add(Site item)
        {
            if (draft == null || draft.sites.Count >= 8 || draft.sites.Any(s => s.url == item.url)) return;
            draft.sites.Add(item);
            RenderSites();
            Changed();
            Get<ScrollViewer>("SiteScroll").ScrollToEnd();
        }

        private void UndoRemove()
        {
            if (busy || loading || draft == null || removed.Count == 0 || draft.sites.Count >= 8) return;
            KeyValuePair<int, Site> last = removed.Pop();
            int index = Math.Min(last.Key, draft.sites.Count);
            draft.sites.Insert(index, last.Value);
            RenderSites();
            Changed();
            ((FrameworkElement)Get<StackPanel>("SiteList").Children[index]).BringIntoView();
            Feedback("已恢复网站和原来的启用状态。");
        }

        private void Move(int index, int delta)
        {
            Site item = draft.sites[index];
            draft.sites.RemoveAt(index);
            draft.sites.Insert(index + delta, item);
            RenderSites();
            Changed();
            FrameworkElement row = (FrameworkElement)Get<StackPanel>("SiteList").Children[index + delta];
            row.BringIntoView();
        }

        private Button IconButton(string title, string path, Action click)
        {
            Button button = new Button { Style = Style("Icon"), ToolTip = title,
                Content = new Path { Style = Style("Glyph"), Data = Geometry.Parse(path), Width = 15, Height = 15 } };
            AutomationProperties.SetName(button, title);
            button.Click += delegate { click(); };
            return button;
        }

        private void SiteCountChanged()
        {
            Label("ListInfo", "已启用 " + draft.sites.Count(item => item.enabled) + " 个网站   ·   共 " + draft.sites.Count + " / 8 个");
            Button("AddSite").IsEnabled = draft.sites.Count < 8;
            while (removed.Count > 0 && draft.sites.Any(item => item.url == removed.Peek().Value.url)) removed.Pop();
            Visible("UndoRemove", removed.Count > 0 && draft.sites.Count < 8);
            foreach (var pair in presets)
            {
                bool added = draft.sites.Any(item => item.url == pair.Key);
                pair.Value.IsEnabled = !added && draft.sites.Count < 8;
                string content = pair.Value.Content.ToString();
                pair.Value.Content = (added ? "✓ " : "＋ ") + content.Substring(2);
            }
        }

        private void RenderSites()
        {
            ClearEdges();
            StackPanel list = Get<StackPanel>("SiteList");
            list.Children.Clear();
            SiteCountChanged();
            for (int i = 0; i < draft.sites.Count; i++)
            {
                int index = i;
                Site item = draft.sites[index];
                Border card = new GlassBorder { Diffuse = true, Style = Style("Card"), Height = 74, Margin = new Thickness(0, 0, 3, 8), Padding = new Thickness(16, 0, 12, 0) };
                DockPanel row = new DockPanel();
                card.Child = row;
                string letter = StringInfo.GetNextTextElement(item.name).ToUpperInvariant();
                Border avatar = new Border {
                    Height = 40, Width = 40, CornerRadius = new CornerRadius(12),
                    Margin = new Thickness(0, 0, 14, 0), Child = new TextBlock { Text = letter, FontSize = 17,
                        FontWeight = FontWeights.SemiBold, HorizontalAlignment = HorizontalAlignment.Center }
                };
                avatar.SetResourceReference(Border.BackgroundProperty, "SiteTile" + (i % 4));
                ((TextBlock)avatar.Child).SetResourceReference(TextBlock.ForegroundProperty, "SiteInk" + (i % 4));
                DockPanel.SetDock(avatar, Dock.Left);
                row.Children.Add(avatar);
                StackPanel actions = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(14, 0, 0, 0) };
                DockPanel.SetDock(actions, Dock.Right);
                row.Children.Add(actions);
                Button up = IconButton("上移 " + item.name, "M4,13 L12,5 20,13 M12,5 V21", () => Move(index, -1));
                Button down = IconButton("下移 " + item.name, "M4,11 L12,19 20,11 M12,19 V3", () => Move(index, 1));
                up.IsEnabled = i > 0;
                down.IsEnabled = i < draft.sites.Count - 1;
                Button edit = IconButton("编辑 " + item.name, "M3,21 L8,20 21,7 17,3 4,16 Z M14,6 L18,10", () => EditSite(index));
                Button remove = IconButton("移除 " + item.name, "M3,6 H21 M8,6 V3 H16 V6 M6,9 L7,21 H17 L18,9 M10,10 V17 M14,10 V17", delegate {
                    removed.Push(new KeyValuePair<int, Site>(index, item));
                    draft.sites.RemoveAt(index); RenderSites(); Changed(); Feedback("已从列表移除。按 Ctrl+Z 可以撤销。");
                });
                remove.IsEnabled = draft.sites.Count > 1;
                remove.SetResourceReference(Control.ForegroundProperty, "Alert");
                actions.Children.Add(up);
                actions.Children.Add(down);
                actions.Children.Add(edit);
                actions.Children.Add(remove);
                CheckBox toggle = new CheckBox { Style = Style("Switch"), IsChecked = item.enabled, Margin = new Thickness(12, 0, 0, 0), ToolTip = "启用或停用此网站" };
                AutomationProperties.SetName(toggle, "启用 " + item.name);
                toggle.Click += delegate { item.enabled = toggle.IsChecked == true; SiteCountChanged(); Changed(); };
                actions.Children.Add(toggle);
                StackPanel text = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
                text.Children.Add(new TextBlock { Text = item.name, FontSize = 15, FontWeight = FontWeights.SemiBold });
                text.Children.Add(new TextBlock { Text = item.url, Style = Style("Muted"), Margin = new Thickness(0, 3, 0, 0) });
                Button open = new Button {
                    Content = text, ToolTip = item.url, HorizontalContentAlignment = HorizontalAlignment.Stretch,
                    Style = Style("Quiet"), Padding = new Thickness(6, 0, 6, 0), Margin = new Thickness(-6, 0, 0, 0),
                    FontWeight = FontWeights.Medium
                };
                open.SetResourceReference(Control.ForegroundProperty, "Ink");
                AutomationProperties.SetName(open, "编辑 " + item.name);
                open.Click += delegate { EditSite(index); };
                row.Children.Add(open);
                list.Children.Add(card);
            }
        }
    }
}
