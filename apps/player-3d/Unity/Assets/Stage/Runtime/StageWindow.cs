#if STAGE_HOST
using System;
using System.Runtime.InteropServices;
using System.Text;
using UnityEngine;

namespace RiggingLab.Stage3D.Runtime
{
    sealed class StageWindow
    {
        delegate bool WindowCallback(IntPtr hwnd, IntPtr param);
        [DllImport("user32.dll")] static extern bool EnumWindows(WindowCallback callback, IntPtr param);
        [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder result, int length);
        [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hwnd, int command);
        [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
        [DllImport("kernel32.dll")] static extern uint GetCurrentProcessId();

        public bool Visible { get; private set; }

        public void SetVisible(bool visible)
        {
            if (Application.isBatchMode)
            {
                if (visible) throw new InvalidOperationException("Preview requires windowed mode");
                return;
            }

            var target = Find();
            if (target == IntPtr.Zero) throw new InvalidOperationException("Stage preview window missing");
            ShowWindow(target, visible ? 4 : 0); // SW_SHOWNOACTIVATE / SW_HIDE
            Visible = IsWindowVisible(target);
            if (Visible != visible) throw new InvalidOperationException("Preview visibility did not change");
        }

        public static IntPtr Find()
        {
            // A hidden preview no longer has a Process.MainWindowHandle. Only operate
            // on this player's Unity window, even if a different Stage has focus.
            var target = IntPtr.Zero;
            uint ownPid = GetCurrentProcessId();
            var name = new StringBuilder(128);
            EnumWindows((hwnd, _) =>
            {
                GetWindowThreadProcessId(hwnd, out uint pid);
                if (pid != ownPid || GetClassName(hwnd, name, name.Capacity) == 0 ||
                    name.ToString() != "UnityWndClass") return true;
                target = hwnd;
                return false;
            }, IntPtr.Zero);
            return target;
        }
    }
}
#endif
