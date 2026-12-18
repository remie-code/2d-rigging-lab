using System;
using System.IO;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Input;
using static RiggingLab.Stage3D.Input.StageInputState;

internal static class StageInputTests
{
    static readonly string[] Required = {
        "jawOpen", "mouthFunnel", "mouthPucker", "mouthClose", "eyeBlink_L", "eyeBlink_R",
        "mouthSmile_L", "mouthSmile_R", "mouthStretch_L", "mouthStretch_R", "mouthLowerDown_L",
        "mouthLowerDown_R", "mouthUpperUp_L", "mouthUpperUp_R"
    };

    static JObject Packet(long seq, double age = 0, bool tracked = true)
    {
        // Deliberately unrelated parent and child clock origins.
        var message = new JObject {
            ["v"] = 1, ["session"] = "synthetic", ["seq"] = seq + 1, ["type"] = "input",
            ["sampleSeq"] = seq, ["observedMs"] = 800000 + seq * 100,
            ["ageMs"] = age, ["tracked"] = tracked,
            ["headDeg"] = Vector(-179, 4, 3), ["positionM"] = Vector(.1, -.2, .3),
            ["leftEyeDeg"] = Vector(-3, 2, 1), ["rightEyeDeg"] = Vector(5, 4, 1),
            ["calibration"] = new JObject {
                ["revision"] = 1, ["valid"] = true,
                ["headDeg"] = Vector(179, 0, 1), ["positionM"] = Vector(.2, -.3, .4),
                ["leftEyeDeg"] = Vector(1, 1, 1), ["rightEyeDeg"] = Vector(-1, 0, 2)
            }
        };
        var weights = new JArray();
        foreach (var name in Required) weights.Add(new JObject { ["name"] = name, ["value"] = .5 });
        message["weights"] = weights;
        return message;
    }

    static JObject Vector(double x, double y, double z) => new JObject { ["x"] = x, ["y"] = y, ["z"] = z };

    static void Check(bool ok, string name)
    {
        if (!ok) throw new Exception(name);
    }

    static StageInputFrame Read(StageInputInbox inbox, double now, StageInputState state, bool fresh, double missing)
    {
        var frame = inbox.Read(now);
        Check(frame.State == state, "expected " + state + " at " + now + "ms");
        Check(frame.IsNewSample == fresh, "sample edge at " + now + "ms");
        Check(Math.Abs(frame.MissingSeconds - missing) < 1e-8, "missing duration at " + now + "ms");
        return frame;
    }

    static void Timing()
    {
        var inbox = new StageInputInbox();
        Read(inbox, 0, Waiting, false, 0);
        inbox.Accept(Packet(0, 30), 50);
        Read(inbox, 60, Tracking, true, .04);
        Read(inbox, 120, Tracking, false, .1);
        Read(inbox, 121, Stale, false, .101);
        inbox.Accept(Packet(1, 0, false), 150);
        Read(inbox, 155, Untracked, true, .135);
        inbox.Accept(Packet(2, 0, false), 250);
        Read(inbox, 250, Untracked, true, .23);
        Read(inbox, 350, Untracked, false, .33);
        Read(inbox, 500, Stale, false, .48);
        Read(inbox, 501, Disconnected, false, .481);
        inbox.Accept(Packet(3, 110), 510);
        Read(inbox, 510, Stale, true, .49);
        inbox.Accept(Packet(4, 75), 550);
        Read(inbox, 580, Stale, true, .56);
        inbox.Accept(Packet(5, 10), 600);
        Read(inbox, 600, Tracking, true, .01);
        Read(inbox, 600, Tracking, false, .01);
        Read(inbox, 851, Disconnected, false, .261);
    }

    static void LatestOnly()
    {
        var inbox = new StageInputInbox();
        inbox.Accept(Packet(1, 101), 1);
        Read(inbox, 2, Stale, true, 0);
        inbox.Accept(Packet(2), 10);
        var packet = Packet(4);
        packet["calibration"]["valid"] = false;
        ((JArray)packet["weights"]).Add(new JObject { ["name"] = "browDown_L", ["value"] = 1 });
        inbox.Accept(packet, 20);
        packet["weights"][0]["value"] = 0;
        packet["headDeg"]["x"] = 0;
        var frame = Read(inbox, 20, Tracking, true, 0);
        Check(frame.ReceivedMs == 20, "child clock");
        var sample = frame.Sample;
        Check(sample.SampleSeq == 4 && sample.ObservedMs == 800400 && sample.Tracked, "latest only");
        Check(sample.HeadDeg.x == -179 && sample.PositionM.y == -.2f &&
            sample.LeftEyeDeg.x == -3 && sample.RightEyeDeg.x == 5, "raw axes");
        Check(sample.Weights.Count == 15 && sample.Weights["jawOpen"] == .5f &&
            sample.Weights["browDown_L"] == 1, "immutable weights");
        Check(!sample.Calibration.Valid && sample.Calibration.Revision == 1, "separate calibration");
        inbox.Accept(Packet(4, 0, false), 80);
        inbox.Accept(Packet(3), 90);
        var older = Packet(5);
        older["observedMs"] = 800399;
        inbox.Accept(older, 100);
        Read(inbox, 271, Disconnected, false, .251);
        inbox.Accept(Packet(6), 280);
        var calibration = Read(inbox, 280, Tracking, true, 0).Sample.Calibration;
        Check(calibration.Valid && calibration.HeadDeg.x == 179 && calibration.PositionM.z == .4f &&
            calibration.LeftEyeDeg.x == 1 && calibration.RightEyeDeg.x == -1, "reference axes");
    }

    static void Clocks()
    {
        var inbox = new StageInputInbox();
        inbox.Accept(Packet(1, 30), 10);
        Read(inbox, 8, Tracking, true, .03);
        foreach (var bad in new[] { -1, double.PositiveInfinity, double.NaN })
        {
            try { inbox.Read(bad); throw new Exception("bad read clock"); }
            catch (InvalidDataException) { }
            try { inbox.Accept(Packet(2), bad); throw new Exception("bad receive clock"); }
            catch (InvalidDataException) { }
        }
        Read(inbox, 20, Tracking, false, .04);
        inbox.Accept(Packet(2), 30);
        Read(inbox, 281, Disconnected, true, .301);
    }

    static int rejected;
    static void Reject(Action<JObject> corrupt)
    {
        var inbox = new StageInputInbox();
        inbox.Accept(Packet(1), 10);
        Read(inbox, 10, Tracking, true, 0);
        var packet = Packet(2);
        corrupt(packet);
        try { inbox.Accept(packet, 150); }
        catch (InvalidDataException)
        {
            Read(inbox, 261, Disconnected, false, .251);
            rejected++;
            return;
        }
        throw new Exception("accepted malformed case " + rejected);
    }

    static void Malformed()
    {
        foreach (var name in new[] { "sampleSeq", "observedMs", "ageMs", "tracked", "headDeg",
            "positionM", "leftEyeDeg", "rightEyeDeg", "weights", "calibration" })
            Reject(p => p.Remove(name));
        foreach (var name in new[] { "valid", "revision", "headDeg", "positionM", "leftEyeDeg", "rightEyeDeg" })
            Reject(p => ((JObject)p["calibration"]).Remove(name));
        for (var i = 0; i < Required.Length; i++) Reject(p => ((JArray)p["weights"]).RemoveAt(i));
        Reject(p => p["sampleSeq"] = 1.5);
        Reject(p => p["sampleSeq"] = -1);
        Reject(p => p["sampleSeq"] = 9007199254740992L);
        Reject(p => p["observedMs"] = -1);
        Reject(p => p["ageMs"] = -1);
        Reject(p => p["ageMs"] = double.PositiveInfinity);
        Reject(p => p["tracked"] = 1);
        Reject(p => p["calibration"]["valid"] = "true");
        Reject(p => p["calibration"]["revision"] = -1);
        Reject(p => p["calibration"]["headDeg"]["z"] = double.NaN);
        Reject(p => p["leftEyeDeg"]["x"] = "1");
        Reject(p => p["headDeg"]["z"] = 720);
        Reject(p => p["positionM"] = Vector(6, 8, 0));
        Reject(p => p["weights"][0]["value"] = -.01);
        Reject(p => p["weights"][0]["value"] = 1.01);
        Reject(p => p["weights"][0]["value"] = "0");
        Reject(p => p["weights"][0]["value"] = double.NaN);
        Reject(p => p["positionM"]["w"] = 1);
        Reject(p => p["calibration"]["unknown"] = 1);
        Reject(p =>
        {
            var weights = (JArray)p["weights"];
            while (weights.Count <= 256)
                weights.Add(new JObject { ["name"] = "w" + weights.Count, ["value"] = 0 });
        });
        Reject(p => ((JArray)p["weights"]).Add(p["weights"][0].DeepClone()));
        foreach (var name in new[] { "trackingStatus", " ", "a-b", new string('a', 65) })
            Reject(p => ((JArray)p["weights"]).Add(new JObject { ["name"] = name, ["value"] = 0 }));
    }

    public static void Main()
    {
        Timing();
        LatestOnly();
        Clocks();
        Malformed();
        Console.WriteLine("PASS inbox timing, loss, recovery, snapshots, malformed=" + rejected);
    }
}
