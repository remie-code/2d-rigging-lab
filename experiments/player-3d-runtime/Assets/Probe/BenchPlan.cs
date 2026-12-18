using System;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;

// No Unity or Spout dependency. Used only by the separate benchmark scene.
internal sealed class BenchPlan
{
    public const string Sender = "RiggingLab-Pendulum-Probe";
    public readonly string Id, Mode;
    public readonly int Seconds;
    public readonly uint Base;
    readonly int offAt = int.MaxValue, resumeAt = int.MaxValue;

    public BenchPlan(string[] args)
    {
        string Get(string key, string fallback = null)
        {
            int i = Array.IndexOf(args, key);
            if (i < 0 && fallback != null) return fallback;
            if (i < 0 || i + 1 >= args.Length || i != Array.LastIndexOf(args, key))
                throw new ArgumentException(key);
            return args[i + 1];
        }
        int Parse(string value) => int.Parse(value, NumberStyles.None, CultureInfo.InvariantCulture);
        Id = Get("-bench-id");
        if (Id.Length < 1 || Id.Length > 80) throw new ArgumentException("Invalid run ID");
        foreach (char c in Id)
            if (!(c >= '0' && c <= '9' || c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c == '-'))
                throw new ArgumentException("Invalid run ID");
        Mode = Get("-bench-mode");
        if (Mode != "off" && Mode != "plain" && Mode != "marked" && Mode != "still")
            throw new ArgumentException("-bench-mode off|plain|marked|still");
        Seconds = Parse(Get("-bench-seconds"));
        if (Seconds < 1 || Seconds > 1800) throw new ArgumentException("Duration out of range");
        Base = uint.Parse(Get("-bench-base", "0"), NumberStyles.None, CultureInfo.InvariantCulture);
        if (uint.MaxValue - Base < 120 * Seconds) throw new ArgumentException("Frame number would wrap");
        string cycle = Get("-bench-cycle", "");
        if (cycle == "") return;
        var times = cycle.Split(',');
        if (times.Length != 2 || Mode == "off") throw new ArgumentException("-bench-cycle off,on");
        offAt = Parse(times[0]);
        resumeAt = Parse(times[1]);
        if (offAt < 1 || offAt >= resumeAt || resumeAt >= Seconds)
            throw new ArgumentException("Invalid stop / restart times");
    }

    public bool Enabled(double seconds) =>
        Mode != "off" && seconds < Seconds && (seconds < offAt || seconds >= resumeAt);

    public static void Encode(uint frame, byte[] channels)
    {
        for (int bit = 0; bit < 32; bit++) channels[bit] = (byte)((frame >> bit) & 1);
    }
}

internal sealed class BenchLog : IDisposable
{
    [DllImport("kernel32.dll")] static extern bool QueryPerformanceCounter(out long value);
    [DllImport("kernel32.dll")] static extern bool QueryPerformanceFrequency(out long frequency);
    public static long Now => QueryPerformanceCounter(out long t) ? t : throw new InvalidOperationException("No QPC");
    readonly StreamWriter csv;
    readonly long frequency, start;
    long flushed;

    public BenchLog(string folder)
    {
        if (!QueryPerformanceFrequency(out frequency) || frequency <= 0)
            throw new InvalidOperationException("No QPC frequency");
        Directory.CreateDirectory(folder);
        if (File.Exists(Path.Combine(folder, "sender.png"))) throw new IOException("Run ID already in use");
        csv = new StreamWriter(new FileStream(Path.Combine(folder, "sender.csv"),
            FileMode.CreateNew, FileAccess.Write, FileShare.Read));
        csv.WriteLine("event,frame,qpc,frequency,elapsed,segment,sample,enabled");
        start = flushed = Now;
    }

    public double Elapsed => (Now - start) / (double)frequency;

    public void Write(string name, uint frame, long stamp, int segment, float sample, bool enabled)
    {
        double seconds = (stamp - start) / (double)frequency;
        csv.WriteLine(FormattableString.Invariant(
            $"{name},{frame},{stamp},{frequency},{seconds:F9},{segment},{sample:R},{(enabled ? 1 : 0)}"));
        if (name == "frame" && stamp - flushed < frequency) return;
        csv.Flush();
        flushed = stamp;
    }

    public void Dispose() => csv.Dispose();
}
