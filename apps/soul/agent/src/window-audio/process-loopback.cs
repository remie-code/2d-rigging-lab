using System;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Threading;

// Windows WASAPI process loopback. Format and activation parameters follow the
// Windows Application Loopback Audio sample (virtual process device, include tree).
public static class ChappyProcessLoopback
{
    private const uint SampleRate = 44100;
    private const int FrameBytes = 4;
    private const uint Silent = 2;
    private const uint TimestampError = 4;

    [StructLayout(LayoutKind.Sequential, Pack = 1)]
    private struct WaveFormat
    {
        public ushort Format, Channels;
        public uint Rate, BytesPerSecond;
        public ushort Align, Bits, ExtraSize;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Activation
    {
        public int Type, Pid, Mode;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Blob
    {
        public int Size;
        public IntPtr Data;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PropVariant
    {
        public ushort Type, Reserved1, Reserved2, Reserved3;
        public Blob Value;
    }

    [ComImport, Guid("41D949AB-9862-444A-80F6-C261334DA5EB"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IActivationHandler
    {
        void ActivateCompleted(IActivationOperation operation);
    }

    [ComImport, Guid("72A22D78-CDE4-431D-B8CC-843A71199B6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IActivationOperation
    {
        void GetActivateResult(out int result, [MarshalAs(UnmanagedType.IUnknown)] out object client);
    }

    [ComImport, Guid("94EA2B94-E9CC-49E0-C0FF-EE64CA8F5B90"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IAgileObject {}

    [ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioClient
    {
        void Initialize(int shareMode, uint flags, long duration, long periodicity, ref WaveFormat format, IntPtr session);
        void GetBufferSize(out uint frames);
        void GetStreamLatency(out long latency);
        void GetCurrentPadding(out uint frames);
        void IsFormatSupported(int shareMode, ref WaveFormat format, out IntPtr closest);
        void GetMixFormat(out IntPtr format);
        void GetDevicePeriod(out long period, out long minimum);
        void Start();
        void Stop();
        void Reset();
        void SetEventHandle(IntPtr handle);
        void GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object service);
    }

    [ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioCaptureClient
    {
        void GetBuffer(out IntPtr data, out uint frames, out uint flags, out ulong devicePosition, out ulong qpc100ns);
        void ReleaseBuffer(uint frames);
        void GetNextPacketSize(out uint frames);
    }

    [DllImport("Mmdevapi.dll", CharSet = CharSet.Unicode)]
    private static extern int ActivateAudioInterfaceAsync(
        string device, ref Guid iid, ref PropVariant parameters,
        IActivationHandler handler, out IActivationOperation operation);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr window, out uint owner);

    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    public sealed class ActivationHandler : IActivationHandler, IAgileObject
    {
        public readonly ManualResetEvent Done = new ManualResetEvent(false);
        public object Client;
        public Exception Error;

        public void ActivateCompleted(IActivationOperation operation)
        {
            try
            {
                int result;
                operation.GetActivateResult(out result, out Client);
                Marshal.ThrowExceptionForHR(result);
            }
            catch (Exception error)
            {
                Error = error;
            }
            finally
            {
                Done.Set();
            }
        }
    }

    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr window);

    private static bool OwnsWindow(Process target, IntPtr window)
    {
        uint owner;
        // Run holds the already-validated process instance open during this check.
        return !target.HasExited && IsWindowVisible(window) &&
            GetWindowThreadProcessId(window, out owner) != 0 && owner == target.Id;
    }

    private static IAudioClient Activate(int pid)
    {
        var handler = new ActivationHandler();
        var setup = new Activation { Type = 1, Pid = pid, Mode = 0 };
        var variant = new PropVariant { Type = 65 };
        variant.Value.Size = Marshal.SizeOf(setup);
        variant.Value.Data = Marshal.AllocHGlobal(variant.Value.Size);
        IActivationOperation operation = null;
        try
        {
            Marshal.StructureToPtr(setup, variant.Value.Data, false);
            Guid iid = typeof(IAudioClient).GUID;
            Marshal.ThrowExceptionForHR(ActivateAudioInterfaceAsync(
                "VAD\\Process_Loopback", ref iid, ref variant, handler, out operation));
            if (!handler.Done.WaitOne(5000)) throw new TimeoutException("Process loopback activation timed out");
            handler.Done.Dispose();
            if (handler.Error != null) throw handler.Error;
            return (IAudioClient)handler.Client;
        }
        finally
        {
            GC.KeepAlive(handler);
            GC.KeepAlive(operation);
            Marshal.FreeHGlobal(variant.Value.Data);
        }
    }

    public static void Run(int pid, long hwnd, long processStartedAt)
    {
        Process target;
        try { target = Process.GetProcessById(pid); }
        catch (ArgumentException) { Console.WriteLine("ENDED"); return; }

        using (target)
        {
            // Hold a process handle throughout activation and capture, and validate
            // the process instance before using the PID to start loopback.
            IntPtr processHandle;
            try { processHandle = target.Handle; }
            catch (InvalidOperationException) { Console.WriteLine("ENDED"); return; }
            var window = new IntPtr(hwnd);
            if (!OwnsWindow(target, window) || target.StartTime.ToFileTimeUtc() != processStartedAt)
            {
                Console.WriteLine("ENDED");
                return;
            }
            var client = Activate(pid);
            try
            {
                if (!OwnsWindow(target, window)) { Console.WriteLine("ENDED"); return; }
                Capture(client, target, window);
            }
            finally
            {
                Marshal.ReleaseComObject(client);
            }
        }
    }

    private static void Capture(IAudioClient client, Process target, IntPtr window)
    {
        var format = new WaveFormat {
            Format = 1, Channels = 2, Rate = SampleRate,
            BytesPerSecond = SampleRate * FrameBytes, Align = FrameBytes, Bits = 16
        };
        const uint loopback = 0x00020000;
        const uint eventCallback = 0x00040000;
        const uint autoConvertPcm = 0x80000000;
        client.Initialize(0, loopback | eventCallback | autoConvertPcm, 0, 0, ref format, IntPtr.Zero);
        Guid captureIid = typeof(IAudioCaptureClient).GUID;
        object service;
        client.GetService(ref captureIid, out service);
        var capture = (IAudioCaptureClient)service;
        try
        {
            using (var ready = new AutoResetEvent(false))
            {
                client.SetEventHandle(ready.SafeWaitHandle.DangerousGetHandle());
                client.Start();
                try
                {
                    Console.WriteLine("READY");
                    double lastEnd = 0;
                    while (OwnsWindow(target, window))
                    {
                        ready.WaitOne(100);
                        uint frames;
                        capture.GetNextPacketSize(out frames);
                        while (frames != 0 && OwnsWindow(target, window))
                        {
                            IntPtr data;
                            uint flags;
                            ulong devicePosition, qpc100ns;
                            capture.GetBuffer(out data, out frames, out flags, out devicePosition, out qpc100ns);
                            if (frames == 0) break;
                            byte[] pcm = new byte[checked((int)frames * FrameBytes)];
                            try
                            {
                                if ((flags & Silent) == 0) Marshal.Copy(data, pcm, 0, pcm.Length);
                            }
                            finally
                            {
                                capture.ReleaseBuffer(frames);
                            }
                            double duration = (double)frames * 1000 / SampleRate;
                            double start = (flags & TimestampError) != 0 || qpc100ns == 0
                                ? (double)Stopwatch.GetTimestamp() * 1000 / Stopwatch.Frequency - duration
                                : qpc100ns / 10000.0;
                            start = Math.Max(lastEnd, start);
                            lastEnd = start + duration;
                            string packet = "PCM " + start.ToString("R", CultureInfo.InvariantCulture) +
                                " " + Convert.ToBase64String(pcm);
                            if (!OwnsWindow(target, window))
                            {
                                Console.WriteLine("ENDED");
                                return;
                            }
                            Console.WriteLine(packet);
                            capture.GetNextPacketSize(out frames);
                        }
                    }
                    Console.WriteLine("ENDED");
                }
                finally
                {
                    client.Stop();
                }
            }
        }
        finally
        {
            Marshal.ReleaseComObject(capture);
        }
    }
}
