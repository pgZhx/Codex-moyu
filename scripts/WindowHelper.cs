using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;

namespace CodexMoyu
{
    public class WindowToken
    {
        public string hwnd { get; set; }
        public int pid { get; set; }
        public string path { get; set; }
        public string startedAt { get; set; }
        public bool isForeground { get; set; }
        public bool isMinimized { get; set; }
        public string application { get; set; }
    }

    public static class WindowHelper
    {
        private delegate bool EnumProc(IntPtr hwnd, IntPtr parameter);
        [DllImport("user32.dll")] private static extern bool EnumWindows(EnumProc callback, IntPtr parameter);
        [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
        [DllImport("user32.dll")] private static extern bool IsWindow(IntPtr hwnd);
        [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
        [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hwnd);
        [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr hwnd, uint command);
        [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
        [DllImport("user32.dll")] private static extern bool ShowWindowAsync(IntPtr hwnd, int command);
        [DllImport("user32.dll")] private static extern bool BringWindowToTop(IntPtr hwnd);
        [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hwnd);
        [DllImport("user32.dll")] private static extern bool AttachThreadInput(uint from, uint to, bool attach);
        [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
        [DllImport("user32.dll")] private static extern bool FlashWindowEx(ref FlashInfo info);

        [StructLayout(LayoutKind.Sequential)]
        private struct FlashInfo
        {
            public uint size;
            public IntPtr hwnd;
            public uint flags;
            public uint count;
            public uint timeout;
        }

        private static bool MainWindow(IntPtr hwnd)
        {
            return hwnd != IntPtr.Zero && IsWindow(hwnd) && IsWindowVisible(hwnd)
                && GetAncestor(hwnd, 2) == hwnd && GetWindow(hwnd, 4) == IntPtr.Zero;
        }

        private static WindowToken ReadWindow(IntPtr hwnd, bool edge = false, bool antigravity = false)
        {
            if (!MainWindow(hwnd)) throw new InvalidOperationException("window-unavailable");
            uint pid;
            GetWindowThreadProcessId(hwnd, out pid);
            using (Process process = Process.GetProcessById(checked((int)pid)))
            {
                string path = process.MainModule.FileName;
                bool packaged = Regex.IsMatch(path, @"\\WindowsApps\\OpenAI\.Codex_[^\\]+\\app\\(?:ChatGPT|Codex)\.exe$", RegexOptions.IgnoreCase);
                bool standalone = path.IndexOf("\\WindowsApps\\", StringComparison.OrdinalIgnoreCase) < 0
                    && path.IndexOf("\\resources\\", StringComparison.OrdinalIgnoreCase) < 0
                    && string.Equals(System.IO.Path.GetFileName(path), "Codex.exe", StringComparison.OrdinalIgnoreCase)
                    && process.MainWindowHandle == hwnd;
                bool isEdge = string.Equals(System.IO.Path.GetFileName(path), "msedge.exe", StringComparison.OrdinalIgnoreCase);
                bool isAntigravity = string.Equals(System.IO.Path.GetFileName(path), "Antigravity.exe", StringComparison.OrdinalIgnoreCase)
                    && string.Equals(process.MainModule.FileVersionInfo.ProductName, "Antigravity", StringComparison.OrdinalIgnoreCase);
                if (edge ? !isEdge : antigravity ? !isAntigravity : (!packaged && !standalone)) throw new InvalidOperationException("unexpected-application");
                return new WindowToken {
                    application = edge ? "edge" : antigravity ? "antigravity" : "codex",
                    hwnd = hwnd.ToInt64().ToString(CultureInfo.InvariantCulture), pid = (int)pid,
                    path = path, startedAt = process.StartTime.ToUniversalTime().ToString("o", CultureInfo.InvariantCulture),
                    isForeground = GetForegroundWindow() == hwnd, isMinimized = IsIconic(hwnd)
                };
            }
        }

        private static IntPtr Validate(WindowToken token, bool edge = false)
        {
            long value;
            if (token == null || token.pid <= 0 || !long.TryParse(token.hwnd, NumberStyles.None, CultureInfo.InvariantCulture, out value) || value <= 0)
                throw new InvalidOperationException("invalid-token");
            IntPtr hwnd = new IntPtr(value);
            WindowToken actual = ReadWindow(hwnd, edge, token.application == "antigravity");
            if (actual.pid != token.pid || !string.Equals(actual.path, token.path, StringComparison.OrdinalIgnoreCase)
                || !string.Equals(actual.startedAt, token.startedAt, StringComparison.Ordinal))
                throw new InvalidOperationException("window-identity-changed");
            return hwnd;
        }

        private static WindowToken[] FindWindows(int edgePid, bool antigravity)
        {
            List<WindowToken> windows = new List<WindowToken>();
            EnumProc callback = delegate(IntPtr hwnd, IntPtr parameter) {
                if (MainWindow(hwnd))
                {
                    uint owner;
                    GetWindowThreadProcessId(hwnd, out owner);
                    if (edgePid != 0 && owner != edgePid) return true;
                    try { windows.Add(ReadWindow(hwnd, edgePid != 0, antigravity)); }
                    catch (InvalidOperationException) { }
                    catch (ArgumentException) { }
                    catch (System.ComponentModel.Win32Exception) { }
                }
                return true;
            };
            if (!EnumWindows(callback, IntPtr.Zero)) throw new InvalidOperationException("enumeration-failed");
            GC.KeepAlive(callback);
            return windows.ToArray();
        }

        private static object Discover(int edgePid = 0, bool antigravity = false)
        {
            WindowToken[] windows = FindWindows(edgePid, antigravity);
            IntPtr foreground = GetForegroundWindow();
            uint owner;
            GetWindowThreadProcessId(foreground, out owner);
            return new { foregroundHwnd = foreground.ToInt64().ToString(CultureInfo.InvariantCulture),
                foregroundOwned = edgePid > 0 && owner == edgePid, windows = windows };
        }

        // A single native round trip for up to eight sites. Issue every minimize
        // request first so a busy renderer cannot delay the other windows.
        private static object HideEdge(int pid)
        {
            WindowToken[] windows = FindWindows(pid, false);
            uint owner;
            GetWindowThreadProcessId(GetForegroundWindow(), out owner);
            bool foreground = owner == pid;
            foreach (WindowToken window in windows)
            {
                try
                {
                    IntPtr hwnd = Validate(window, true);
                    if (GetForegroundWindow() == hwnd) foreground = true;
                    if (!IsIconic(hwnd)) ShowWindowAsync(hwnd, 6);
                }
                catch (InvalidOperationException) { }
                catch (ArgumentException) { }
                catch (System.ComponentModel.Win32Exception) { }
            }
            Stopwatch clock = Stopwatch.StartNew();
            bool ok;
            do
            {
                ok = true;
                foreach (WindowToken window in FindWindows(pid, false))
                    if (!window.isMinimized) { ok = false; break; }
                if (!ok) Thread.Sleep(20);
            } while (!ok && clock.ElapsedMilliseconds < 650);
            return new { ok = ok, wasForeground = foreground, count = windows.Length };
        }

        private static void RequestFocus(WindowToken token, bool edge = false)
        {
            IntPtr hwnd = Validate(token, edge);
            BringWindowToTop(hwnd);
            SetForegroundWindow(hwnd);
        }

        private static bool WaitForFocus(WindowToken token, int milliseconds, bool edge = false)
        {
            Stopwatch timer = Stopwatch.StartNew();
            do
            {
                IntPtr hwnd = Validate(token, edge);
                if (GetForegroundWindow() == hwnd && !IsIconic(hwnd)) return true;
                Thread.Sleep(20);
            } while (timer.ElapsedMilliseconds < milliseconds);
            return false;
        }

        private static object Focus(WindowToken token, bool edge = false)
        {
            IntPtr hwnd = Validate(token, edge);
            if (IsIconic(hwnd)) ShowWindowAsync(hwnd, 9);
            RequestFocus(token, edge);
            if (!WaitForFocus(token, 150, edge))
            {
                uint current = GetCurrentThreadId();
                uint ignored;
                uint foreground = GetWindowThreadProcessId(GetForegroundWindow(), out ignored);
                uint target = GetWindowThreadProcessId(Validate(token, edge), out ignored);
                bool joinedForeground = false;
                bool joinedTarget = false;
                try
                {
                    if (foreground != 0 && foreground != current) joinedForeground = AttachThreadInput(current, foreground, true);
                    if (target != 0 && target != current && target != foreground) joinedTarget = AttachThreadInput(current, target, true);
                    RequestFocus(token, edge);
                }
                finally
                {
                    if (joinedTarget) AttachThreadInput(current, target, false);
                    if (joinedForeground) AttachThreadInput(current, foreground, false);
                }
                WaitForFocus(token, 400, edge);
            }
            hwnd = Validate(token, edge);
            bool ok = GetForegroundWindow() == hwnd && !IsIconic(hwnd);
            if (!ok)
            {
                FlashInfo flash = new FlashInfo { size = (uint)Marshal.SizeOf(typeof(FlashInfo)), hwnd = hwnd, flags = 2, count = 3 };
                FlashWindowEx(ref flash);
            }
            return new { ok = ok, hwnd = token.hwnd, reason = ok ? "focused" : "windows-focus-denied" };
        }

        public static int Main(string[] args)
        {
            Console.InputEncoding = new UTF8Encoding(false);
            Console.OutputEncoding = new UTF8Encoding(false);
            JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 65536 };
            try
            {
                string action = args.Length == 0 ? "Discover" : args[0];
                bool edge = action.EndsWith("Edge", StringComparison.Ordinal);
                object result;
                if (action == "Discover") result = Discover();
                else if (action == "DiscoverAntigravity") result = Discover(0, true);
                else if (action == "DiscoverEdge" || action == "HideEdge")
                {
                    Dictionary<string, int> input = json.Deserialize<Dictionary<string, int>>(Console.In.ReadToEnd());
                    if (input["pid"] <= 0) throw new InvalidOperationException("invalid-pid");
                    result = action == "HideEdge" ? HideEdge(input["pid"]) : Discover(input["pid"]);
                }
                else if (action == "InspectPort")
                {
                    Dictionary<string, int> input = json.Deserialize<Dictionary<string, int>>(Console.In.ReadToEnd());
                    int port = input["port"];
                    if (port < 1 || port > 65535) throw new InvalidOperationException("invalid-port");
                    List<string> addresses = new List<string>();
                    bool loopbackOnly = true;
                    foreach (System.Net.IPEndPoint endpoint in System.Net.NetworkInformation.IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners())
                    {
                        if (endpoint.Port != port) continue;
                        addresses.Add(endpoint.Address.ToString());
                        if (!System.Net.IPAddress.IsLoopback(endpoint.Address)) loopbackOnly = false;
                    }
                    result = new { ok = addresses.Count > 0 && loopbackOnly, addresses = addresses.ToArray() };
                }
                else if (action == "Inspect" || action == "Focus" || action == "InspectEdge" || action == "FocusEdge" || action == "MinimizeEdge")
                {
                    string input = Console.In.ReadToEnd();
                    if (input.Length > 65536) throw new InvalidOperationException("invalid-token");
                    WindowToken token = json.Deserialize<WindowToken>(input);
                    IntPtr hwnd = Validate(token, edge);
                    if (action == "MinimizeEdge")
                    {
                        ShowWindowAsync(hwnd, 6);
                        Stopwatch timer = Stopwatch.StartNew();
                        while (!IsIconic(Validate(token, true)) && timer.ElapsedMilliseconds < 500) Thread.Sleep(20);
                        result = new { ok = IsIconic(hwnd), hwnd = token.hwnd, isMinimized = IsIconic(hwnd) };
                    }
                    else result = action.StartsWith("Focus", StringComparison.Ordinal) ? Focus(token, edge) : new { ok = true, hwnd = token.hwnd, isForeground = GetForegroundWindow() == hwnd, isMinimized = IsIconic(hwnd) };
                }
                else throw new InvalidOperationException("invalid-action");
                Console.Out.WriteLine(json.Serialize(result));
                return 0;
            }
            catch (Exception)
            {
                Console.Error.WriteLine("{\"ok\":false,\"reason\":\"window-validation-or-operation-failed\"}");
                return 1;
            }
        }
    }
}
