using System;
using System.IO;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Microsoft.Win32;

namespace CodexMoyu
{
    // Each row pairs the same role in the paper and dark themes. These keys
    // are shared by XAML templates and controls created after navigation.
    internal static class PanelPalette
    {
        private static readonly string[,] Colors = {
            { "Ink",         "#302E2A", "#F2EFE8" },
            { "Secondary",   "#615C55", "#D3CCC1" },
            { "Accent",      "#A7492C", "#EDAA8A" },
            { "Line",        "#E3DFD6", "#4D4840" },
            { "Canvas",      "#FAF9F5", "#292724" },
            { "Paper",       "#FFFEFA", "#322F2B" },
            { "Clay",        "#B4502F", "#E49977" },
            { "OnClay",      "#FFFFFF", "#301D14" },
            { "Side",        "#F0EEE7", "#23211F" },
            { "Navigation",  "#504B43", "#E8E4DB" },
            { "SideLine",    "#DAD6CC", "#4D4840" },
            { "Dim",         "#645D55", "#D0C5B8" },
            { "Hover",       "#E9E6DE", "#37332F" },
            { "Shade",       "#534739", "#FFEBD9" },
            { "Selection",   "#F0DACB", "#54392C" },
            { "SelectedInk", "#843A21", "#FFCEAF" },
            { "FocusRing",   "#CE7853", "#E6A88B" },
            { "Segment",     "#1C836A59", "#82211D1A" },
            { "Hairline",    "#DEB7A3", "#88543C" },
            { "FieldLine",   "#D7D0C7", "#655E54" },
            { "Track",       "#928D84", "#938B81" },
            { "Thumb",       "#FFFFFF", "#292724" },
            { "HeroActive",  "#FFFEFA", "#49372D" },
            { "HeroOff",     "#D3FDFBF7", "#7F3D352F" },
            { "HeroFocus",   "#D4FAF8F3", "#7036322F" },
            { "HeroTag",     "#914529", "#EDAA8A" },
            { "Detail",      "#5F5449", "#DED1C3" },
            { "Success",     "#994B2D", "#EFB395" },
            { "Alert",       "#A13C30", "#FFAB9B" },
            { "Dot",         "#BD6040", "#E49977" },
            { "Inactive",    "#918675", "#B8AD9A" },
            { "ProgressBg",  "#26AF6344", "#38E49977" },
            { "Backdrop",    "#45292520", "#8314100B" },
            { "DropEdge",    "#ACFFFFFF", "#8CFEE6CF" },
            { "SoftGlint",   "#48FFFFFF", "#1EFFDCBC" },
            { "Pointer",     "#59FFFFFF", "#2FFFC99C" },
            { "Halo",        "#28E58A51", "#48CE6D36" },
            { "Wash",        "#27FAD2AB", "#40955635" },
            { "Shell",       "#69FFFFFF", "#10745444" },
            { "ShadowInk",   "#15572A0C", "#330F0905" },
            { "CodexTile",   "#463F37", "#E4D9C7" },
            { "CodexMark",   "#FFFEFA", "#443B33" },
            { "AgTile",      "#F5E5D9", "#593D30" },
            { "AgMark",      "#B65030", "#F1AC88" },
            { "SiteTile0",   "#F3DFD2", "#593D30" },
            { "SiteTile1",   "#F0E6D7", "#4F4131" },
            { "SiteTile2",   "#E9E2DB", "#4C3F39" },
            { "SiteTile3",   "#EAE1D8", "#433C35" },
            { "SiteInk0",    "#934932", "#F2B291" },
            { "SiteInk1",    "#805B3C", "#EFCC9E" },
            { "SiteInk2",    "#775449", "#E7BFB1" },
            { "SiteInk3",    "#5E5145", "#DDD0BF" }
        };

        internal static void FollowSystem(Window window)
        {
            bool dark = false, solid = SystemParameters.HighContrast;
            try
            {
                object value = Registry.GetValue(
                    @"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
                    "AppsUseLightTheme", 1);
                dark = value is int && (int)value == 0;
                object enabled = Registry.GetValue(
                    @"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
                    "EnableTransparency", 1);
                solid = solid || (enabled is int && (int)enabled == 0);
            }
            catch (System.Security.SecurityException) { }
            catch (UnauthorizedAccessException) { }
            catch (System.IO.IOException) { }
            string appearance = window.Resources["AppearanceMode"] as string;
            if (!SystemParameters.HighContrast && (appearance == "dark" || appearance == "light"))
                dark = appearance == "dark";
            Apply(window, dark, solid);
        }

        // Multiple stops keep both the reflected light and the contact edge visible.
        private static LinearGradientBrush Gradient(double x, double y, params string[] stops)
        {
            var brush = new LinearGradientBrush { StartPoint = new Point(0, 0), EndPoint = new Point(x, y) };
            for (int i = 0; i < stops.Length; i++)
                brush.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString(stops[i]), (double)i / (stops.Length - 1)));
            brush.Freeze();
            return brush;
        }

        private static ImageBrush LoadArt(Window window, string name)
        {
            try
            {
                string key = "Art:" + name;
                if (window.Resources.Contains(key)) return (ImageBrush)window.Resources[key];
                var result = new ImageBrush(PanelMotion.Decode(Path.Combine((string)window.Resources["ArtPath"], name)));
                result.Stretch = Stretch.Fill;
                result.Freeze();
                window.Resources[key] = result;
                return result;
            }
            catch (Exception) { return null; } // Decorative artwork is optional.
        }

        internal static void Apply(Window window, bool dark, bool solid = false)
        {
            var res = window.Resources;
            if (Object.Equals(res["DarkTheme"], dark) && Object.Equals(res["Solid"], solid)) return;
            for (int i = 0; i < Colors.GetLength(0); ++i)
            {
                var brush = new SolidColorBrush((Color)ColorConverter.ConvertFromString(Colors[i, dark ? 2 : 1]));
                if (!solid && Colors[i, 0] == "HeroActive") brush.Opacity = dark ? .47 : .78;
                brush.Freeze();
                window.Resources[Colors[i, 0]] = brush;
            }
            if (solid) { res["HeroActive"] = res["HeroOff"] = res["HeroFocus"] = res["Segment"] = res["Paper"]; }
            res["Solid"] = solid;
            res["GlassOpacity"] = solid ? 0.0 : 1.0;
            ImageBrush studio = solid ? null : LoadArt(window, dark ? "studio-night.png" : "studio.png");
            res["StudioPlate"] = (Brush)studio ?? Brushes.Transparent;
            if (studio != null)
            {
                var halfLight = new TransformedBitmap((BitmapSource)studio.ImageSource, new ScaleTransform(.02, .02));
                halfLight.Freeze();
                res["Scattered"] = halfLight;
            }
            else res.Remove("Scattered");
            res["Bevel"] = dark
                ? Gradient(.44, 1, "#8EF8F2ED", "#22FFEFE5", "#03FFF5E2", "#1AFEEACB", "#83FFF7EF")
                : Gradient(.44, 1, "#FFFFFFFF", "#CCFFFFFF", "#18FFFBFA", "#A8FFF9F5", "#FFFFFFFF");
            res["Underlight"] = dark
                ? Gradient(.36, 1, "#00FFFFFF", "#021D1A13", "#200E0708", "#03EDCCBB", "#1DFFEFDD")
                : Gradient(.36, 1, "#4DFFFFFF", "#035D2F10", "#0F4B1207", "#03D18463", "#25FFF1E2");
            res["Rim"] = solid ? res["FieldLine"] : dark
                ? Gradient(.65, 1, "#43FFE7D1", "#20FFEADB", "#1A000000", "#10FFF8EE", "#30FFDCBF")
                : Gradient(.65, 1, "#FFFFFFFF", "#F7FFFFFF", "#66D4BFAF", "#5ACAB29D", "#F9FFFFFF");
            res["Frost"] = solid ? res["Paper"] : dark
                ? Gradient(.36, 1, "#9647433F", "#75332F2D", "#5338302F")
                : Gradient(.36, 1, "#95FFFFFF", "#79FFFFFE", "#76FFFDF9");
            res["Sidebar"] = solid ? res["Side"] : dark
                ? Gradient(.58, 1, "#823A3735", "#56242120", "#75322E2B")
                : Gradient(.58, 1, "#80FFFFFF", "#78FFFDFC", "#76FFFFFA");
            res["DialogGlass"] = solid ? res["Paper"] : dark
                ? Gradient(.28, 1, "#CD3F3834", "#CB35302C") : Gradient(.28, 1, "#DFFFFEFB", "#CDFDF9F5");
            res["PillGlass"] = solid ? res["Selection"] : dark
                ? Gradient(.16, 1, "#87684231", "#88613121", "#89824229")
                : Gradient(.16, 1, "#A4FFFBF9", "#91F9D9C7", "#8EFCE2D1");
            res["SwitchGlass"] = solid ? res["Thumb"] : dark
                ? Gradient(.16, 1, "#B2FFE5CD", "#1AF9CBD5", "#24FFDDB3", "#95FFF3DD")
                : Gradient(.16, 1, "#E5FFFFFF", "#36FFFFFF", "#26FFF8F0", "#ACFFFFFF");
            res["ButtonGlass"] = solid ? res["Paper"] : dark
                ? Gradient(.17, 1, "#874A4542", "#85352E29", "#84423933")
                : Gradient(.17, 1, "#80FFFFFF", "#59FFFEFA", "#65FFFDF9");
            res["ClayGlass"] = solid ? res["Clay"] : dark
                ? Gradient(.10, 1, "#EBFFBF97", "#E9FFA576", "#EAFC9D69", "#E5FFBA86")
                : Gradient(.10, 1, "#E9CD5F31", "#F2AE4019", "#F3A33E1B", "#EDC95525");
            res["ClayEdge"] = dark
                ? Gradient(.28, 1, "#FFFFE9D8", "#E1FABD9A", "#C4CF805E", "#FFEFBE9F")
                : Gradient(.28, 1, "#FFF7CDB0", "#EAC2653F", "#F69B3B1E", "#E5CD7653");
            res["Tide"] = solid ? Brushes.Transparent : (Brush)LoadArt(window, dark ? "tide-night.png" : "tide.png") ?? Brushes.Transparent;
            var ground = new RadialGradientBrush();
            ground.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString(dark ? "#52120E0A" : "#3D965332"), 0));
            ground.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString(dark ? "#1B120E0A" : "#14965332"), .66));
            ground.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString(dark ? "#00120E0A" : "#00965332"), 1));
            ground.Freeze();
            window.Resources["Ground"] = ground;
            window.Resources["DarkTheme"] = dark;
        }
    }
}
