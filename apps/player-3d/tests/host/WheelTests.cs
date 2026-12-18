using System;
using System.Collections.Generic;
using System.Reflection;
using System.Runtime.InteropServices;
using RiggingLab.Stage3D.Contract;
using RiggingLab.Stage3D.Runtime;

namespace RiggingLab.Stage3D.Runtime
{
    static class StageWindow
    {
        public static IntPtr Child;
        public static IntPtr Find() => Child;
    }
}

static class WheelTests
{
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateWindowEx(
        int ex, string name, string caption, uint style, int x, int y, int w, int h, IntPtr parent,
        IntPtr menu, IntPtr instance, IntPtr arg);
    [DllImport("user32.dll")] static extern bool DestroyWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr hwnd, uint msg, IntPtr keys, IntPtr xy);
    static void Check(bool value, string reason) { if (!value) throw new Exception(reason); }
    static IntPtr Hidden() => CreateWindowEx(0x08000080, "STATIC", "", 0x80000000, -600, -900, 540, 800,
        IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero); // WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_POPUP

    static void Main()
    {
        var frame = new StageFrame(1080, 1080, 1920);
        var view = new StageView(1, 0, 0);
        IntPtr first = Hidden(), other = Hidden();
        try
        {
            Check(first != IntPtr.Zero && other != IntPtr.Zero && !IsWindowVisible(first) && !IsWindowVisible(other),
                "Expected two private hidden windows");
            StageWindow.Child = first;
            using var wheel = new StageWheel();
            Check(wheel.Active, "Native handler was not installed");
            GC.Collect();
            var xy = new IntPtr((-500 << 16) | (-330 & 65535));
            SendMessage(first, 0x020a, new IntPtr(120 << 16), xy);
            Check(!wheel.Apply(frame, ref view), "Hidden window accepted input");

            // Feed captured client coordinates without displaying or activating a desktop window.
            var field = typeof(StageWheel).GetField("events", BindingFlags.NonPublic | BindingFlags.Instance);
            var queue = (Queue<(int, int, int, int, int)>)field.GetValue(wheel);
            queue.Enqueue((0, 400, 540, 800, 120));
            Check(!wheel.Apply(frame, ref view), "Letterbox margin changed the view");
            queue.Enqueue((286, 388, 540, 800, 60));
            queue.Enqueue((286, 388, 540, 800, 60));
            Check(wheel.Apply(frame, ref view) && Math.Abs(view.zoomScale - 1.1f) < .00001 &&
                Math.Abs(view.pan.x + 3.84f) < .001 && Math.Abs(view.pan.y - 2.88f) < .001, "Partial wheel deltas");
            Check(!wheel.Apply(frame, ref view), "Wheel event repeated");
            queue.Enqueue((286, 388, 540, 800, -120));
            Check(wheel.Apply(frame, ref view) && Math.Abs(view.zoomScale - 1) < .00001, "Reverse direction");
            queue.Enqueue((270, 400, 540, 800, 120));
            SendMessage(other, 0x0018, IntPtr.Zero, IntPtr.Zero);
            Check(queue.Count == 1, "Wrong window consumed pending input");
            SendMessage(first, 0x0018, IntPtr.Zero, IntPtr.Zero);
            Check(!wheel.Apply(frame, ref view), "Hiding retained pending input");
            wheel.Dispose();
            Check(!wheel.Active, "Explicit release");
            using var second = new StageWheel();
            Check(second.Active && DestroyWindow(first), "Reattach or destroy failed");
            first = IntPtr.Zero;
            Check(!second.Active, "Destroy did not detach");
        }
        finally
        {
            if (first != IntPtr.Zero) DestroyWindow(first);
            if (other != IntPtr.Zero) DestroyWindow(other);
        }
        Console.WriteLine("PASS wheel visibility, ownership, margins, partial deltas, single delivery and teardown");
    }
}
