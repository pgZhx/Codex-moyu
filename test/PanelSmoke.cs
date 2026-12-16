using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace CodexMoyu
{
    internal static class PanelSmoke
    {
        private static Window window;
        private static ControlPanel panel;
        private static PanelBridge bridge;
        private static string directory;
        private static int exit = 1;
        private static T Get<T>(string name) where T : FrameworkElement { return (T)window.FindName(name); }
        private static string Text(string name) { return Get<TextBlock>(name).Text; }
        private static void Check(bool success, string label)
        {
            if (!success) throw new Exception("Failed: " + label + ", " + Text("Feedback"));
        }
        private static void Click(Button button)
        {
            Check(button.IsEnabled && button.IsVisible, "enabled " + button.Name);
            button.RaiseEvent(new RoutedEventArgs(ButtonBase.ClickEvent));
        }
        private static void Click(string name) { Click(Get<Button>(name)); }
        private static async Task Wait(Func<bool> check, string label)
        {
            for (int n = 0; n < 150; n++)
            {
                if (check()) return;
                await Task.Delay(40);
            }
            Check(false, label);
        }
        private static void Shot(string name, double scale = 1)
        {
            window.UpdateLayout();
            FrameworkElement content = (FrameworkElement)window.Content;
            int w = (int)Math.Round(content.ActualWidth * scale), h = (int)Math.Round(content.ActualHeight * scale);
            RenderTargetBitmap image = new RenderTargetBitmap(w, h, 96 * scale, 96 * scale, PixelFormats.Pbgra32);
            image.Render(content);
            PngBitmapEncoder encoder = new PngBitmapEncoder();
            encoder.Frames.Add(BitmapFrame.Create(image));
            using (Stream file = File.Create(Path.Combine(directory, name + ".png"))) encoder.Save(file);
        }

        private static void CaptureDark(string name)
        {
            PanelPalette.Apply(window, true);
            window.UpdateLayout();
            Check(((SolidColorBrush)window.Background).Color.ToString() == "#FF292724", "dark canvas");
            Shot(name + "-dark");
            PanelPalette.Apply(window, false);
            window.UpdateLayout();
            Check(((SolidColorBrush)window.Background).Color.ToString() == "#FFFAF9F5", "light canvas");
        }

        private static async Task Page(string name)
        {
            Get<RadioButton>("Nav" + name).IsChecked = true;
            await Task.Delay(715);
            Check(Get<Grid>(name).IsVisible, "navigate " + name);
        }

        private static IEnumerable<GlyphTypeface> DrawnFaces(Drawing drawing)
        {
            GlyphRunDrawing glyphs = drawing as GlyphRunDrawing;
            if (glyphs != null) yield return glyphs.GlyphRun.GlyphTypeface;
            DrawingGroup group = drawing as DrawingGroup;
            if (group == null) yield break;
            foreach (Drawing child in group.Children)
                foreach (GlyphTypeface face in DrawnFaces(child)) yield return face;
        }

        private static void CheckFonts()
        {
            window.UpdateLayout();
            string[] files = new[] { "Headline", "TodayTime", "Description", "Version" }
                .SelectMany(name => DrawnFaces(VisualTreeHelper.GetDrawing(Get<TextBlock>(name))))
                .Select(face => face.FontUri.LocalPath).Distinct().ToArray();
            Console.WriteLine("Drawn typefaces: " + String.Join(", ", files.Select(Path.GetFileName)));
            Check(files.Any(f => Path.GetFileName(f).StartsWith("MoyuSerif-", StringComparison.OrdinalIgnoreCase)), "bundled Chinese typeface");
            if (File.Exists(Path.Combine(directory, "app", "fonts", "AnthropicSerif.ttf")))
                Check(files.Any(f => Path.GetFileName(f).Equals("AnthropicSerif.ttf", StringComparison.OrdinalIgnoreCase)), "bundled Anthropic Serif");
        }

        private static double Offset(string name, bool horizontal)
        {
            TransformGroup pose = (TransformGroup)Get<Grid>(name).RenderTransform;
            TranslateTransform move = (TranslateTransform)pose.Children[1];
            return horizontal ? move.X : move.Y;
        }

        private static async Task ExerciseGlass()
        {
            var toggle = Get<Button>("Toggle");
            var lens = (Grid)toggle.Template.FindName("Lens", toggle);
            var position = new Point(67, 15);
            var world = toggle.TranslatePoint(position, Get<Grid>("Studio"));
            if (panel.Animate)
            {
                panel.Track(toggle, world, position);
                panel.LightAt(toggle, world);
                panel.Press(toggle);
                await Task.Delay(180);
                Check(((ScaleTransform)lens.RenderTransform).ScaleY < .95, "press response");
                Check(((TranslateTransform)Get<Canvas>("Drift").RenderTransform).X > 1, "independent parallax");
                Check(System.Windows.Documents.AdornerLayer.GetAdornerLayer(lens).GetAdorners(lens) != null, "refractive edge");
                Shot("press");
                panel.Press(null);
                await Task.Delay(340);
                Check(Math.Abs(((ScaleTransform)lens.RenderTransform).ScaleY - 1) < .001, "release settles");
                await Wait(() => !panel.Following, "no idle illumination loop");
            }
            PanelPalette.Apply(window, false, true);
            panel.Track(toggle, new Point(40, 40), position);
            Check(!panel.Following && window.Resources["Frost"] == window.Resources["Paper"], "solid appearance");
            Shot("solid");
            PanelPalette.Apply(window, false);
            panel.Track(null, new Point(464, 325), new Point());
            var nav = Get<StackPanel>("Navigation");
            panel.DragLens(nav, new Point(62, 159));
            Check(Math.Abs(Offset("NavLens", false) - 133) < 1, "draggable navigation");
            panel.EndScrub(null);
            await Task.Delay(430);
            Check(Offset("NavLens", false) == 0 && Get<Grid>("Home").IsVisible, "cancel navigation");
            panel.DragLens(nav, new Point(70, 134));
            panel.EndScrub(new Point(70, 134));
            await Wait(() => Get<Grid>("Options").IsEnabled && Get<Grid>("Options").IsVisible, "drag to preferences");
            await Task.Delay(425);
            Check(Offset("NavLens", false) == 104, "navigation alignment");
            var theme = Get<StackPanel>("Appearance");
            panel.DragLens(theme, new Point(75, 16));
            panel.EndScrub(new Point(75, 16));
            Check((bool)window.Resources["DarkTheme"] && (await bridge.Call("appearance")).appearance == "dark", "drag to dark");
            Get<RadioButton>("Light").IsChecked = true;
            Check(!(bool)window.Resources["DarkTheme"] && (await bridge.Call("appearance")).appearance == "light", "stay light");
            Get<RadioButton>("SystemTheme").IsChecked = true;
            Check((await bridge.Call("appearance")).appearance == "system", "restore automatic theme");
            Check(!Get<TextBlock>("DirtyMark").IsVisible && !Get<Button>("Save").IsEnabled, "theme is a device preference");
            PanelPalette.Apply(window, false);
            System.Windows.Input.Keyboard.ClearFocus();
            await Task.Delay(390);
            Check(Offset("AppearanceLens", true) == 100, "theme selection alignment");
            var toggleResume = Get<CheckBox>("Resume");
            var atRight = new Point(38, 14);
            var atLeft = new Point(15, 14);
            int commits = 0;
            toggleResume.Click += delegate { ++commits; };
            panel.HoldSwitch(toggleResume, atRight);
            panel.DragSwitch(new Point(27, 14));
            await Task.Delay(280);
            var cap = (Border)toggleResume.Template.FindName("Cap", toggleResume);
            var thumb = (Grid)toggleResume.Template.FindName("Thumb", toggleResume);
            var drag = (TransformGroup)thumb.RenderTransform;
            Check(((TranslateTransform)drag.Children[1]).X == -11, "thumb follows without writing");
            Check(commits == 0 && toggleResume.IsChecked == true, "no switch commit during drag");
            Check(!panel.Animate || cap.Opacity < .15, "held switch reveals track");
            Shot("switch-lift");
            panel.EndSwitch(null);
            await Task.Delay(340);
            Check(commits == 0 && toggleResume.IsChecked == true && cap.Opacity == 1, "switch cancellation returns to rest");
            panel.HoldSwitch(toggleResume, atRight);
            panel.EndSwitch(new Point(-15, 14));
            Check(commits == 0, "out of bounds never commits");
            panel.HoldSwitch(toggleResume, atRight);
            panel.EndSwitch(atLeft);
            Check(commits == 1 && toggleResume.IsChecked == false, "one click per switch drag");
            panel.HoldSwitch(toggleResume, atLeft);
            panel.EndSwitch(atLeft);
            Check(commits == 2 && toggleResume.IsChecked == true, "switch tap during spring");
            await Task.Delay(360);
            StackPanel mode = (StackPanel)Get<RadioButton>("ModeAll").Parent;
            panel.DragLens(mode, new Point(178, 16));
            Check(Math.Abs(Offset("ModeLens", true) - 133) < 1, "segment follows pointer");
            Shot("stretch");
            panel.EndScrub(new Point(205, -40));
            await Task.Delay(380);
            Check(!Get<Button>("Save").IsEnabled && Offset("ModeLens", true) == 0, "cancel does not change settings");
            panel.DragLens(mode, new Point(224, 16));
            panel.EndScrub(new Point(224, 16));
            Check(Get<RadioButton>("ModeRandom").IsChecked == true, "released on third segment");
            Get<RadioButton>("ModeRotate").IsChecked = true;
            await Task.Delay(40);
            Get<RadioButton>("ModeAll").IsChecked = true;
            await Task.Delay(380);
            Check(Math.Abs(Offset("ModeLens", true)) < .1, "reverse during spring");
            Check(!Get<TextBlock>("DirtyMark").IsVisible && !Get<Button>("Save").IsEnabled, "restore settings clears dirty flag");
            panel.Navigate("Sites");
            panel.Navigate("Apps");
            panel.Navigate("Home");
            await Task.Delay(704);
            Check(Offset("NavLens", false) == 0 && Get<RadioButton>("NavHome").IsChecked == true, "rapid page changes");
        }

        private static async Task Run()
        {
            await Wait(() => Get<Button>("Toggle").IsEnabled, "initial status");
            if (Environment.GetEnvironmentVariable("CODEX_MOYU_APPEARANCE") == "light")
            {
                Check(Get<RadioButton>("Light").IsChecked == true && Offset("AppearanceLens", true) == 0,
                    "saved appearance on first paint");
                Get<RadioButton>("SystemTheme").IsChecked = true;
                await Task.Delay(380);
            }
            Check(Text("Headline") == "联动已关闭", "initial switch");
            PanelPalette.Apply(window, false);
            Shot("off");
            Reply version = await bridge.Call("status");
            Check(!version.running && !Get<Button>("UpdateController").IsVisible, "no update on first launch");
            version.running = true;
            version.controllerUpdate = "busy";
            panel.Render(version);
            Check(!Get<Button>("UpdateController").IsVisible && Text("LocalHint") == "本轮结束后可切换", "busy version guard");
            version.controllerUpdate = "ready";
            panel.Render(version);
            Click("UpdateController");
            Check(Text("DialogTitle").Contains("当前版本"), "switch version dialog");
            Click("Cancel");
            version.controllerVersion = version.appVersion;
            version.controllerUpdate = null;
            panel.Render(version);
            Check(Text("Version").Contains("版本一致"), "visible matching version");
            panel.Render(await bridge.Call("status"));
            Click("Toggle");
            await Wait(() => Text("Headline") == "联动已开启", "enable");
            Reply snapshot = await bridge.Call("status");
            Check(snapshot.enabled, "read persisted toggle");
            Check(snapshot.apps["codex"].complete && snapshot.apps["antigravity"].complete, "provider registrations");
            await Page("Apps");
            await Page("Home");
            snapshot.today = new Today { count = 3, seconds = 495 };
            panel.Render(snapshot);
            Shot("overview");
            CaptureDark("overview");
            CheckFonts();
            Shot("overview-150", 1.5);
            await ExerciseGlass();
            panel.Render(snapshot);
            await panel.Motion.Load();
            panel.Motion.Frame(17);
            var paint = (ImageBrush)Get<System.Windows.Shapes.Rectangle>("Fish").Fill;
            Check(paint.ImageSource is WriteableBitmap && ((BitmapSource)paint.ImageSource).PixelWidth == 384,
                "only one frame reaches the compositor");
            Shot("swim17");
            panel.Motion.Frame(53);
            Shot("swim53");
            Check(!File.ReadAllBytes(Path.Combine(directory, "swim17.png"))
                .SequenceEqual(File.ReadAllBytes(Path.Combine(directory, "swim53.png"))), "different animation frames");
            panel.Motion.Update(false, false);
            Check(!(paint.ImageSource is WriteableBitmap), "restores the still after motion is turned off");
            await panel.Motion.Load();
            panel.Motion.Frame(53);
            Check(paint.ImageSource is WriteableBitmap, "motion restores after release");
            if (Environment.GetEnvironmentVariable("MOYU_CAPTURE_LOOP") == "1")
                for (int frame = 0; frame < 72; frame++)
                {
                    panel.Motion.Frame(frame);
                    Shot("loop-" + frame.ToString("000"));
                }
            panel.Motion.Frame(0);
            snapshot.stage = "delay"; snapshot.phase = "working"; snapshot.provider = "codex";
            snapshot.openAt = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds + 2600;
            panel.Render(snapshot);
            Shot("delay");
            snapshot.delaySince = snapshot.openAt - 5000;
            snapshot.openDelaySeconds = 0;
            panel.Render(snapshot);
            Check(Get<Border>("ProgressTrack").IsVisible, "delay progress");
            double progress = ((ScaleTransform)Get<Border>("ProgressFill").RenderTransform).ScaleX;
            Check(progress > .35 && progress < .7, "progress follows remaining delay");
            snapshot.stage = "playing"; snapshot.phase = "working"; snapshot.provider = "antigravity";
            snapshot.playingSince = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds - 66000;
            snapshot.notice = "Antigravity 正在工作，任务结束后会收起专用窗口。";
            snapshot.maxBreakMinutes = 5;
            snapshot.limitAt = snapshot.playingSince + 300000;
            panel.Render(snapshot);
            Shot("playing");
            snapshot.maxBreakMinutes = 0;
            panel.Render(snapshot);
            Check(Get<Border>("ProgressTrack").IsVisible, "limit unaffected by next-round edits");
            snapshot.stage = snapshot.phase = "waiting";
            panel.Render(snapshot);
            Check(!Get<Border>("ProgressTrack").IsVisible, "no countdown while waiting");
            Check(Get<Button>("Pause").Content.ToString() == "结束等待", "release waiting turn");
            Check(Get<Button>("Pause").IsVisible, "active pause");
            panel.Render(await bridge.Call("status"));
            Click("Secondary");
            await Wait(() => Text("Headline").Contains("专注中"), "snooze");
            Shot("snooze");
            Click("Secondary");
            await Wait(() => Text("Headline") == "联动已开启", "resume");
            await Page("Sites");
            await Wait(() => Get<StackPanel>("SiteList").Children.Count == 3, "load sites");
            Shot("sites");
            CaptureDark("sites");
            StackPanel rows = Get<StackPanel>("SiteList");
            Border second = (Border)rows.Children[1];
            DockPanel row = (DockPanel)second.Child;
            StackPanel actions = (StackPanel)row.Children[1];
            Click((Button)actions.Children[3]);
            Check(rows.Children.Count == 2 && Get<Button>("UndoRemove").IsVisible, "remove and offer undo");
            Click("UndoRemove");
            Check(!Get<Button>("Save").IsEnabled, "remove and undo returns to saved state");
            Check(rows.Children.Count == 3 && !Get<Button>("UndoRemove").IsVisible, "restore site");
            Click("AddSite");
            Get<TextBox>("SiteUrl").Text = "www.douyin.com";
            Click("Confirm");
            Check(Text("DialogError").Contains("已经"), "inline duplicate validation");
            await Task.Delay(355);
            Shot("duplicate");
            CaptureDark("duplicate");
            Get<TextBox>("SiteUrl").Text = "example.com/demo?item=1&color=red";
            Get<TextBox>("SiteName").Text = "我的示例网站";
            Click("Confirm");
            Check(Get<StackPanel>("SiteList").Children.Count == 4, "add site");
            await Page("Options");
            Shot("unsaved");
            Check(Get<CheckBox>("Motion").IsChecked == true, "motion default");
            Get<CheckBox>("Motion").IsChecked = false;
            Get<CheckBox>("Motion").RaiseEvent(new RoutedEventArgs(ButtonBase.ClickEvent));
            Check(!panel.Animate, "motion preview disables animation immediately");
            Click("DelayUp");
            Get<RadioButton>("ModeRotate").IsChecked = true;
            Get<TextBox>("LimitMinutes").Text = "10";
            Click("Save");
            await Wait(() => Get<TextBlock>("DirtyMark").Visibility == Visibility.Collapsed, "save");
            Settings result = (await bridge.Call("settings")).settings;
            Check(result.sites.Count == 4 && result.sites[3].name == "我的示例网站" &&
                result.sites[1].name == "哔哩哔哩" && result.sites[1].enabled && result.openDelaySeconds == 6 && result.siteMode == "rotate" && result.maxBreakMinutes == 10, "saved preferences");
            Check(!result.motionEnabled && result.resumePlayback, "motion separate from media");
            Get<CheckBox>("Motion").IsChecked = true;
            Get<CheckBox>("Motion").RaiseEvent(new RoutedEventArgs(ButtonBase.ClickEvent));
            Click("Save");
            await Wait(() => Get<TextBlock>("DirtyMark").Visibility == Visibility.Collapsed, "motion saved");
            Check((await bridge.Call("settings")).settings.motionEnabled, "motion restored");
            Click("LimitDown"); Click("Revert"); Click("Confirm");
            await Wait(() => Get<TextBox>("LimitMinutes").Text == "10", "revert");
            await Task.Delay(355);
            Shot("options");
            CaptureDark("options");
            await Page("Apps");
            Shot("apps");
            CaptureDark("apps");
            await Page("History");
            panel.RenderHistory(new List<Activity> {
                new Activity { at = DateTimeOffset.Now.ToString("o"), kind = "break_end", provider = "antigravity", durationSeconds = 88 },
                new Activity { at = DateTimeOffset.Now.ToString("o"), kind = "hook", provider = "antigravity", @event = "Stop" },
                new Activity { at = DateTimeOffset.Now.AddMinutes(-2).ToString("o"), kind = "break_start", provider = "antigravity" },
            });
            Shot("history");
            CaptureDark("history");
            await Page("Home");
            window.Width = 720; window.Height = 505;
            await Task.Delay(120);
            Shot("compact");
            Click("Toggle");
            await Wait(() => Text("Headline") == "联动已关闭", "disable");
            Console.WriteLine("PASS: WPF rendering, glass edges, parallax, drag and cancel, light/dark/solid, sprite release and restore, progress, motion setting, navigation, switch, snooze, duplicate rejection, edit, save and revert.");
            exit = 0;
        }

        [STAThread]
        public static int Main(string[] args)
        {
            Console.OutputEncoding = new UTF8Encoding(false);
            try
            {
                directory = args[2];
                Application app = new Application();
                window = PanelProgram.Load(args[1]);
                window.ShowActivated = false;
                window.ShowInTaskbar = false;
                window.WindowStartupLocation = WindowStartupLocation.Manual;
                window.Left = -30000;
                window.Top = -30000;
                using (bridge = new PanelBridge(args[0], args[1]))
                using (panel = new ControlPanel(window, bridge))
                {
                    window.ContentRendered += async delegate {
                        try { await Run(); }
                        catch (Exception error) { Console.WriteLine(error); }
                        finally { app.Shutdown(); }
                    };
                    app.DispatcherUnhandledException += delegate(object sender, System.Windows.Threading.DispatcherUnhandledExceptionEventArgs e) {
                        Console.WriteLine(e.Exception); e.Handled = true; exit = 1; app.Shutdown();
                    };
                    app.Run(window);
                }
            }
            catch (Exception error) { Console.WriteLine(error); }
            return exit;
        }
    }
}
