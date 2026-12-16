using System;
using System.Diagnostics;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Effects;

namespace CodexMoyu
{
    internal sealed partial class ControlPanel
    {
        // The content and hit targets never move in response to hovering.
        // Only small highlights, the backdrop and the selected lens travel.
        private readonly Stopwatch lightClock = new Stopwatch();
        private Point aim, light;
        private ButtonBase hovering, pressed;
        private RadialGradientBrush highlight;
        private TranslateTransform drift, bloom, tide, drops;
        private bool following;

        internal bool Animate
        {
            get { return !closed && SystemParameters.ClientAreaAnimation && !SystemParameters.HighContrast
                && (dirty && draft != null ? Get<CheckBox>("Motion").IsChecked == true : state == null || state.motionEnabled); }
        }
        private bool ClearGlass { get { return Object.Equals(view.Resources["Solid"], false); } }

        private void InitGlass()
        {
            drift = (TranslateTransform)Get<Canvas>("Drift").RenderTransform;
            bloom = (TranslateTransform)Get<FrameworkElement>("Bloom").RenderTransform;
            tide = (TranslateTransform)Get<Grid>("TideLayer").RenderTransform;
            drops = new TranslateTransform();
            Get<Canvas>("Drops").RenderTransform = drops;
            view.AddHandler(Mouse.PreviewMouseMoveEvent, new MouseEventHandler(FollowPointer), true);
            view.AddHandler(Mouse.PreviewMouseDownEvent, new MouseButtonEventHandler(delegate(object sender, MouseButtonEventArgs e) {
                if (e.ChangedButton == MouseButton.Left) Press(Host(e.OriginalSource));
            }), true);
            view.AddHandler(Mouse.PreviewMouseUpEvent, new MouseButtonEventHandler(delegate(object sender, MouseButtonEventArgs e) {
                if (e.ChangedButton == MouseButton.Left) Press(null);
            }), true);
            view.AddHandler(Keyboard.PreviewKeyDownEvent, new KeyEventHandler(delegate(object sender, KeyEventArgs e) {
                if (e.Key == Key.Space && !e.IsRepeat) Press(Host(e.OriginalSource));
            }), true);
            view.AddHandler(Keyboard.PreviewKeyUpEvent, new KeyEventHandler(delegate(object sender, KeyEventArgs e) {
                if (e.Key == Key.Space) Press(null);
            }), true);
            view.AddHandler(ButtonBase.ClickEvent, new RoutedEventHandler(AnimateSwitch), true);
            view.MouseLeave += delegate { Track(null, new Point(464, 325), new Point()); };
            view.Deactivated += delegate { RestGlass(); };
        }

        private static ButtonBase Host(object target)
        {
            DependencyObject node = target as DependencyObject;
            while (node != null && !(node is ButtonBase))
                node = node is Visual ? VisualTreeHelper.GetParent(node) : LogicalTreeHelper.GetParent(node);
            return node as ButtonBase;
        }

        private static FrameworkElement Part(ButtonBase button, string name)
        {
            return button == null || button.Template == null ? null : button.Template.FindName(name, button) as FrameworkElement;
        }

        private void FollowPointer(object sender, MouseEventArgs e)
        {
            if (!Animate || !ClearGlass || !view.IsActive) return;
            ButtonBase host = Host(e.OriginalSource);
            Track(host, e.GetPosition(Get<Grid>("Studio")), host == null ? new Point() : e.GetPosition(host));
        }

        internal void Track(ButtonBase host, Point point, Point local)
        {
            if (!Animate || !ClearGlass) return;
            if (!dialog)
            {
                aim.X = Math.Max(-1, Math.Min(1, point.X / 464 - 1));
                aim.Y = Math.Max(-1, Math.Min(1, point.Y / 325 - 1));
                if (!following && (aim - light).Length > .0005)
                {
                    following = true;
                    lightClock.Restart();
                    CompositionTarget.Rendering += Chase;
                }
            }
            if (host != hovering)
            {
                hovering = host;
                highlight = null;
                Border spot = Part(host, "Spot") as Border;
                if (spot != null && host.IsEnabled)
                {
                    // Clip the bright part to the top third of the button. The
                    // moving reflection cannot wash out its label or icon.
                    double radius = Math.Min(105, Math.Max(24, host.ActualWidth * .54));
                    byte alpha = Object.Equals(host.Tag, "Primary") ? (byte)52 :
                        Object.Equals(view.Resources["DarkTheme"], true) ? (byte)36 : (byte)175;
                    highlight = new RadialGradientBrush(Color.FromArgb(alpha, 255, 252, 243),
                        Color.FromArgb(0, 255, 245, 227)) {
                        MappingMode = BrushMappingMode.Absolute, RadiusX = radius, RadiusY = Math.Max(16, host.ActualHeight * .64)
                    };
                    spot.Background = highlight;
                }
            }
            if (highlight != null)
                highlight.GradientOrigin = highlight.Center = new Point(local.X, local.Y * .22);
        }

        private void Chase(object sender, EventArgs args)
        {
            double dt = Math.Max(.001, Math.Min(.055, lightClock.Elapsed.TotalSeconds));
            lightClock.Restart();
            light += (aim - light) * (1 - Math.Exp(-dt * 16));
            if ((aim - light).Length < .0005)
            {
                light = aim;
                StopFollowing();
            }
            Refract(light.X, light.Y);
        }

        private void Refract(double x, double y)
        {
            drift.X = -12 * x;
            drift.Y = -9 * y;
            bloom.X = 408 * x;
            bloom.Y = 283 * y;
            tide.X = -5 * x;
            tide.Y = -4 * y;
            drops.X = 6 * x;
            drops.Y = 4 * y;
        }

        private void StopFollowing()
        {
            if (following) CompositionTarget.Rendering -= Chase;
            lightClock.Reset();
            following = false;
        }

        internal bool Following { get { return following; } }

        private void RestGlass()
        {
            StopFollowing();
            aim = light = new Point();
            Refract(0, 0);
            if (highlight != null) highlight.Opacity = 0;
            highlight = null;
            hovering = null;
            Press(null);
        }

        // Retarget running springs from their current presentation value. A
        // rapid direction change never jumps back to the previous destination.
        private static void Spring(IAnimatable target, DependencyProperty key, double from,
            double peak, double to, int ms)
        {
            var a = new DoubleAnimationUsingKeyFrames { FillBehavior = FillBehavior.Stop };
            a.KeyFrames.Add(new LinearDoubleKeyFrame(from, KeyTime.FromTimeSpan(TimeSpan.Zero)));
            a.KeyFrames.Add(new SplineDoubleKeyFrame(peak, KeyTime.FromTimeSpan(TimeSpan.FromMilliseconds(ms * .62)),
                new KeySpline(.2, .72, .28, 1)));
            a.KeyFrames.Add(new SplineDoubleKeyFrame(to, KeyTime.FromTimeSpan(TimeSpan.FromMilliseconds(ms)),
                new KeySpline(.28, 0, .28, 1)));
            target.BeginAnimation(key, a);
        }

        private static void Ease(IAnimatable target, DependencyProperty key, double from, double to, int ms)
        {
            target.BeginAnimation(key, new DoubleAnimation(from, to, TimeSpan.FromMilliseconds(ms)) {
                EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut }, FillBehavior = FillBehavior.Stop
            });
        }

        internal void Press(ButtonBase button)
        {
            if (button == pressed) return;
            FrameworkElement old = Part(pressed, "Lens");
            if (old != null)
            {
                ScaleTransform scale = old.RenderTransform as ScaleTransform;
                if (scale != null)
                {
                    double x = scale.ScaleX, y = scale.ScaleY;
                    scale.ScaleX = scale.ScaleY = 1;
                    if (Animate)
                    {
                        Spring(scale, ScaleTransform.ScaleXProperty, x, 1 + (1 - x) * .45, 1, 285);
                        Spring(scale, ScaleTransform.ScaleYProperty, y, 1 + (1 - y) * .42, 1, 305);
                    }
                    else old.RenderTransform = Transform.Identity;
                }
            }
            pressed = null;
            if (button == null || !button.IsEnabled || !Animate) return;
            FrameworkElement body = Part(button, "Lens");
            if (body == null) return;
            pressed = button;
            bool primary = Object.Equals(button.Tag, "Primary");
            double amount = Math.Min(.085, (primary ? 5.2 : 3.6) / Math.Max(32, button.ActualWidth));
            ScaleTransform before = body.RenderTransform as ScaleTransform;
            ScaleTransform squeeze = new ScaleTransform(1 - amount, primary ? .90 : button is CheckBox ? 1.09 : .936);
            body.RenderTransform = squeeze;
            Ease(squeeze, ScaleTransform.ScaleXProperty, before == null ? 1 : before.ScaleX, squeeze.ScaleX, 95);
            Ease(squeeze, ScaleTransform.ScaleYProperty, before == null ? 1 : before.ScaleY, squeeze.ScaleY, 100);
        }

        private static void Slide(FrameworkElement lens, bool horizontal, double end, bool animate, bool thumb)
        {
            TransformGroup old = lens.RenderTransform as TransformGroup;
            TranslateTransform last = old == null ? null : old.Children[1] as TranslateTransform;
            double start = last == null ? 0 : horizontal ? last.X : last.Y;
            if (thumb) start += end; // toggle template has already moved to the new edge
            double target = thumb ? 0 : end;
            if (start == target && last != null && !thumb && !last.HasAnimatedProperties) return;
            ScaleTransform scale = new ScaleTransform();
            TranslateTransform move = new TranslateTransform(horizontal ? target : 0, horizontal ? 0 : target);
            TransformGroup group = new TransformGroup();
            group.Children.Add(scale);
            group.Children.Add(move);
            lens.RenderTransform = group;
            if (!animate || start == target) return;
            double over = Math.Min(thumb ? 1.1 : 3.5, Math.Abs(target - start) * .047) * Math.Sign(target - start);
            int ms = thumb ? 278 : horizontal ? 321 : 368;
            Spring(move, horizontal ? TranslateTransform.XProperty : TranslateTransform.YProperty, start, target + over, target, ms);
            double stretch = thumb ? .31 : horizontal ? .13 : Math.Min(.32, .12 + Math.Abs(target - start) * .001);
            Spring(scale, horizontal ? ScaleTransform.ScaleXProperty : ScaleTransform.ScaleYProperty, 1, 1 + stretch, 1, ms - 22);
            Spring(scale, horizontal ? ScaleTransform.ScaleYProperty : ScaleTransform.ScaleXProperty, 1, .93, 1, ms - 22);
        }

        private void ChangePage(string before, string next, RadioButton tab)
        {
            int index = Array.IndexOf(Pages, next);
            double row = tab.Height + tab.Margin.Top + tab.Margin.Bottom;
            Slide(Get<Grid>("NavLens"), false, row * index, Animate, false);
            if (!Animate) return;
            int direction = Math.Sign(index - Array.IndexOf(Pages, before));
            Grid incoming = Get<Grid>(next);
            TranslateTransform shift = new TranslateTransform();
            incoming.RenderTransform = shift;
            Ease(shift, TranslateTransform.YProperty, direction * 11, 0, 242);
            Ease(incoming, UIElement.OpacityProperty, .38, 1, 204);
            Ease(Get<TextBlock>("PageTitle"), UIElement.OpacityProperty, .58, 1, 182);
        }

        private void MoveSegment(RadioButton tab)
        {
            int index = ((StackPanel)tab.Parent).Children.IndexOf(tab);
            Slide(Get<Grid>(tab.GroupName == "Mode" ? "ModeLens" : "FocusLens"),
                true, index * tab.Width, !loading && Animate, false);
        }

        private void AnimateSwitch(object sender, RoutedEventArgs args)
        {
            CheckBox toggle = args.OriginalSource as CheckBox;
            if (toggle == null) return;
            FrameworkElement thumb = Part(toggle, "Thumb");
            if (thumb != null) Slide(thumb, true, toggle.IsChecked == true ? -20 : 20, Animate, true);
            if (!Animate) RestGlass();
        }

        private void ShowSheet()
        {
            Grid overlay = Get<Grid>("Overlay");
            overlay.BeginAnimation(UIElement.OpacityProperty, null);
            overlay.IsHitTestVisible = true;
            Visible("Overlay", true);
            if (ClearGlass) Get<Grid>("MainLayout").Effect = new BlurEffect { Radius = 11, RenderingBias = RenderingBias.Performance };
            Border sheet = Get<Border>("Sheet");
            ScaleTransform size = new ScaleTransform();
            sheet.RenderTransform = size;
            if (!Animate) return;
            Ease(overlay, UIElement.OpacityProperty, .08, 1, 165);
            Spring(size, ScaleTransform.ScaleXProperty, .91, 1.008, 1, 300);
            Spring(size, ScaleTransform.ScaleYProperty, .88, 1.014, 1, 320);
        }

        private void HideSheet()
        {
            Grid overlay = Get<Grid>("Overlay");
            overlay.IsHitTestVisible = false;
            Get<Grid>("MainLayout").Effect = null;
            if (!Animate) { Visible("Overlay", false); return; }
            ScaleTransform scale = (ScaleTransform)Get<Border>("Sheet").RenderTransform;
            scale.ScaleX = scale.ScaleY = .96;
            Ease(scale, ScaleTransform.ScaleXProperty, 1, .96, 135);
            Ease(scale, ScaleTransform.ScaleYProperty, 1, .96, 135);
            var fade = new DoubleAnimation(overlay.Opacity, 0, TimeSpan.FromMilliseconds(137));
            fade.Completed += delegate { if (!dialog) Visible("Overlay", false); };
            overlay.BeginAnimation(UIElement.OpacityProperty, fade);
        }
    }
}
