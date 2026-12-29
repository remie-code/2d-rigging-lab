using System;
using System.IO;
using System.Linq;
using System.Text;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Exporter;
using RiggingLab.Stage3D.Format;
using RiggingLab.Stage3D.Input;
using UnityEngine;

static class ContractTests
{
    static int checks;

    static void Check(bool ok)
    {
        if (!ok) throw new Exception("Contract failure at check " + (checks + 1));
        checks++;
    }

    static void Reject(Action action)
    {
        try { action(); }
        catch (InvalidDataException) { checks++; return; }
        throw new Exception("Expected rejection at check " + (checks + 1));
    }

    static void Export()
    {
        var root = new Transform();
        var rig = StageFormat.FingerRoles.Select((role, i) => new { role, node = root.EnsurePath("Body/Slot" + i) })
            .ToDictionary(p => p.role, p => p.node);
        var cloth = StageFormat.SleeveRoles.ToDictionary(role => role, role => root.EnsurePath("Fabric/" + role));
        var sleeves = StageFingerPaths.SleevesFromRig(root, cloth);
        Check(sleeves.Length == 4 && sleeves.All(p => root.EnsurePath(p.path) == cloth[p.role]));
        cloth.Remove("SleeveEnd.R");
        Reject(() => StageFingerPaths.SleevesFromRig(root, cloth));
        var paths = StageFingerPaths.FromRig(root, rig);
        Check(paths.Length == 30 && paths.All(p => root.EnsurePath(p.path) == rig[p.role]));
        rig["Index1.L"] = new Transform();
        Reject(() => StageFingerPaths.FromRig(root, rig));
        rig["Index1.L"] = root.Add("ambiguous/name");
        Reject(() => StageFingerPaths.FromRig(root, rig));
        rig.Remove("Index1.L");
        Reject(() => StageFingerPaths.FromRig(root, rig));
    }

    static void Main(string[] args)
    {
        FormatTests.Main(args);
        Export();
        var bytes = File.ReadAllBytes(args[1]);
        var data = StageHandObservation.Decode(bytes);
        Check(data.Generation == 1 && data.Seq == 2 && data.Width == 640 && data.Height == 480 &&
            data.CaptureUs == 1000000 && data.AgeUs == 25000);
        Check(!data.Left.Held && data.Left.Hand[0].Value.X == 430 && data.Right.Held &&
            data.Right.LastDetectedUs == 966667 && data.Right.Arm.Count == 3);
        var source = Encoding.UTF8.GetString(bytes);
        JObject New() => StageJson.ReadObject(source);
        StageHandObservation Decode(JObject o) => StageHandObservation.Decode(Encoding.UTF8.GetBytes(o.ToString()));
        void Bad(Action<JObject> edit)
        {
            var o = New();
            edit(o);
            Reject(() => Decode(o));
        }
        Reject(() => StageHandObservation.Decode(new byte[] { 0xff }));
        Reject(() => StageHandObservation.Decode(Encoding.UTF8.GetBytes(source.PadRight(16385))));
        Reject(() => StageHandObservation.Decode(Encoding.UTF8.GetBytes("{\"seq\":2," + source.Substring(1))));
        var limits = New();
        limits["generation"] = 9007199254740991L;
        limits["width"] = 16384;
        limits["height"] = 1;
        limits["left"]["arm"][0]["x"] = -1000000;
        limits["left"]["arm"][0]["score"] = 1000000;
        Check(Decode(limits).Generation == 9007199254740991L);
        Bad(o => o["extra"] = true);
        Bad(o => o["version"] = 2);
        Bad(o => o["generation"] = 0);
        Bad(o => o["seq"] = 9007199254740992L);
        Bad(o => o["seq"] = "2");
        Bad(o => o["ageUs"] = -1);
        Bad(o => o["captureUs"] = 0.5);
        Bad(o => o["width"] = 0);
        Bad(o => o["height"] = 16385);
        Bad(o => o["left"]["arm"] = new JArray());
        Bad(o => o["left"]["hand"][0]["score"] = 0);
        Bad(o => o["right"]["arm"][1]["x"] = -1000001);
        Bad(o => o["left"]["arm"][2]["score"] = 1e100);
        Bad(o => o["left"]["hand"][1]["x"] = "0");
        Bad(o => o["left"]["hand"][3]["z"] = 0);
        Bad(o => o["right"]["held"] = false);
        Bad(o => o["right"]["lastDetectedUs"] = 1000000);
        Bad(o => o["right"]["lastDetectedUs"] = null);
        Bad(o => o["left"]["lastDetectedUs"] = null);
        Bad(o => o["right"]["hand"] = new JArray(Enumerable.Repeat(JValue.CreateNull(), 21)));
        var partial = New();
        partial["left"]["hand"][0] = null;
        partial["left"]["arm"][0]["score"] = 2.2;
        partial["left"]["arm"][0]["x"] = -200;
        Check(Decode(partial).Left.Hand[0] == null);
        partial["left"]["hand"] = new JArray(Enumerable.Repeat(JValue.CreateNull(), 21));
        Reject(() => Decode(partial));
        partial["left"]["lastDetectedUs"] = null;
        Check(Decode(partial).Left.LastDetectedUs == null);

        var inbox = new StageHandInbox();
        Check(inbox.Read(0).State == HandInputState.Waiting);
        var payload = new JObject { ["observation"] = New(), ["motionMirror"] = false };
        Check(inbox.Accept(payload, 10));
        Check(inbox.Read(9).IsNewSample && !inbox.Read(10).IsNewSample);
        Check(!inbox.Accept(payload, 50));
        Check(inbox.Read(105).State == HandInputState.Fresh && inbox.Read(105.001).State == HandInputState.Stale);
        var obs = payload["observation"];
        obs["seq"] = 1;
        Check(!inbox.Accept(payload, 106));
        obs["seq"] = 3;
        obs["captureUs"] = obs["left"]["lastDetectedUs"] = 999999;
        Check(!inbox.Accept(payload, 107));
        obs["captureUs"] = obs["left"]["lastDetectedUs"] = 1000000;
        Check(inbox.Accept(payload, 108));
        obs["seq"] = 4;
        Check(inbox.Accept(payload, 110));
        Check(inbox.Read(110).Observation.Seq == 4);
        payload["motionMirror"] = true;
        obs["seq"] = 5;
        Check(!inbox.Accept(payload, 111));
        obs["generation"] = 2;
        obs["seq"] = 1;
        obs["ageUs"] = 120001;
        Check(inbox.Accept(payload, 112));
        var stale = inbox.Read(112);
        Check(stale.State == HandInputState.Stale && !stale.IsNewSample && stale.MotionMirror);
        inbox.Stop(new JObject { ["generation"] = 1 });
        Check(inbox.Read(113).State == HandInputState.Stale);
        inbox.Stop(new JObject { ["generation"] = 2 });
        Check(inbox.Read(114).State == HandInputState.Stopped && !inbox.Accept(payload, 114));
        obs["generation"] = 3;
        obs["ageUs"] = 0;
        Check(inbox.Accept(payload, 115));
        obs["generation"] = 2;
        Check(!inbox.Accept(payload, 116));
        Reject(() => inbox.Read(double.NaN));
        Reject(() => inbox.Stop(new JObject()));
        Reject(() => inbox.Accept(new JObject(), 120));
        Check(inbox.Read(120).Observation.Generation == 3);
        Console.WriteLine($"PASS: {checks} exporter, observation, order, age and stop checks.");
    }
}
