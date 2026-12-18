# No editor, native Spout calls, UDP or graphics. Only private test output.
$ErrorActionPreference = 'Stop'
$src = Get-Content -Encoding UTF8 -Raw "$PSScriptRoot\Assets\Probe\BenchPlan.cs"
$tests = @'
public static class BenchPlanTests
{
    static BenchPlan Plan(string mode, string cycle = "2,4", string id = "Test-A2", string seconds = "9")
        => new BenchPlan(new[] {"-bench-id", id, "-bench-mode", mode, "-bench-seconds", seconds,
            "-bench-cycle", cycle, "-bench-base", "9000000"});
    static void Check(bool test) { if (!test) throw new Exception("Probe assertion failed"); }
    static void Rejected(Action bad)
    {
        try { bad(); }
        catch (ArgumentException) { return; }
        throw new Exception("Invalid arguments accepted");
    }
    public static void Run(string folder)
    {
        var p = Plan("marked");
        Check(p.Enabled(0) && !p.Enabled(2) && !p.Enabled(3.99) && p.Enabled(4) && !p.Enabled(9));
        Check(!Plan("off", "").Enabled(0) && Plan("plain", "").Enabled(0) && Plan("still", "").Enabled(0));
        Rejected(() => Plan("live"));
        Rejected(() => Plan("off"));
        Rejected(() => Plan("plain", "", "../bad"));
        Rejected(() => Plan("marked", "5,3"));
        Rejected(() => Plan("marked", "2,9"));
        Rejected(() => Plan("plain", "", "id", "0"));
        Rejected(() => Plan("plain", "", "id", "1801"));
        byte[] rgba = new byte[32];
        foreach (uint value in new uint[] {1, 3, 255, 256, 65536, p.Base+1, 0x80000000, uint.MaxValue})
        {
            BenchPlan.Encode(value, rgba);
            uint decoded = 0;
            for (int i=31; i>=0; --i) { Check(rgba[i] <= 1); decoded = (decoded << 1) | rgba[i]; }
            Check(decoded == value);
        }
        using (var output = new BenchLog(folder))
        {
            long before = BenchLog.Now;
            output.Write("start", p.Base, before, 1, .01f, false);
            using (var reader = new StreamReader(new FileStream(Path.Combine(folder,"sender.csv"),
                FileMode.Open, FileAccess.Read, FileShare.ReadWrite)))
            {
                Check(reader.ReadLine() == "event,frame,qpc,frequency,elapsed,segment,sample,enabled");
                Check(reader.ReadLine().StartsWith("start,9000000,"));
            }
            output.Write("frame", p.Base+1, BenchLog.Now, 1, .02f, true);
            Check(BenchLog.Now > before && output.Elapsed >= 0);
            output.Write("closed", p.Base+1, BenchLog.Now, 1, .02f, false);
        }
        try { using var second = new BenchLog(folder); }
        catch (IOException) { return; }
        throw new Exception("Reused existing evidence");
    }
}
'@
Add-Type -TypeDefinition ($src + [Environment]::NewLine + $tests)
$dir = Join-Path $PSScriptRoot ('local\probe-cpu\' + [Guid]::NewGuid().ToString('N'))
[BenchPlanTests]::Run($dir)
Get-Content "$dir\sender.csv"
'PASS probe modes, timing, 32-bit tags, QPC, CSV sharing and exclusive creation'
