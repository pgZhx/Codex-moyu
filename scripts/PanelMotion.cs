using System;
using System.Diagnostics;
using System.IO;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Ellipse = System.Windows.Shapes.Ellipse;
using Rectangle = System.Windows.Shapes.Rectangle;

namespace CodexMoyu
{
    // The full indexed atlas stays on the CPU. Upload only the current
    // 384 x 288 frame to the compositor and reuse that surface for the loop.
    internal sealed class PanelMotion : IDisposable
    {
        private const int Columns = 9, Rows = 8, Frames = Columns * Rows;
        private readonly Rectangle surface;
        private readonly ScaleTransform shadow;
        private readonly TranslateTransform[] bubbles;
        private readonly string directory;
        private readonly Stopwatch clock = new Stopwatch();
        private readonly ImageBrush brush = new ImageBrush { Stretch = Stretch.Fill, ViewboxUnits = BrushMappingMode.Absolute };
        private BitmapSource sheet, still;
        private WriteableBitmap frameBuffer;
        private int last = -1;
        private bool loading, failed, disposed, running, requested, release;

        internal PanelMotion(Window window)
        {
            surface = (Rectangle)window.FindName("Fish");
            shadow = (ScaleTransform)((Ellipse)window.FindName("FishShadow")).RenderTransform;
            directory = (string)window.FindResource("ArtPath");
            var drops = (System.Windows.Controls.Canvas)window.FindName("Drops");
            bubbles = new TranslateTransform[drops.Children.Count];
            for (int i = 0; i < bubbles.Length; i++)
                drops.Children[i].RenderTransform = bubbles[i] = new TranslateTransform();
            try
            {
                still = Decode(Path.Combine(directory, "fish.png"));
                surface.Fill = brush;
                Poster();
            }
            catch (Exception)
            {
                // A missing optional illustration should never prevent a user
                // from disabling the integration or changing their settings.
                surface.Fill = new ImageBrush(window.Icon) { Stretch = Stretch.Uniform, Opacity = .65 };
                failed = true;
            }
        }

        internal static BitmapSource Decode(string file)
        {
            using (Stream stream = File.OpenRead(file))
            {
                BitmapImage image = new BitmapImage();
                image.BeginInit();
                image.CacheOption = BitmapCacheOption.OnLoad;
                image.StreamSource = stream;
                image.EndInit();
                image.Freeze();
                return image;
            }
        }

        private void Poster()
        {
            brush.ImageSource = still;
            brush.Viewbox = new Rect(0, 0, still.Width, still.Height);
            shadow.ScaleX = shadow.ScaleY = 1;
            foreach (TranslateTransform drop in bubbles) drop.X = drop.Y = 0;
            last = -1;
            clock.Reset();
        }

        internal async Task Load()
        {
            if (disposed || failed || sheet != null || loading) return;
            release = false;
            loading = true;
            try
            {
                BitmapSource next = await Task.Run(() => Decode(Path.Combine(directory, "swim.png")));
                if (disposed || release) return;
                if (next.PixelWidth != still.PixelWidth * Columns || next.PixelHeight != still.PixelHeight * Rows)
                    throw new InvalidDataException("小鱼动画与静帧尺寸不匹配。");
                sheet = new FormatConvertedBitmap(next, PixelFormats.Pbgra32, null, 0);
                sheet.Freeze();
            }
            catch (Exception) { failed = true; }
            finally { loading = false; }
        }

        internal async void Update(bool visible, bool enabled)
        {
            release = !enabled || disposed;
            requested = visible && !release;
            if (!requested)
            {
                Stop();
                if (release && still != null && (last != -1 || sheet != null))
                {
                    Poster();
                    sheet = null;
                    frameBuffer = null;
                }
                return;
            }
            if (running || failed || loading) return;
            await Load();
            if (!requested || disposed || sheet == null || running) return;
            clock.Start();
            running = true;
            CompositionTarget.Rendering += Draw;
            Draw(null, null);
        }

        private void Draw(object sender, EventArgs args)
        {
            int frame = (int)(clock.ElapsedMilliseconds * 24 / 1000 % Frames);
            if (last == frame) return;
            try { Frame(frame); }
            catch (Exception)
            {
                Stop();
                Poster();
                sheet = null;
                frameBuffer = null;
                failed = true;
            }
        }

        internal void Frame(int frame)
        {
            if (sheet == null) throw new InvalidOperationException("小鱼动画未载入。");
            if (frame < 0 || frame >= Frames) throw new ArgumentOutOfRangeException("frame");
            int w = sheet.PixelWidth / Columns, h = sheet.PixelHeight / Rows;
            if (frameBuffer == null)
                frameBuffer = new WriteableBitmap(w, h, 96, 96, PixelFormats.Pbgra32, null);
            if (!frameBuffer.TryLock(new Duration(TimeSpan.Zero))) return;
            try
            {
                sheet.CopyPixels(new Int32Rect((frame % Columns) * w, (frame / Columns) * h, w, h),
                    frameBuffer.BackBuffer, frameBuffer.BackBufferStride * h, frameBuffer.BackBufferStride);
                frameBuffer.AddDirtyRect(new Int32Rect(0, 0, w, h));
            }
            finally { frameBuffer.Unlock(); }
            if (brush.ImageSource != frameBuffer)
            {
                brush.Viewbox = new Rect(0, 0, w, h);
                brush.ImageSource = frameBuffer;
            }
            last = frame;
            double lift = Math.Sin(frame * Math.PI * 2 / Frames);
            shadow.ScaleX = 1 - lift * .046;
            shadow.ScaleY = 1 - lift * .11;
            for (int i = 0; i < bubbles.Length; i++)
            {
                double a = frame * Math.PI * 2 / Frames + i * 1.17;
                bubbles[i].X = Math.Cos(a) * (i == 0 ? 2 : 3.5);
                bubbles[i].Y = Math.Sin(a) * (i == 0 ? 4 : 6);
            }
        }

        private void Stop()
        {
            if (!running) return;
            CompositionTarget.Rendering -= Draw;
            clock.Stop();
            running = false;
        }

        public void Dispose()
        {
            disposed = true;
            Stop();
            surface.Fill = null;
            brush.ImageSource = null;
            still = sheet = null;
            frameBuffer = null;
        }
    }
}
