using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Threading;
using Microsoft.Win32.SafeHandles;

// Launched with pwsh, outside either Player tree. Only the verified handles
// below are sampled. The process snapshot is for parent/child IDs alone.
public static class ReplayCpu
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct Entry
    {
        public uint size, usage, id;
        public UIntPtr heap;
        public uint module, threads, parent;
        public int priority;
        public uint flags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string name;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct Counters
    {
        public uint size, faults;
        public UIntPtr peakWorking, working, peakPaged, paged, peakNonPaged, nonPaged,
            pagefile, peakPagefile, privateBytes;
    }

    [DllImport("kernel32.dll")] static extern uint GetActiveProcessorCount(ushort group);
    [DllImport("kernel32.dll")] static extern SafeFileHandle CreateToolhelp32Snapshot(uint flags, uint pid);
    [DllImport("kernel32.dll")] static extern bool Process32FirstW(SafeFileHandle h, ref Entry entry);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool Process32NextW(SafeFileHandle h, ref Entry entry);
    [DllImport("kernel32.dll")] static extern SafeProcessHandle OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(SafeProcessHandle handle, uint ms);
    [DllImport("kernel32.dll")] static extern bool GetProcessTimes(SafeProcessHandle h, out long created,
        out long exited, out long kernel, out long user);
    [DllImport("psapi.dll")] static extern bool GetProcessMemoryInfo(SafeProcessHandle h, ref Counters data, uint size);

    static void Require(bool ok) { if (!ok) throw new InvalidOperationException(); }
    static double Clock() => Stopwatch.GetTimestamp() * (1000.0 / Stopwatch.Frequency);
    static void Until(double deadline)
    {
        double ms;
        while ((ms = deadline - Clock()) > 0) Thread.Sleep(Math.Max(1, (int)ms));
    }

    static string phase = "counter";

    static void CheckTrees(int[][] trees)
    {
        phase = "tree";
        using var h = CreateToolhelp32Snapshot(2, 0); // TH32CS_SNAPPROCESS
        var row = new Entry { size = (uint)Marshal.SizeOf<Entry>() };
        Require(!h.IsInvalid && Process32FirstW(h, ref row));
        var children = new Dictionary<int, List<int>>();
        do {
            int parent = (int)row.parent;
            if (!children.TryGetValue(parent, out var ids)) children[parent] = ids = new List<int>();
            ids.Add((int)row.id);
        } while (Process32NextW(h, ref row));
        Require(Marshal.GetLastWin32Error() == 18); // ERROR_NO_MORE_FILES
        foreach (var tree in trees) {
            var expected = new HashSet<int>(tree);
            var pending = new Queue<int>();
            pending.Enqueue(tree[0]);
            while (pending.Count != 0) {
                int id = pending.Dequeue();
                Require(expected.Remove(id));
                if (children.TryGetValue(id, out var ids)) foreach (int child in ids) pending.Enqueue(child);
            }
            Require(expected.Count == 0);
        }
    }

    sealed class Target : IDisposable
    {
        readonly SafeProcessHandle handle;
        readonly long creation;
        public Target(int id)
        {
            handle = OpenProcess(0x101000, false, id); // SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION
            Require(!handle.IsInvalid && WaitForSingleObject(handle, 0) == 258);
            Require(GetProcessTimes(handle, out creation, out _, out _, out _));
        }
        public long[] Read()
        {
            Require(GetProcessTimes(handle, out var birth, out var exit, out var kernel, out var user));
            var memory = new Counters { size = (uint)Marshal.SizeOf<Counters>() };
            Require(GetProcessMemoryInfo(handle, ref memory, memory.size));
            Require(birth == creation && exit == 0 && WaitForSingleObject(handle, 0) == 258);
            return new[] { kernel + user, (long)memory.privateBytes.ToUInt64() };
        }
        public void Dispose() => handle.Dispose();
    }

    static object Take(List<Target> targets)
    {
        phase = "counter";
        double before = Clock();
        var values = targets.Select(target => target.Read()).ToArray();
        return new { before, after = Clock(), values };
    }

    public static void Run()
    {
        CultureInfo.CurrentCulture = CultureInfo.InvariantCulture;
        var trees = JsonSerializer.Deserialize<int[][]>(Console.ReadLine());
        var targets = new List<Target>();
        try {
            foreach (int id in trees.SelectMany(t => t)) targets.Add(new Target(id));
            // The last entry measures the separate observer's own overhead.
            targets.Add(new Target(Environment.ProcessId));
            CheckTrees(trees);
            Take(targets);
            Until(Clock() + 1);
            phase = "sync";
            Console.WriteLine("ready");
            string line;
            while ((line = Console.ReadLine()) == "sync") Console.WriteLine(Clock().ToString("R"));
            if (line == null) return;
            var when = JsonSerializer.Deserialize<double[]>(line);
            double start = when[0], end = start + when[1];
            Require(start - Clock() < 11000 && when[1] >= 500 && when[1] <= 30000);
            Until(start);
            var first = Take(targets);
            double last = Clock(), maxGap = 0;
            int checks = 0;
            while (end - Clock() > 40) {
                CheckTrees(trees);
                double tick = Clock();
                maxGap = Math.Max(maxGap, tick - last);
                last = tick;
                checks++;
                Until(Math.Min(tick + 250, end));
            }
            Until(end);
            var final = Take(targets);
            maxGap = Math.Max(maxGap, Clock() - last);
            CheckTrees(trees);
            phase = "sample";
            Console.WriteLine(JsonSerializer.Serialize(new {
                first, final, checks, maxGap, logical = GetActiveProcessorCount(0xffff)
            }));
        } catch {
            // A fixed phase only. No native error, path or identifier crosses this boundary.
            Console.WriteLine("!" + phase);
            throw;
        } finally {
            foreach (var target in targets) target.Dispose();
        }
    }
}
