using System;
using System.Diagnostics;
using System.IO;
using System.Threading;

class EmptyDevice {
    static int Main(string[] args) {
        string dir = AppDomain.CurrentDomain.BaseDirectory;
        if (args.Length != 1 || args[0] != "--list") {
            File.WriteAllText(Path.Combine(dir, "unexpected"), "1");
            return 2;
        }
        if (File.Exists(Path.Combine(dir, "pause"))) {
            File.WriteAllText(Path.Combine(dir, "pending.pid"), Process.GetCurrentProcess().Id.ToString());
            Thread.Sleep(15000);
        }
        File.WriteAllText(Path.Combine(dir, "listed"), "1");
        Console.Write("[]\n");
        return 0;
    }
}
