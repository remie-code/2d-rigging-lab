using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

// Windows-only test helper. Never activate a window, move the pointer, or send global input.
public static class PreviewWindow
{
    struct Point { public int x, y; }
    struct Rect { public int left, top, right, bottom; }
    [StructLayout(LayoutKind.Sequential)]
    struct UnicodeString { public ushort length, capacity; public IntPtr buffer; }
    delegate bool Callback(IntPtr window, IntPtr arg);
    [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr process, int kind, IntPtr data, int size, out int bytes);
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CommandLineToArgvW(string text, out int count);
    [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr buffer);
    [DllImport("user32.dll")] static extern bool EnumWindows(Callback callback, IntPtr arg);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint owner);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder buffer, int size);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr window, out Rect bounds);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr window, ref Point point);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] static extern IntPtr GetWindowDpiAwarenessContext(IntPtr window);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool PostMessage(IntPtr window, uint msg, IntPtr keys, IntPtr point);

    static void Require(bool success, string message)
    {
        if (!success) throw new InvalidOperationException(message);
    }

    public static void VerifyBuild(string executable)
    {
        var data = Path.Combine(Path.GetDirectoryName(executable), "Stage3D_Data");
        VerifyIsolation(File.ReadAllLines(Path.Combine(data, "app.info")),
            File.ReadAllBytes(Path.Combine(data, "Plugins", "x86_64", "StageSpout.dll")));
    }

    public static void VerifyIsolation(string[] info, byte[] bytes)
    {
        Require(info.SequenceEqual(new[] { "RiggingLab", "Stage3D-isolated" }),
            "Expected isolated Unity product");
        var dll = Encoding.Latin1.GetString(bytes);
        Require(dll.Contains("RiggingLabPhase2SenderList\0") && dll.Contains("RiggingLabPhase2Active\0") &&
            !dll.Contains("SpoutSenderNames\0") && !dll.Contains("ActiveSenderName\0"), "Expected isolated plugin");
    }

    // Read only the pinned child's launch arguments. Do not inspect its environment.
    static string CommandLine(IntPtr process)
    {
        const int kind = 60; // ProcessCommandLineInformation
        const int size = 65536 + 16;
        IntPtr data = Marshal.AllocHGlobal(size);
        try
        {
            Require(NtQueryInformationProcess(process, kind, data, size, out int used) == 0, "Cannot verify launch arguments");
            var value = Marshal.PtrToStructure<UnicodeString>(data);
            long offset = value.buffer.ToInt64() - data.ToInt64();
            Require(offset >= Marshal.SizeOf<UnicodeString>() && used <= size && offset + value.length <= used &&
                value.length % 2 == 0, "Invalid launch arguments");
            return Marshal.PtrToStringUni(value.buffer, value.length / 2);
        }
        finally { Marshal.FreeHGlobal(data); }
    }

    public static bool MatchesSession(string commandLine, string session)
    {
        IntPtr args = CommandLineToArgvW(commandLine, out int count);
        Require(args != IntPtr.Zero, "Cannot parse launch arguments");
        try
        {
            string Arg(int i) => Marshal.PtrToStringUni(Marshal.ReadIntPtr(args, i * IntPtr.Size));
            var flags = Enumerable.Range(1, count - 1).Where(i => Arg(i) == "-stageSession").ToArray();
            return flags.Length == 1 && flags[0] + 1 < count && Arg(flags[0] + 1) == session;
        }
        finally { LocalFree(args); }
    }

    public static bool MatchesProcess(IntPtr process, string session) => MatchesSession(CommandLine(process), session);

    static bool Owned(IntPtr hwnd, int pid)
    {
        if (GetWindowThreadProcessId(hwnd, out uint owner) == 0 || owner != pid) return false;
        var name = new StringBuilder(128);
        return GetClassName(hwnd, name, name.Capacity) > 0 && name.ToString() == "UnityWndClass";
    }

    public static IntPtr Pack(int x, int y)
    {
        Require((short)x == x && (short)y == y, "Mouse coordinate overflow");
        return new IntPtr((y << 16) | (x & 65535));
    }

    public static object Run(int pid, string executable, string session, string action, int offsetX, int offsetY,
                             int dx, int dy, int notches)
    {
        using var process = Process.GetProcessById(pid);
        var handle = process.Handle;
        Require(!process.HasExited && string.Equals(process.MainModule.FileName, Path.GetFullPath(executable),
            StringComparison.OrdinalIgnoreCase), "Wrong executable");
        VerifyBuild(executable);
        Require(MatchesProcess(handle, session), "Wrong stage session");
        IntPtr window = IntPtr.Zero;
        int matches = 0;
        Require(EnumWindows((hwnd, _) => {
            if (Owned(hwnd, pid)) { window = hwnd; matches++; }
            return true;
        }, IntPtr.Zero) && matches == 1 && !process.HasExited, "Expected one Unity window for the child");

        var previous = SetThreadDpiAwarenessContext(GetWindowDpiAwarenessContext(window));
        Require(previous != IntPtr.Zero, "Cannot match child DPI");
        try
        {
            Require(GetClientRect(window, out Rect bounds), "Cannot read client size");
            int width = bounds.right, height = bounds.bottom;
            int x = width / 2 + offsetX, y = height / 2 + offsetY;
            bool visible = IsWindowVisible(window) && !IsIconic(window);
            if (action != "Drag") dx = dy = 0;
            if (action != "Wheel") notches = 0;
            void Deliver(uint msg, int keys, IntPtr point)
            {
                Require(!process.HasExited && Owned(window, pid) && IsWindowVisible(window) && !IsIconic(window),
                    "Preview is no longer available");
                Require(PostMessage(window, msg, new IntPtr(keys), point), "Window message rejected");
            }

            if (action != "Inspect")
            {
                bool Inside(int cx, int cy) => cx >= 0 && cx < width && cy >= 0 && cy < height;
                Require(visible && Inside(x, y) && Inside(x + dx, y + dy), "Gesture outside visible client");
                var start = Pack(x, y);
                var end = Pack(x + dx, y + dy);
                if (action == "Drag")
                {
                    Require(dx != 0 || dy != 0, "Empty drag");
                    Deliver(0x200, 0, start); // WM_MOUSEMOVE
                    Thread.Sleep(60);
                    Deliver(0x201, 1, start); // WM_LBUTTONDOWN
                    try
                    {
                        Thread.Sleep(60);
                        Deliver(0x200, 1, end);
                        Thread.Sleep(60);
                    }
                    finally { Deliver(0x202, 0, end); } // WM_LBUTTONUP
                }
                else
                {
                    var screen = new Point { x = x, y = y };
                    Require(action == "Wheel" && notches != 0 && ClientToScreen(window, ref screen), "Invalid wheel");
                    var position = Pack(screen.x, screen.y);
                    Deliver(0x200, 0, start);
                    Thread.Sleep(60);
                    Deliver(0x20a, (120 * notches) << 16, position); // WM_MOUSEWHEEL uses screen coordinates
                }
                Require(GetClientRect(window, out Rect final) && final.right == width && final.bottom == height,
                    "Preview resized during gesture");
            }
            return new { action, playerProcessId = pid, visible, clientWidth = width, clientHeight = height,
                         x, y, deltaX = dx, deltaY = dy, notches };
        }
        finally { SetThreadDpiAwarenessContext(previous); }
    }
}
