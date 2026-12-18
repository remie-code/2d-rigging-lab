#if STAGE_HOST
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using RiggingLab.Stage3D.Contract;
using UnityEngine;

namespace RiggingLab.Stage3D.Runtime
{
    // A preview can be visible without being the foreground window. Use the wheel
    // message's position at delivery, independent of focus and later cursor movement.
    sealed class StageWheel : IDisposable
    {
        struct Point { public int x, y; }
        struct Bounds { public int left, top, right, bottom; }
        delegate IntPtr Procedure(IntPtr window, uint message, IntPtr keys, IntPtr position, UIntPtr id, UIntPtr data);
        [DllImport("comctl32.dll")] static extern bool SetWindowSubclass(IntPtr window, Procedure handler, UIntPtr id, UIntPtr data);
        [DllImport("comctl32.dll")] static extern bool RemoveWindowSubclass(IntPtr window, Procedure handler, UIntPtr id);
        [DllImport("comctl32.dll")] static extern IntPtr DefSubclassProc(IntPtr window, uint message, IntPtr keys, IntPtr position);
        [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr window, ref Point point);
        [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr window, out Bounds bounds);
        [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
        [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);

        // SetWindowSubclass requires the owning UI thread. Keep the delegate rooted
        // even if the OS destroys the window before Unity disposes its component.
        static readonly Procedure Handler = Receive;
        static readonly UIntPtr Id = new UIntPtr(1);
        static StageWheel current;
        readonly IntPtr window;
        readonly Queue<(int x, int y, int w, int h, int delta)> events = new();
        public bool Active => current == this;

        public StageWheel()
        {
            try
            {
                window = StageWindow.Find();
                if (window != IntPtr.Zero && current == null && SetWindowSubclass(window, Handler, Id, UIntPtr.Zero))
                {
                    current = this;
                    return;
                }
            }
            catch (Exception e) { Debug.LogWarning(e.Message); }
            Debug.LogWarning("[Stage3D] Using IMGUI wheel fallback");
        }

        static IntPtr Receive(IntPtr hwnd, uint message, IntPtr keys, IntPtr pos, UIntPtr id, UIntPtr data)
        {
            try
            {
                var owner = current;
                if (owner != null && owner.window == hwnd && id == Id)
                {
                    if (message == 0x0082) owner.Dispose(); // WM_NCDESTROY
                    if (message == 0x0018 && keys == IntPtr.Zero) owner.events.Clear(); // WM_SHOWWINDOW
                    if (message == 0x020a && IsWindowVisible(hwnd) && !IsIconic(hwnd)) // WM_MOUSEWHEEL
                    {
                        int delta = unchecked((short)(keys.ToInt64() >> 16));
                        var p = new Point { x = unchecked((short)pos.ToInt64()), y = unchecked((short)(pos.ToInt64() >> 16)) };
                        if (delta != 0 && ScreenToClient(hwnd, ref p) && GetClientRect(hwnd, out var size) &&
                            p.x >= 0 && p.x < size.right && p.y >= 0 && p.y < size.bottom)
                        {
                            owner.events.Enqueue((p.x, p.y, size.right, size.bottom, delta));
                            return IntPtr.Zero;
                        }
                    }
                }
                return DefSubclassProc(hwnd, message, keys, pos);
            }
            catch (Exception) { return IntPtr.Zero; } // Never unwind into user32.
        }

        public bool Apply(StageFrame frame, ref StageView view)
        {
            bool changed = false;
            while (events.Count != 0)
            {
                var (x, y, width, height, delta) = events.Dequeue();
                var rect = frame.Contain(width, height);
                var pointer = new Vector2(x, y);
                if (!rect.Contains(pointer)) continue;
                var anchor = (pointer - rect.center) * (frame.logicalHeight / rect.height);
                view.ZoomAt(anchor, view.zoomScale * Mathf.Pow(1.1f, delta / 120f));
                changed = true;
            }
            return changed;
        }

        public void Dispose()
        {
            if (!Active) return;
            current = null;
            events.Clear();
            if (!RemoveWindowSubclass(window, Handler, Id)) Debug.LogWarning("[Stage3D] Wheel handler already detached");
        }
    }
}
#endif
