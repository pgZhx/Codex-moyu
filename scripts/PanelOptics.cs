using System;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;

namespace CodexMoyu
{
    // A glass surface draws under its own content. All instances use the same
    // two textures and translate transform. No screen capture, layout loop,
    // or per-frame bitmap generation. A regular Border is the solid fallback.
    public sealed class GlassBorder : Border
    {
        public bool Diffuse { get; set; }

        public GlassBorder()
        {
            // The first arrange can occur before the parent has its offset.
            // Take one final sample after layout, with no permanent listener.
            Loaded += delegate { InvalidateVisual(); };
        }

        private static ImageBrush Project(ImageSource image, TranslateTransform shift,
            Point origin, Size size, double depth, double alpha, bool water = false)
        {
            double w = size.Width, h = size.Height;
            // The center is flat. Moving out over the curved lip, the apparent
            // source moves farther inward and is magnified in the short axis.
            double sx = 1 - Math.Min(.60, 2 * depth / w);
            double sy = 1 - Math.Min(.60, 2 * depth / h);
            double left = origin.X + (water ? 14 : 32), top = origin.Y + (water ? 12 : 32);
            return new ImageBrush(image) {
                ViewportUnits = BrushMappingMode.Absolute,
                Viewport = new Rect(w / 2 - (left + w / 2) / sx,
                    h / 2 - (top + h / 2) / sy, (water ? 688 : 992) / sx, (water ? 250 : 714) / sy),
                Transform = shift, Opacity = alpha
            };
        }

        private void Edge(DrawingContext dc, Brush brush, double width, double inset)
        {
            double a = inset + width / 2;
            double w = RenderSize.Width - 2 * a, h = RenderSize.Height - 2 * a;
            if (w < 1 || h < 1) return;
            double r = Math.Max(0, Math.Min(CornerRadius.TopLeft - a, Math.Min(w, h) / 2));
            dc.DrawRoundedRectangle(null, new Pen(brush, width), new Rect(a, a, w, h), r, r);
        }

        protected override void OnRender(DrawingContext dc)
        {
            var window = Window.GetWindow(this);
            var scene = window == null ? null : window.FindName("Studio") as Grid;
            var art = TryFindResource("StudioPlate") as ImageBrush;
            if (scene == null || art == null || RenderSize.Width < 12 || RenderSize.Height < 12 ||
                BorderThickness.Left == 0)
            {
                base.OnRender(dc);
                return;
            }
            var size = RenderSize;
            var origin = TranslatePoint(new Point(), scene);
            var shift = (TranslateTransform)((Canvas)window.FindName("Drift")).RenderTransform;
            var glass = TryFindResource("Scattered") as ImageSource;
            bool pane = size.Height >= 60;
            var parent = TemplatedParent as Button;
            bool tinted = parent != null && Object.Equals(parent.Tag, "Primary");
            var actions = window.FindName("MainActions") as StackPanel;
            bool water = parent != null && parent.Parent == actions && window.Resources["Tide"] is ImageBrush;
            if (water)
            {
                art = (ImageBrush)window.Resources["Tide"];
                shift = (TranslateTransform)((Grid)window.FindName("TideLayer")).RenderTransform;
                origin = TranslatePoint(new Point(), (Grid)window.FindName("Home"));
                double r = Math.Min(CornerRadius.TopLeft, size.Height / 2);
                dc.DrawRoundedRectangle(Project(art.ImageSource, shift, origin, size, 2.5, .83, true), null,
                    new Rect(size), r, r);
            }
            if ((Diffuse || (parent != null && Object.Equals(parent.Tag, "Tile"))) && glass != null)
            {
                double radius = Math.Min(CornerRadius.TopLeft, Math.Min(size.Width, size.Height) / 2);
                dc.DrawRoundedRectangle(Project(glass, shift, origin, size, 4, .79), null, new Rect(size), radius, radius);
            }
            base.OnRender(dc);

            // Three continuous bands approximate the curved cross-section.
            // Only the thin outer band sees the sharp, distant reflection.
            double strength = tinted ? .49 : water ? 1 : pane ? .89 : .72;
            double spread = pane ? 1 : water ? .94 : .66;
            double focus = pane ? 29 : 13;
            Edge(dc, Project(art.ImageSource, shift, origin, size, focus * .17, strength * .22, water), 3.1 * spread, 4.2 * spread);
            Edge(dc, Project(art.ImageSource, shift, origin, size, focus * .51, strength * .45, water), 2.1 * spread, 2.2 * spread);
            Edge(dc, Project(art.ImageSource, shift, origin, size, focus, strength * .69, water), 1.5 * spread, .95 * spread);
            var bevel = (Brush)window.Resources["Bevel"];
            Edge(dc, bevel, pane ? 1.1 : 1.0, .07);
            if (tinted) Edge(dc, (Brush)window.Resources["Underlight"], 1, 1.45);
        }
    }
}
