using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Format;

static partial class FormatTests
{
    // No avatar or bundle is loaded. Adapt the synthetic hierarchy to the published leg paths
    // so that the original calibration bytes can pass through the real approval and Bind path.
    static void TestDistribution(string directory, string input)
    {
        var test = JObject.Parse(File.ReadAllText(input));
        var calibration = StageFormat.ParseCalibration(File.ReadAllText((string)test["profile"]));
        var fixtureName = (int)test["roles"] == 7 ? "valid.stage3d.json" : $"valid-v2-{(int)test["roles"]}.stage3d.json";
        var model = StageFormat.Parse(File.ReadAllText(Path.Combine(directory, fixtureName)));
        model.modelId = calibration.modelId;
        model.sha256 = calibration.sha256;
        string Parent(string path) => path.Substring(0, path.LastIndexOf('/'));
        string Thigh(string side) => Parent(calibration.legs.Single(x => x.role == "LowerLeg." + side).path);
        string hips = Parent(Thigh("L"));
        string original = model.bones.Single(x => x.role == "Hips").path;
        foreach (var bone in model.bones)
        {
            if (bone.role == "UpperLeg.L") bone.path = Thigh("L");
            else if (bone.role == "UpperLeg.R") bone.path = Thigh("R");
            else bone.path = hips + bone.path.Substring(original.Length);
        }
        if ((bool)test["fingers"]) model.fingers = FingerPaths(model);
        var scene = Scene(model);
        var skin = scene.EnsurePath(model.renderers.First(r => r.role == "Portrait").path).skins.Single();
        var joints = calibration.legs.Concat(model.fingers ?? Array.Empty<RolePath>());
        skin.bones = skin.bones.Concat(joints.Select(j => scene.EnsurePath(j.path))).ToArray();
        skin.sharedMesh.bindposeCount = skin.bones.Length;
        var bindings = StageFormat.Bind(model, scene);
        var results = new JArray();
        foreach (var approval in test["pages"].Cast<JObject>())
        {
            var timer = Stopwatch.StartNew();
            var library = StageMotionLibrary.Load(approval, model, bindings, scene);
            timer.Stop();
            if (!library.Speech.Keys.SequenceEqual(library.Capabilities["speechIds"].Values<string>()) ||
                !library.Neutral.Keys.SequenceEqual(library.Capabilities["neutralIds"].Values<string>()))
                throw new Exception("Advertised motion IDs differ from the loaded library");
            foreach (var pair in library.Speech.Concat(library.Neutral))
                if (pair.Key != pair.Value.Id) throw new Exception("Cached motion ID mismatch");
            results.Add(new JObject {
                ["capabilities"] = library.Capabilities, ["elapsedMs"] = timer.ElapsedMilliseconds,
                ["issues"] = new JArray(library.Issues),
                ["targets"] = new JArray(library.Speech.Concat(library.Neutral).Select(pair => new JObject {
                    ["id"] = pair.Key, ["kind"] = pair.Value.Kind,
                    ["expressions"] = new JArray(new[] { "Startled", "WrySmile" }.Where(r => pair.Value.HasTarget("face." + r)))
                }))
            });
        }
        Console.WriteLine(results.ToString(Formatting.None));
    }
}
