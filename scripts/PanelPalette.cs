using System;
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
            { "Backdrop",    "#6D292520", "#9C14100B" },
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
            bool dark = false;
            try
            {
                object value = Registry.GetValue(
                    @"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
                    "AppsUseLightTheme", 1);
                dark = value is int && (int)value == 0;
            }
            catch (System.Security.SecurityException) { }
            catch (UnauthorizedAccessException) { }
            catch (System.IO.IOException) { }
            Apply(window, dark);
        }

        internal static void Apply(Window window, bool dark)
        {
            if (Object.Equals(window.Resources["DarkTheme"], dark)) return;
            for (int i = 0; i < Colors.GetLength(0); ++i)
            {
                var brush = new SolidColorBrush((Color)ColorConverter.ConvertFromString(Colors[i, dark ? 2 : 1]));
                brush.Freeze();
                window.Resources[Colors[i, 0]] = brush;
            }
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
