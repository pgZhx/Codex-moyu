using System;
using System.Diagnostics;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Documents;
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
        private Point aim, light, lastLocal;
        private ButtonBase hovering, pressed;
        private RadialGradientBrush highlight;
        private TranslateTransform drift, bloom, tide, drops;
        private bool following;
        private DependencyObject pendingSource;
        private Point pendingPoint;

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
            view.AddHandler(Mouse.PreviewMouseDownEvent, new MouseButtonEventHandler(Touch), true);
            view.AddHandler(Mouse.PreviewMouseUpEvent, new MouseButtonEventHandler(Release), true);
            view.AddHandler(Mouse.LostMouseCaptureEvent, new MouseEventHandler(delegate(object sender, MouseEventArgs e) {
                if (grip != null && e.OriginalSource == grip && !grip.IsMouseCaptured) EndScrub(null);
                if (heldSwitch != null && e.OriginalSource == Part(heldSwitch, "Lens")) EndSwitch(null);
            }), true);
            view.AddHandler(Keyboard.PreviewKeyDownEvent, new KeyEventHandler(delegate(object sender, KeyEventArgs e) {
                if (e.Key == Key.Space && !e.IsRepeat) Press(Host(e.OriginalSource));
            }), true);
            view.AddHandler(Keyboard.PreviewKeyUpEvent, new KeyEventHandler(delegate(object sender, KeyEventArgs e) {
                if (e.Key == Key.Space) Press(null);
            }), true);
            view.AddHandler(ButtonBase.ClickEvent, new RoutedEventHandler(AnimateSwitch), true);
            view.MouseLeave += delegate { ClearEdges(); Track(null, new Point(464, 325), new Point()); };
            view.Deactivated += delegate { EndSwitch(null); RestGlass(); };
        }

        // A narrow rim samples only the painted studio, never application text.
        // The rest of the panel has no extra render passes. There are at most
        // two active rims: the control under the pointer and its glass pane.
        private sealed class Refraction : Adorner
        {
            private readonly AdornerLayer layer;
            private readonly VisualBrush sample;
            private readonly RadialGradientBrush specular;
            private readonly Pen inside, edge;
            private readonly double radius;
            private readonly Grid studio;
            private readonly FrameworkElement surface;

            internal Refraction(FrameworkElement target, Grid scene, double corner, bool large, bool dark) : base(target)
            {
                IsHitTestVisible = false;
                ClipToBounds = true;
                surface = target;
                studio = scene;
                radius = corner;
                layer = AdornerLayer.GetAdornerLayer(target);
                sample = new VisualBrush(scene) {
                    AutoLayoutContent = false, ViewboxUnits = BrushMappingMode.Absolute,
                    Stretch = Stretch.Fill, Opacity = large ? .46 : .35
                };
                specular = new RadialGradientBrush {
                    MappingMode = BrushMappingMode.Absolute,
                    RadiusX = large ? 211 : 87, RadiusY = large ? 157 : 59
                };
                specular.GradientStops.Add(new GradientStop(Color.FromArgb(dark ? (byte)226 : (byte)255, 255, 255, 254), 0));
                specular.GradientStops.Add(new GradientStop(Color.FromArgb(dark ? (byte)123 : (byte)175, 255, 224, 188), .31));
                specular.GradientStops.Add(new GradientStop(Color.FromArgb(0, 252, 182, 129), 1));
                inside = new Pen(sample, large ? 5.1 : 3.3);
                edge = new Pen(specular, large ? 1.95 : 1.65);
                if (layer != null) layer.Add(this);
                Ease(this, UIElement.OpacityProperty, .12, 1, 135);
            }

            internal void Follow(Point world)
            {
                double w = surface.ActualWidth, h = surface.ActualHeight;
                if (w < 2 || h < 2 || !surface.IsVisible || layer == null) return;
                Point p = studio.TranslatePoint(world, surface);
                specular.GradientOrigin = specular.Center = p;
                Point origin = surface.TranslatePoint(new Point(), studio);
                // Look farther into the glass at its edges, as through a
                // convex bevel. The displacement follows the incident light.
                sample.Viewbox = new Rect(origin.X + w * .08 + (p.X - w / 2) * .13,
                    origin.Y + h * .08 + (p.Y - h / 2) * .13, w * .84, h * .84);
            }

            internal void Detach()
            {
                sample.Visual = null;
                if (layer != null) layer.Remove(this);
            }

            protected override void OnRender(DrawingContext dc)
            {
                if (!surface.IsVisible) return;
                foreach (Pen pen in new[] { inside, edge })
                {
                    double inset = pen.Thickness / 2 + (pen == inside ? 1.1 : .3);
                    double w = RenderSize.Width - inset * 2, h = RenderSize.Height - inset * 2;
                    if (w <= 0 || h <= 0) return;
                    double r = Math.Min(Math.Min(w, h) / 2, radius - inset);
                    dc.DrawRoundedRectangle(null, pen, new Rect(inset, inset, w, h), r, r);
                }
            }
        }

        private Refraction paneLight, controlLight;

        private void Illuminate(ref Refraction effect, FrameworkElement element, Point world, double radius, bool large)
        {
            if (effect != null && effect.AdornedElement != element)
            {
                effect.Detach();
                effect = null;
            }
            if (element == null || !element.IsVisible) return;
            if (effect == null)
                effect = new Refraction(element, Get<Grid>("Studio"), radius, large, Object.Equals(view.Resources["DarkTheme"], true));
            effect.Follow(world);
        }

        private void ClearEdges()
        {
            if (pendingSource != null)
            {
                CompositionTarget.Rendering -= IlluminateFrame;
                pendingSource = null;
            }
            if (controlLight != null) controlLight.Detach();
            if (paneLight != null) paneLight.Detach();
            controlLight = paneLight = null;
        }

        internal void LightAt(DependencyObject source, Point world)
        {
            if (!Animate || !ClearGlass) return;
            FrameworkElement control = null, pane = null;
            double corner = 22, controlCorner = 23;
            while (source is Visual)
            {
                FrameworkElement el = source as FrameworkElement;
                if (control == null && el is ButtonBase)
                {
                    ButtonBase host = (ButtonBase)el;
                    if (host.IsEnabled)
                    {
                        control = Part(host, "Lens");
                        if (Object.Equals(host.Tag, "Quiet")) controlCorner = 16;
                    }
                }
                if (el is TextBox) { control = el; controlCorner = 13; }
                if (el != null && Object.Equals(el.Tag, "Pane"))
                {
                    pane = el;
                    corner = el is Border ? ((Border)el).CornerRadius.TopLeft : 29;
                    break;
                }
                source = VisualTreeHelper.GetParent(source);
            }
            Illuminate(ref controlLight, control, world, controlCorner, false);
            Illuminate(ref paneLight, pane, world, corner, true);
        }

        // Stage a drag visually, then commit exactly once at release. A normal
        // click, Space or arrow still follows the standard RadioButton path.
        private StackPanel grip;
        private Point grab;
        private TransformGroup stretching;
        private bool verticalGrip;

        // A switch follows the pointer without changing the draft until release.
        // The fixed travel is the 52-point rail less a 26-point cap and two
        // 3-point insets. Sample the rail alone, never the thumb or text.
        private const double Travel = 20;
        private CheckBox heldSwitch;
        private Point switchStart;
        private double switchDelta;
        private bool switchDragged;

        private static void LensFace(CheckBox button, bool lifted, bool animate)
        {
            var cap = Part(button, "Cap") as Border;
            var bend = Part(button, "Bend") as Border;
            var track = Part(button, "Track");
            if (track != null)
            {
                var previous = track.RenderTransform as ScaleTransform;
                var next = new ScaleTransform(1, lifted ? .69 : 1);
                track.RenderTransform = next;
                if (animate) Ease(next, ScaleTransform.ScaleYProperty, previous == null ? 1 : previous.ScaleY, next.ScaleY, 175);
            }
            if (cap == null || bend == null) return;
            double opacity = cap.Opacity, old = bend.Opacity;
            cap.Opacity = lifted ? .12 : 1;
            bend.Opacity = lifted ? .53 : 0;
            if (animate)
            {
                Ease(cap, UIElement.OpacityProperty, opacity, lifted ? .12 : 1, lifted ? 134 : 234);
                Ease(bend, UIElement.OpacityProperty, old, lifted ? .53 : 0, lifted ? 110 : 212);
            }
            else
            {
                cap.BeginAnimation(UIElement.OpacityProperty, null);
                bend.BeginAnimation(UIElement.OpacityProperty, null);
            }
        }

        private void PullThumb(CheckBox button, double delta, bool start)
        {
            var thumb = Part(button, "Thumb");
            var bend = Part(button, "Bend") as Border;
            var track = Part(button, "Track");
            if (thumb == null || track == null || bend == null) return;
            var transform = thumb.RenderTransform as TransformGroup;
            if (start || transform == null)
            {
                var scale = new ScaleTransform(Animate ? 1.34 : 1, Animate ? 1.51 : 1);
                var previous = transform == null ? new ScaleTransform() : (ScaleTransform)transform.Children[0];
                transform = new TransformGroup();
                transform.Children.Add(scale);
                transform.Children.Add(new TranslateTransform());
                thumb.RenderTransform = transform;
                if (Animate)
                {
                    Spring(scale, ScaleTransform.ScaleXProperty, previous.ScaleX, 1.39, 1.34, 246);
                    Spring(scale, ScaleTransform.ScaleYProperty, previous.ScaleY, 1.59, 1.51, 246);
                }
                LensFace(button, ClearGlass && Animate, Animate);
            }
            ((TranslateTransform)transform.Children[1]).X = delta;
            if (!ClearGlass || !Animate) return;
            VisualBrush magnify = bend.Background as VisualBrush;
            if (magnify == null)
            {
                magnify = new VisualBrush(track) { AutoLayoutContent = false, ViewboxUnits = BrushMappingMode.Absolute };
                bend.Background = magnify;
            }
            double cx = (button.IsChecked == true ? 36 : 16) + delta;
            magnify.Viewbox = new Rect(cx - 14.5, -8, 29, 44);
        }

        internal void HoldSwitch(CheckBox toggle, Point p)
        {
            heldSwitch = toggle;
            switchStart = p;
            switchDelta = 0;
            switchDragged = false;
            Press(toggle);
        }

        internal void DragSwitch(Point p)
        {
            if (heldSwitch == null) return;
            double dx = p.X - switchStart.X;
            if (!switchDragged && Math.Abs(dx) < SystemParameters.MinimumHorizontalDragDistance) return;
            switchDragged = true;
            double offset = heldSwitch.IsChecked == true ? Travel : 0;
            switchDelta = Math.Max(-offset, Math.Min(Travel - offset, dx));
            PullThumb(heldSwitch, switchDelta, false);
        }

        internal void EndSwitch(Point? at)
        {
            var toggle = heldSwitch;
            if (toggle == null) return;
            if (at.HasValue) DragSwitch(at.Value);
            heldSwitch = null;
            var lens = Part(toggle, "Lens");
            if (lens != null && lens.IsMouseCaptured) lens.ReleaseMouseCapture();
            bool wasOn = toggle.IsChecked == true;
            bool next = switchDragged ? (wasOn ? Travel : 0) + switchDelta >= Travel / 2 : !wasOn;
            bool change = at.HasValue && toggle.IsEnabled && toggle.IsVisible &&
                new Rect(toggle.RenderSize).Contains(at.Value) && next != wasOn;
            Press(null);
            if (change)
            {
                toggle.IsChecked = next;
                toggle.RaiseEvent(new RoutedEventArgs(ButtonBase.ClickEvent));
            }
        }

        private void Touch(object sender, MouseButtonEventArgs e)
        {
            if (e.ChangedButton != MouseButton.Left) return;
            ButtonBase button = Host(e.OriginalSource);
            var toggle = button as CheckBox;
            if (toggle != null && toggle.IsEnabled && heldSwitch == null)
            {
                var lens = Part(toggle, "Lens");
                if (lens != null && lens.CaptureMouse())
                {
                    toggle.Focus();
                    HoldSwitch(toggle, e.GetPosition(toggle));
                    e.Handled = true;
                    return;
                }
            }
            Press(button);
            RadioButton radio = button as RadioButton;
            if (radio == null || !radio.IsEnabled || !(radio.Parent is StackPanel)) return;
            grip = (StackPanel)radio.Parent;
            grab = e.GetPosition(grip);
        }

        private void Pulse(ButtonBase button)
        {
            var layer = Part(button, "Pulse") as Border;
            if (layer == null || !Animate || !ClearGlass) return;
            double w = layer.ActualWidth, h = layer.ActualHeight;
            if (Math.Min(w, h) < 2) return;
            Point origin = button == hovering ? lastLocal : new Point(w / 2, h / 2);
            bool primary = Object.Equals(button.Tag, "Primary");
            bool dark = Object.Equals(view.Resources["DarkTheme"], true);
            var glow = new RadialGradientBrush {
                Center = origin, GradientOrigin = origin, MappingMode = BrushMappingMode.Absolute,
                RadiusX = w * 1.32, RadiusY = Math.Max(60, h * 1.9)
            };
            Color clear = Color.FromArgb(0, 255, 190, 133);
            Color white = Color.FromArgb((byte)(primary ? 74 : dark ? 54 : 199), 255, 254, 245);
            glow.GradientStops.Add(new GradientStop(white, 0));
            glow.GradientStops.Add(new GradientStop(Color.FromArgb((byte)(primary || dark ? 46 : 132), 255, 198, 151), .42));
            glow.GradientStops.Add(new GradientStop(clear, 1));
            layer.Background = glow;
            layer.Opacity = .73;
            Ease(glow, RadialGradientBrush.RadiusXProperty, 11, glow.RadiusX, 335);
            Ease(glow, RadialGradientBrush.RadiusYProperty, 11, glow.RadiusY, 305);
            Ease(layer, UIElement.OpacityProperty, 1, .73, 365);
        }

        private void FloatLens(Grid lens, bool held)
        {
            var body = (Border)lens.Children[0];
            var lightBand = (Border)lens.Children[1];
            double current = body.Opacity, sheen = lightBand.Opacity;
            double next = held && Animate && ClearGlass ? .62 : 1;
            lightBand.BorderThickness = new Thickness(next < 1 ? 1.25 : 0);
            lightBand.BorderBrush = next < 1 ? (Brush)view.Resources["Bevel"] : null;
            lightBand.Margin = new Thickness(next < 1 ? 0 : 1);
            double shine = next < 1 ? 1 : .24;
            body.Opacity = next;
            lightBand.Opacity = shine;
            if (!Animate) return;
            Ease(body, UIElement.OpacityProperty, current, next, held ? 138 : 235);
            Ease(lightBand, UIElement.OpacityProperty, sheen, shine, held ? 148 : 308);
        }

        // Keep the labels in their original hit boxes. Magnification peaks at
        // the center of the moving lens and falls away at either edge.
        private void PreviewSelection(StackPanel track, double index, bool release)
        {
            if (!Animate && !release) return;
            for (int i = 0; i < track.Children.Count; i++)
            {
                var tab = (RadioButton)track.Children[i];
                var item = Part(tab, "Lens");
                if (item == null) continue;
                var scale = item.RenderTransform as ScaleTransform;
                double near = Math.Max(0, 1 - Math.Abs(i - index));
                if (release)
                {
                    tab.ClearValue(Control.ForegroundProperty);
                    if (scale == null || scale.IsFrozen) continue;
                    double x = scale.ScaleX, y = scale.ScaleY;
                    scale.ScaleX = scale.ScaleY = 1;
                    if (Animate)
                    {
                        Ease(scale, ScaleTransform.ScaleXProperty, x, 1, 190);
                        Ease(scale, ScaleTransform.ScaleYProperty, y, 1, 190);
                    }
                    continue;
                }
                if (scale == null || scale.IsFrozen || scale.HasAnimatedProperties)
                    item.RenderTransform = scale = new ScaleTransform();
                double lift = (verticalGrip ? .047 : .105) * near * near;
                scale.ScaleX = 1 + lift;
                scale.ScaleY = 1 + lift;
                string shade = near >= .50 ? "SelectedInk" : verticalGrip ? "Navigation" : "Secondary";
                if (!Object.ReferenceEquals(tab.Foreground, view.Resources[shade]))
                    tab.SetResourceReference(Control.ForegroundProperty, shade);
            }
        }

        private Grid Runner
        {
            get
            {
                string id = ((RadioButton)grip.Children[0]).GroupName;
                return Get<Grid>(verticalGrip ? "NavLens" : id == "Mode" ? "ModeLens" :
                    id == "Appearance" ? "AppearanceLens" : "FocusLens");
            }
        }

        private void Scrub(MouseEventArgs e)
        {
            Point p = e.GetPosition(grip);
            if (stretching == null)
            {
                if ((p - grab).Length < SystemParameters.MinimumHorizontalDragDistance) return;
                if (!grip.CaptureMouse()) { grip = null; return; }
            }
            DragLens(grip, p);
            e.Handled = true;
        }

        internal void DragLens(StackPanel track, Point p)
        {
            if (stretching == null)
            {
                grip = track;
                verticalGrip = grip.Name == "Navigation";
                Press(null);
                stretching = new TransformGroup();
                stretching.Children.Add(Animate ? new ScaleTransform(verticalGrip ? .99 : 1.10, verticalGrip ? 1.24 : 1.23) : new ScaleTransform());
                stretching.Children.Add(new TranslateTransform());
                Runner.RenderTransform = stretching;
                FloatLens(Runner, true);
            }
            double length = verticalGrip ? grip.ActualHeight : grip.ActualWidth;
            double step = length / grip.Children.Count;
            double offset = (verticalGrip ? p.Y : p.X) - step / 2;
            offset = Math.Max(0, Math.Min(length - step, offset));
            var translate = (TranslateTransform)stretching.Children[1];
            PreviewSelection(grip, offset / step, false);
            if (verticalGrip) translate.Y = offset;
            else translate.X = offset;
        }

        private void Release(object sender, MouseButtonEventArgs e)
        {
            if (e.ChangedButton != MouseButton.Left) return;
            if (heldSwitch != null)
            {
                EndSwitch(e.GetPosition(heldSwitch));
                e.Handled = true;
                return;
            }
            Press(null);
            if (grip == null) return;
            if (stretching != null) e.Handled = true;
            EndScrub(e.GetPosition(grip));
        }

        internal void EndScrub(Point? at)
        {
            if (grip == null) return;
            if (stretching == null) { grip = null; return; }
            StackPanel tabs = grip;
            Grid lens = Runner;
            PreviewSelection(tabs, 0, true);
            FloatLens(lens, false);
            grip = null;
            stretching = null;
            if (tabs.IsMouseCaptured) tabs.ReleaseMouseCapture();
            if (!tabs.IsVisible) return;
            double length = verticalGrip ? tabs.ActualHeight : tabs.ActualWidth;
            double step = length / tabs.Children.Count;
            if (at.HasValue && tabs.IsEnabled && new Rect(tabs.RenderSize).Contains(at.Value))
            {
                int found = (int)((verticalGrip ? at.Value.Y : at.Value.X) / step);
                var radio = (RadioButton)tabs.Children[Math.Min(tabs.Children.Count - 1, found)];
                if (radio.IsChecked != true)
                {
                    radio.IsChecked = true;
                    return;
                }
            }
            for (int i = 0; i < tabs.Children.Count; i++)
                if (((RadioButton)tabs.Children[i]).IsChecked == true) Slide(lens, !verticalGrip, i * step, Animate, false);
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
            if (heldSwitch != null && e.LeftButton == MouseButtonState.Pressed)
            {
                DragSwitch(e.GetPosition(heldSwitch));
                e.Handled = true;
                return;
            }
            if (grip != null && e.LeftButton == MouseButtonState.Pressed) Scrub(e);
            if (!Animate || !ClearGlass || !view.IsActive) return;
            // Coalesce high-polling-rate mice into one optical update per
            // compositor frame; drag input itself remains synchronous.
            DependencyObject source = e.OriginalSource as DependencyObject;
            if (source == null) return;
            if (pendingSource == null) CompositionTarget.Rendering += IlluminateFrame;
            pendingSource = source;
            pendingPoint = e.GetPosition(Get<Grid>("Studio"));
        }

        private void IlluminateFrame(object sender, EventArgs args)
        {
            CompositionTarget.Rendering -= IlluminateFrame;
            DependencyObject source = pendingSource;
            pendingSource = null;
            if (source == null || closed || !view.IsActive || !view.IsVisible) return;
            ButtonBase host = Host(source);
            if (host != null && (!host.IsVisible || Window.GetWindow(host) != view)) return;
            LightAt(source, pendingPoint);
            Track(host, pendingPoint, host == null ? new Point() : Get<Grid>("Studio").TranslatePoint(pendingPoint, host));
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
            lastLocal = local;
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
                    byte alpha = Object.Equals(host.Tag, "Primary") ? (byte)71 :
                        Object.Equals(view.Resources["DarkTheme"], true) ? (byte)51 : (byte)210;
                    highlight = new RadialGradientBrush(Color.FromArgb(alpha, 255, 252, 243),
                        Color.FromArgb(0, 255, 245, 227)) {
                        MappingMode = BrushMappingMode.Absolute, RadiusX = radius, RadiusY = Math.Max(16, host.ActualHeight * .64)
                    };
                    spot.Background = highlight;
                }
            }
            if (highlight != null)
                highlight.GradientOrigin = highlight.Center = new Point(local.X, local.Y * .27);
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
            drift.X = -21 * x;
            drift.Y = -16 * y;
            bloom.X = 408 * x;
            bloom.Y = 283 * y;
            tide.X = -10 * x;
            tide.Y = -8 * y;
            drops.X = 9 * x;
            drops.Y = 6 * y;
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
            ClearEdges();
            EndScrub(null);
            StopFollowing();
            aim = light = new Point();
            Refract(0, 0);
            if (highlight != null) highlight.Opacity = 0;
            highlight = null;
            hovering = null;
            if (heldSwitch == null) Press(null);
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
            Border pulse = Part(pressed, "Pulse") as Border;
            if (pulse != null)
            {
                double now = pulse.Opacity;
                pulse.Opacity = 0;
                if (Animate) Ease(pulse, UIElement.OpacityProperty, now, 0, 376);
                else pulse.BeginAnimation(UIElement.OpacityProperty, null);
            }
            FrameworkElement old = Part(pressed, "Lens");
            if (old != null && pressed is CheckBox)
            {
                LensFace((CheckBox)pressed, false, Animate);
                var thumb = Part(pressed, "Thumb");
                if (thumb != null) Slide(thumb, true, 0, Animate, true);
            }
            else if (old != null)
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
            if (button == null || !button.IsEnabled || (!Animate && !(button is CheckBox))) return;
            FrameworkElement body = Part(button, "Lens");
            if (body == null) return;
            pressed = button;
            if (button is CheckBox) { PullThumb((CheckBox)button, 0, true); return; }
            Pulse(button);
            bool primary = Object.Equals(button.Tag, "Primary");
            double amount = Math.Min(.085, (primary ? 5.8 : 3.9) / Math.Max(32, button.ActualWidth));
            ScaleTransform before = body.RenderTransform as ScaleTransform;
            ScaleTransform squeeze = new ScaleTransform(1 - amount, primary ? .90 : .936);
            body.RenderTransform = squeeze;
            Ease(squeeze, ScaleTransform.ScaleXProperty, before == null ? 1 : before.ScaleX, squeeze.ScaleX, 95);
            Ease(squeeze, ScaleTransform.ScaleYProperty, before == null ? 1 : before.ScaleY, squeeze.ScaleY, 100);
        }

        // Peak elongation precedes the overshoot in position. Interrupting a
        // slide preserves both its current location and its current stretch.
        private static void AnimateStretch(ScaleTransform scale, DependencyProperty axis, double from, double peak, int ms)
        {
            var a = new DoubleAnimationUsingKeyFrames { FillBehavior = FillBehavior.Stop };
            a.KeyFrames.Add(new LinearDoubleKeyFrame(from, KeyTime.FromTimeSpan(TimeSpan.Zero)));
            a.KeyFrames.Add(new SplineDoubleKeyFrame(peak, KeyTime.FromTimeSpan(TimeSpan.FromMilliseconds(ms * .36)),
                new KeySpline(.18, .62, .31, 1)));
            a.KeyFrames.Add(new SplineDoubleKeyFrame(1 - (peak - 1) * .13, KeyTime.FromTimeSpan(TimeSpan.FromMilliseconds(ms * .72)),
                new KeySpline(.2, .0, .4, 1)));
            a.KeyFrames.Add(new SplineDoubleKeyFrame(1, KeyTime.FromTimeSpan(TimeSpan.FromMilliseconds(ms)), new KeySpline(.3, 0, .28, 1)));
            scale.BeginAnimation(axis, a);
        }

        private static void Slide(FrameworkElement lens, bool horizontal, double end, bool animate, bool thumb)
        {
            TransformGroup old = lens.RenderTransform as TransformGroup;
            TranslateTransform last = old == null ? null : old.Children[1] as TranslateTransform;
            double start = last == null ? 0 : horizontal ? last.X : last.Y;
            if (thumb) start += end; // toggle template has already moved to the new edge
            double target = thumb ? 0 : end;
            ScaleTransform scale = new ScaleTransform();
            TranslateTransform move = new TranslateTransform(horizontal ? target : 0, horizontal ? 0 : target);
            TransformGroup group = new TransformGroup();
            group.Children.Add(scale);
            group.Children.Add(move);
            lens.RenderTransform = group;
            if (!animate) return;
            ScaleTransform from = old == null ? scale : (ScaleTransform)old.Children[0];
            if (start == target)
            {
                if (from.ScaleX != 1) Ease(scale, ScaleTransform.ScaleXProperty, from.ScaleX, 1, 188);
                if (from.ScaleY != 1) Ease(scale, ScaleTransform.ScaleYProperty, from.ScaleY, 1, 188);
                return;
            }
            double over = Math.Min(thumb ? 1.1 : 3.5, Math.Abs(target - start) * .047) * Math.Sign(target - start);
            int ms = thumb ? 278 : horizontal ? 321 : 368;
            Spring(move, horizontal ? TranslateTransform.XProperty : TranslateTransform.YProperty, start, target + over, target, ms);
            double stretch = thumb ? .31 : horizontal ? .13 : Math.Min(.32, .12 + Math.Abs(target - start) * .001);
            AnimateStretch(scale, ScaleTransform.ScaleXProperty, from.ScaleX, horizontal ? 1 + stretch : .93, ms);
            AnimateStretch(scale, ScaleTransform.ScaleYProperty, from.ScaleY, horizontal ? .93 : 1 + stretch, ms);
        }

        private void MoveLight(int index)
        {
            Point[] centers = { new Point(), new Point(80, -157), new Point(365, -42), new Point(620, -70), new Point(595, -305) };
            var pool = Get<FrameworkElement>("Pool");
            TranslateTransform old = pool.RenderTransform as TranslateTransform;
            var next = new TranslateTransform(centers[index].X, centers[index].Y);
            pool.RenderTransform = next;
            if (!Animate || !ClearGlass) return;
            Ease(next, TranslateTransform.XProperty, old == null ? 0 : old.X, next.X, 645);
            Ease(next, TranslateTransform.YProperty, old == null ? 0 : old.Y, next.Y, 645);
        }

        private void EnterGlass()
        {
            if (!Animate || !view.IsActive) return;
            Grid layout = Get<Grid>("MainLayout");
            layout.RenderTransformOrigin = new Point(.52, .45);
            var size = new ScaleTransform();
            layout.RenderTransform = size;
            Ease(layout, UIElement.OpacityProperty, .74, 1, 168);
            Ease(size, ScaleTransform.ScaleXProperty, .984, 1, 310);
            Ease(size, ScaleTransform.ScaleYProperty, .977, 1, 330);
        }

        private void ChangePage(string before, string next, RadioButton tab)
        {
            ClearEdges();
            int index = Array.IndexOf(Pages, next);
            MoveLight(index);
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
            if (thumb != null) Slide(thumb, true, toggle.IsChecked == true ? -Travel : Travel, Animate, true);
            if (!Animate) RestGlass();
        }

        private void ShowSheet()
        {
            ClearEdges();
            EndScrub(null);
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
            ClearEdges();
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
