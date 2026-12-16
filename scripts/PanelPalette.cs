using System;
using System.IO;
using System.Windows;
using System.Windows.Media;
using Microsoft.Win32;

namespace CodexMoyu
{
    // Each row pairs the same role in the paper and dark themes. These keys
    // are shared by XAML templates and controls created after navigation.
    internal static class PanelPalette
    {
        private static readonly string[,] Colors = {
            { "Ink",         "#302E2A", "#F2EFE8" },
            { "Secondary",   "#6B665E", "#C1B9AE" },
            { "Accent",      "#A7492C", "#EDAA8A" },
            { "Line",        "#E3DFD6", "#4D4840" },
            { "Canvas",      "#FAF9F5", "#292724" },
            { "Paper",       "#FFFEFA", "#322F2B" },
            { "Clay",        "#B4502F", "#E49977" },
            { "OnClay",      "#FFFFFF", "#301D14" },
            { "Side",        "#F0EEE7", "#23211F" },
            { "Navigation",  "#504B43", "#E8E4DB" },
            { "SideLine",    "#DAD6CC", "#4D4840" },
            { "Dim",         "#706A62", "#B6ADA1" },
            { "Hover",       "#E9E6DE", "#37332F" },
            { "Shade",       "#534739", "#FFEBD9" },
            { "Selection",   "#F0DACB", "#54392C" },
            { "SelectedInk", "#843A21", "#FFCEAF" },
            { "FocusRing",   "#CE7853", "#E6A88B" },
            { "Segment",     "#F2EFE9", "#282622" },
            { "Hairline",    "#DEB7A3", "#88543C" },
            { "FieldLine",   "#D7D0C7", "#655E54" },
            { "Track",       "#928D84", "#938B81" },
            { "Thumb",       "#FFFFFF", "#292724" },
            { "HeroActive",  "#F4E6D9", "#49372D" },
            { "HeroOff",     "#EFECE4", "#3B3731" },
            { "HeroFocus",   "#EDE9E2", "#36312D" },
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
            { "Halo",        "#46E58A51", "#48CE6D36" },
            { "Wash",        "#6FFADAAD", "#40955635" },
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

        private static ImageBrush LoadTide(Window window, bool dark)
        {
            try
            {
                string name = dark ? "tide-night.png" : "tide.png";
                var result = new ImageBrush(PanelMotion.Decode(Path.Combine((string)window.Resources["ArtPath"], name)));
                result.Stretch = Stretch.Fill;
                result.Freeze();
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
                brush.Freeze();
                window.Resources[Colors[i, 0]] = brush;
            }
            res["Solid"] = solid;
            res["GlassOpacity"] = solid ? 0.0 : 1.0;
            res["Rim"] = solid ? res["FieldLine"] : dark
                ? Gradient(.65, 1, "#86FFE7D1", "#28FFEADB", "#10000000", "#10FFF8EE", "#58FFDCBF")
                : Gradient(.65, 1, "#FFFFFFFF", "#F7FFFFFF", "#66D4BFAF", "#5ACAB29D", "#F9FFFFFF");
            res["Frost"] = solid ? res["Paper"] : dark
                ? Gradient(.36, 1, "#E6403C37", "#DE35312D", "#C2332F2C")
                : Gradient(.36, 1, "#E6FFFEFB", "#B7FFFEFA", "#88FFFDF9");
            res["Sidebar"] = solid ? res["Side"] : dark
                ? Gradient(.58, 1, "#D036312E", "#BD252321", "#AC302923")
                : Gradient(.58, 1, "#E8FCFBF6", "#C7F5F1EB", "#94FAF4EB");
            res["DialogGlass"] = solid ? res["Paper"] : dark
                ? Gradient(.28, 1, "#FC413933", "#F034302D") : Gradient(.28, 1, "#FAFFFEFB", "#F2FCF9F2");
            res["PillGlass"] = solid ? res["Selection"] : dark
                ? Gradient(.16, 1, "#BA945E44", "#E054392C", "#CB70452F")
                : Gradient(.16, 1, "#EDFFE8D6", "#DCF0CEB9", "#DCFFE2CD");
            res["SwitchGlass"] = solid ? res["Thumb"] : dark
                ? Gradient(.16, 1, "#B2FFE5CD", "#1AF9CBD5", "#24FFDDB3", "#95FFF3DD")
                : Gradient(.16, 1, "#E5FFFFFF", "#36FFFFFF", "#26FFF8F0", "#ACFFFFFF");
            res["ButtonGlass"] = solid ? res["Paper"] : dark
                ? Gradient(.17, 1, "#F5544C44", "#D8393531", "#C4463D36")
                : Gradient(.17, 1, "#FCFFFFFF", "#DDFFFDF8", "#CBFFFBF4");
            res["ClayGlass"] = solid ? res["Clay"] : dark
                ? Gradient(.10, 1, "#FFFFCDAC", "#FFE49977", "#FFE49977", "#FFF2AF88")
                : Gradient(.10, 1, "#FFD2774E", "#FFB4502F", "#FFAD4829", "#FFC5653D");
            res["ClayEdge"] = dark
                ? Gradient(.28, 1, "#FFFFE9D8", "#E1FABD9A", "#C4CF805E", "#FFEFBE9F")
                : Gradient(.28, 1, "#FFF7CDB0", "#EAC2653F", "#F69B3B1E", "#E5CD7653");
            res["Tide"] = solid ? Brushes.Transparent : (Brush)LoadTide(window, dark) ?? Brushes.Transparent;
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
