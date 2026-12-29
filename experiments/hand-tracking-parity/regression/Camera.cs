// A test-only child. No capture, network, model or GPU API.
using System;
using System.IO;
using System.Diagnostics;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using Row = System.Collections.Generic.Dictionary<string,object>;

class Camera
{
    static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;
    static readonly string Id = "synthetic-camera";
    static readonly ManualResetEvent Done = new ManualResetEvent(false);

    static int Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        Console.Out.NewLine = "\n";
        if (args.Length == 1 && args[0] == "--list") {
            Console.WriteLine("[{\"id\":\"" + Id + "\",\"name\":\"Test camera\"}]");
            return 0;
        }
        long generation;
        if (args.Length != 4 || args[0] != "--camera" || args[1] != Id ||
            !long.TryParse(args[2], out generation) || generation < 1 ||
            !String.Equals(Path.GetFullPath(args[3]), Path.Combine(Root, "dummy.onnx"), StringComparison.OrdinalIgnoreCase))
            return 2;
        try {
            using (var lease = File.Open(Path.Combine(Root, "device.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None)) {
                var reader = new Thread(() => {
                    while (Console.Read() != -1) {}
                    Done.Set();
                });
                reader.IsBackground = true;
                reader.Start();
                var json = new JavaScriptSerializer();
                var sample = json.Deserialize<Row>(File.ReadAllText(Path.Combine(Root,"sample.json")));
                sample["generation"] = generation;
                sample["ageUs"] = 0;
                for (int seq = 1; seq <= 1800; seq++) {
                    long now = (long)(Stopwatch.GetTimestamp() * 1000000.0 / Stopwatch.Frequency);
                    sample["seq"] = seq;
                    sample["captureUs"] = now;
                    ((Row)sample["left"])["lastDetectedUs"] = now;
                    ((Row)sample["right"])["lastDetectedUs"] = now - 33333;
                    Console.WriteLine(json.Serialize(sample));
                    if (Done.WaitOne(34)) return 0;
                }
                return 5;
            }
        } catch (IOException) { return 4; }
    }
}
