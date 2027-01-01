using System;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Format;

static partial class FormatTests
{
    static JObject Motion(string id, string kind)
    {
        var data = JObject.Parse(@"{
          'version':1, 'durationMs':600,
          'entry':{'cueMs':120,'holdMs':0,'hipsMs':320,'trunkMs':250,'neckMs':250,
                   'headMs':200,'faceMs':100,'fingersMs':150,'releaseMs':250},
          'tracks':[{'target':'face.Blink','keys':[
            {'timeMs':100,'value':[0]},{'timeMs':150.5,'value':[1]},{'timeMs':301,'value':[0.25]}]}]
        }");
        data["id"] = id;
        data["kind"] = kind;
        if (kind != "speech")
        {
            data["description"] = "A glance";
            data["weight"] = 1;
            data["cooldownMs"] = 200;
            data["when"] = JObject.Parse("{'attention':['game']}");
            data["multipliers"] = JObject.Parse("{'focus':{'focused':1.5}}");
            if (kind == "temporary") data["tracks"][0]["keys"][2]["value"][0] = 0;
        }
        return data;
    }

    static JObject NeutralBody(string kind, string id)
    {
        var motion = Motion(id, kind);
        motion["when"] = JObject.Parse(@"{
            'attention':['game','partner','viewers','none'],
            'focus':['focused','normal','relaxed'],
            'participation':['listening','speaking','neither']
        }");
        motion["multipliers"] = JObject.Parse(@"{
            'attention':{'game':0.5, 'none':1}, 'focus':{'relaxed':2},
            'participation':{'listening':1.5, 'speaking':0}
        }");
        void Add(string target, params double[] value)
        {
            var zero = value.Length == 4 ? new JArray(0, 0, 0, 1) : new JArray(new double[value.Length]);
            var keys = new JArray {
                new JObject { ["timeMs"] = 25, ["value"] = zero },
                new JObject { ["timeMs"] = 250, ["value"] = new JArray(value) }
            };
            if (kind == "temporary") keys.Add(new JObject {
                ["timeMs"] = 550, ["value"] = value.Length == 4 ? new JArray(0, 0, 0, -1) : zero.DeepClone()
            });
            ((JArray)motion["tracks"]).Add(new JObject { ["target"] = target, ["keys"] = keys });
        }
        Add("rotation.Neck", 0, 0, .6, .8);
        Add("finger.Index3.R", .6, 0, 0, .8);
        Add("position.Hips", -.01, .02, .04);
        Add("contact.chinRight", .75);
        Add("gaze.xy", -.5, 1);
        Add("gaze.weight", .5);
        Add("face.MouthSmile", .35);
        return motion;
    }

    static void MotionLibrary(string directory)
    {
        var model = StageFormat.Parse(File.ReadAllText(Path.Combine(directory, "valid-v2-22.stage3d.json")));
        var scene = Scene(model);
        var bindings = StageFormat.Bind(model, scene);
        var root = Path.Combine(directory, "local", "stage3d-motions-" + Guid.NewGuid().ToString("N"));
        var speech = new JArray();
        var neutral = new JArray();
        var approval = new JObject { ["root"] = root, ["speech"] = speech, ["neutral"] = neutral };
        StageMotionLibrary Load() => StageMotionLibrary.Load(approval, model, bindings, scene);
        void Require(bool value, string message)
        {
            if (!value) throw new Exception("Motion library: " + message);
        }
        var empty = Load();
        Require(empty.Speech.Count == 0 && empty.Neutral.Count == 0 && empty.Issues.Count == 0 &&
            !Directory.Exists(root), "uninstalled library");
        approval["root"] = "../relative";
        Reject("approval", () => Load());
        approval["root"] = root;

        string Save(string kind, string id, byte[] data)
        {
            var folder = Path.Combine(root, kind);
            Directory.CreateDirectory(folder);
            File.WriteAllBytes(Path.Combine(folder, id + ".json"), data);
            using var hash = SHA256.Create();
            return BitConverter.ToString(hash.ComputeHash(data)).Replace("-", "").ToLowerInvariant();
        }
        JObject Approve(string kind, string id, string json) => new JObject {
            ["id"] = id, ["sha256"] = Save(kind, id, Encoding.UTF8.GetBytes(json))
        };
        try
        {
            var clip = Motion("blink", "speech");
            var startled = JObject.Parse("{'target':'face.Startled','keys':[{'timeMs':0,'value':[1]}]}");
            ((JArray)clip["tracks"]).Add(startled);
            speech.Add(Approve("speech", "blink", clip.ToString()));
            Save("speech", "hidden", Encoding.UTF8.GetBytes(Motion("hidden", "speech").ToString()));
            neutral.Add(Approve("neutral", "watch", Motion("watch", "sustained").ToString()));
            neutral.Add(Approve("neutral", "look", Motion("look", "temporary").ToString()));
            var lib = Load();
            Require(lib.Issues.Count == 0 && lib.Speech.Count == 1 && lib.Neutral.Count == 2 &&
                lib.Neutral["look"].Kind == "temporary" && lib.Neutral["watch"].Kind == "sustained" &&
                (bool)lib.Capabilities["gaze"] && !(bool)lib.Capabilities["legs"] &&
                !(bool)lib.Capabilities["chinRight"] && !(bool)lib.Capabilities["fingers"] &&
                !(bool)lib.Capabilities["sleeves"] && lib.Capabilities["faceRoles"].Values<string>().Contains("MouthFlat") &&
                lib.Capabilities["speechIds"].Values<string>().Single() == "blink", "capabilities");
            var blink = lib.Speech["blink"];
            Require(blink.Id == "blink" && blink.Kind == "speech" && blink.CueMs == 120 &&
                blink.FaceMs == 100 && blink.DurationMs == 600 && blink.HasTarget("face.Startled") &&
                blink.Face("Blink", -1) == 0 && blink.Face("Blink", 125.25) == .5f &&
                blink.Face("Blink", 150.5) == 1 && blink.Face("Blink", 800) == .25f &&
                blink.Face("Startled", 20) == 1 && blink.Face("WrySmile", 0) == 0, "face keys");

            var old = Read();
            var oldRoot = Scene(old);
            var oldBindings = StageFormat.Bind(old, oldRoot);
            StageMotionLibrary Old() => StageMotionLibrary.Load(approval, old, oldBindings, oldRoot);
            Require(!Old().Speech.Any() && !(bool)Old().Capabilities["gaze"], "required shape missing");
            clip["optionalTargets"] = new JArray("face.Startled");
            speech[0] = Approve("speech", "blink", clip.ToString());
            Require(!Old().Speech["blink"].HasTarget("face.Startled"), "unsupported optional shape");
            ((JArray)clip["tracks"]).RemoveAt(0);
            speech[0] = Approve("speech", "blink", clip.ToString());
            Require(Old().Speech.Count == 0, "nothing playable after skipping optional tracks");
            speech.Add(speech[0].DeepClone());
            Require(Load().Speech.Count == 0, "duplicate approval");
            speech.RemoveAt(1);
            speech[0]["id"] = "../blink";
            Require(Load().Speech.Count == 0, "invalid path");
            speech[0]["id"] = "blink";
            Save("speech", "blink", Encoding.UTF8.GetBytes(Motion("blink", "speech").ToString()));
            Require(Load().Speech.Count == 0 && blink.Face("Startled", 20) == 1, "changed file or stale cache");
            speech[0]["sha256"] = Save("speech", "blink", new byte[] { 255 });
            Require(Load().Speech.Count == 0 && Load().Neutral.Count == 2, "invalid UTF-8 affected another clip");
            speech[0] = Approve("speech", "blink", Motion("different", "speech").ToString());
            Require(Load().Speech.Count == 0, "ID mismatch");
            speech[0] = Approve("speech", "Alias", Motion("alias", "speech").ToString());
            speech[0]["id"] = "alias";
            Require(Load().Speech.Count == 0, "filename case mismatch");

            var calibration = JObject.Parse(calibrationFixture);
            calibration.Remove("legs");
            approval["profileSha256"] = Save("profiles", model.sha256, Encoding.UTF8.GetBytes(calibration.ToString()));
            Require(Load().Calibration != null && Load().Capabilities["profileIssue"] == null, "calibration");
            calibration["modelId"] = "another-model";
            approval["profileSha256"] = Save("profiles", model.sha256, Encoding.UTF8.GetBytes(calibration.ToString()));
            Require(Load().Calibration == null && Load().Capabilities["profileIssue"] != null, "profile identity");
            calibration["modelId"] = model.modelId;
            Save("profiles", model.sha256, Encoding.UTF8.GetBytes(calibration.ToString()));
            approval["profileSha256"] = new string('0', 64);
            Require(Load().Calibration == null && Load().Neutral.Count == 2, "profile hash");
            approval.Remove("profileSha256");

            foreach (var target in new[] { "rotation.Hand.L", "position.Hips", "gaze.xy", "finger.Index3.R", "contact.chinRight" })
            {
                var body = Motion("body", "speech");
                var vector = target == "position.Hips" ? new JArray(0, 0, 0) : target == "gaze.xy" ? new JArray(0, 0) :
                    target == "contact.chinRight" ? new JArray(0) : new JArray(0, 0, 0, 1);
                ((JArray)body["tracks"]).Add(new JObject {
                    ["target"] = target, ["keys"] = new JArray(new JObject { ["timeMs"] = 0, ["value"] = vector })
                });
                speech[0] = Approve("speech", "body", body.ToString());
                Require(Load().Speech.Any() == (target == "rotation.Hand.L" || target == "gaze.xy"),
                    "unexpected v2 capability for " + target);
                Require(Old().Speech.Any() == (target == "rotation.Hand.L"), "unexpected v1 capability for " + target);
            }

            var full = Motion("full", "speech");
            var tracks = (JArray)full["tracks"];
            void Curve(string target, JArray start, JArray end)
            {
                tracks.Add(new JObject {
                    ["target"] = target, ["keys"] = new JArray(
                        new JObject { ["timeMs"] = 10.5, ["value"] = start },
                        new JObject { ["timeMs"] = 210.5, ["value"] = end })
                });
            }
            // A negative equivalent key for a +120 degree turn. A quarter of the interval is +30 degrees.
            Curve("rotation.Chest", new JArray(0, 0, 0, 1), new JArray(0, -Math.Sqrt(.75), 0, -.5));
            Curve("rotation.Head", new JArray(0, 0, 0, 1), new JArray(0, 0, 0, -1));
            Curve("finger.Index3.R", new JArray(0, 0, 0, 1), new JArray(1, 0, 0, 0));
            Curve("position.Hips", new JArray(-.01, .02, 0), new JArray(.03, 0, .04));
            Curve("gaze.xy", new JArray(-1, 1), new JArray(.5, 0));
            Curve("gaze.weight", new JArray(0), new JArray(1));
            Curve("contact.chinRight", new JArray(1), new JArray(0));
            speech[0] = Approve("speech", "full", full.ToString());
            var waiting = Motion("wait", "sustained");
            ((JArray)waiting["tracks"]).Add(tracks[1].DeepClone());
            ((JArray)waiting["tracks"]).Add(startled.DeepClone());
            waiting["optionalTargets"] = new JArray("face.Startled");
            neutral.Add(Approve("neutral", "wait", waiting.ToString()));
            Require(Load().Neutral["wait"].HasTarget("face.Startled") && Old().Neutral["wait"].HasTarget("rotation.Chest") &&
                !Old().Neutral["wait"].HasTarget("face.Startled"), "optional face role on a legacy body");
            var posture = NeutralBody("sustained", "pose");
            var gesture = NeutralBody("temporary", "shift");
            neutral.Add(Approve("neutral", "pose", posture.ToString()));
            neutral.Add(Approve("neutral", "shift", gesture.ToString()));
            void MissingNeutral(StageMotionLibrary library)
            {
                Require(!library.Neutral.ContainsKey("pose") && !library.Neutral.ContainsKey("shift") &&
                    library.Neutral.ContainsKey("wait") && library.Neutral.ContainsKey("look"), "neutral capability filter");
            }
            MissingNeutral(Load());

            // Bind real role paths on the synthetic hierarchy. Check each dependency independently.
            var pose = StageFormat.ParseCalibration(calibrationFixture);
            var skin = bindings.Renderers["Portrait"];
            void Skin(RolePath[] paths)
            {
                skin.bones = skin.bones.Concat(paths.Select(path => scene.EnsurePath(path.path))).ToArray();
                skin.sharedMesh.bindposeCount = skin.bones.Length;
            }
            Skin(pose.legs);
            approval["profileSha256"] = Save("profiles", model.sha256, Encoding.UTF8.GetBytes(calibrationFixture));
            var noDigits = Load();
            MissingNeutral(noDigits);
            Require(!noDigits.Speech.Any() && noDigits.Calibration.HasPlantedFeet && !noDigits.Calibration.HasChinRight,
                "missing fingers");
            model.fingers = FingerPaths(model);
            Skin(model.fingers);
            bindings = StageFormat.Bind(model, scene);
            var complete = Load();
            Require(complete.Capabilities["neutralIds"].Values<string>().OrderBy(id => id)
                .SequenceEqual(new[] { "look", "pose", "shift", "wait", "watch" }), "advertised neutral IDs");
            var steady = complete.Neutral["pose"];
            var offset = complete.Neutral["shift"];
            foreach (var time in new[] { -1, 0, 25, 550, 600, 900 })
                Require(Math.Abs(offset.Rotation("Neck", time).w) == 1 &&
                    Math.Abs(offset.Finger("Index3.R", time).w) == 1 &&
                    offset.Hips(time).sqrMagnitude == 0 && offset.ChinRight(time) == 0 &&
                    offset.Gaze(time).x == 0 && offset.Gaze(time).y == 0 && offset.GazeWeight(time) == 0 &&
                    offset.Face("MouthSmile", time) == 0, "temporary endpoints must preserve the underlying pose");
            foreach (var sample in new[] { (clip: steady, time: 1500), (clip: offset, time: 250) })
            {
                var (candidate, time) = sample;
                Require(Near(candidate.Rotation("Neck", time).z, .6) && Near(candidate.Finger("Index3.R", time).x, .6) &&
                    Near(candidate.Hips(time).z, .04) && Near(candidate.ChinRight(time), .75) &&
                    Near(candidate.Gaze(time).x, -.5) && Near(candidate.GazeWeight(time), .5) &&
                    Near(candidate.Face("MouthSmile", time), .35), "held posture or gesture peak");
            }
            Require((bool)complete.Capabilities["fingers"] && (bool)complete.Capabilities["legs"] &&
                (bool)complete.Capabilities["chinRight"] && complete.Speech.ContainsKey("full"), "calibrated clip");
            var withoutChin = JObject.Parse(calibrationFixture);
            withoutChin.Remove("contacts");
            approval["profileSha256"] = Save("profiles", model.sha256, Encoding.UTF8.GetBytes(withoutChin.ToString()));
            Require(!Load().Speech.Any() && Load().Calibration.HasPlantedFeet, "missing chin calibration");
            MissingNeutral(Load());
            approval["profileSha256"] = Save("profiles", model.sha256, Encoding.UTF8.GetBytes(calibration.ToString()));
            Require(!Load().Speech.Any() && Load().Calibration.HasChinRight, "missing leg bindings");
            MissingNeutral(Load());
            approval.Remove("profileSha256");
            Require(!Load().Speech.Any(), "missing profile");

            bool Near(float value, double expected) => Math.Abs(value - expected) < 1e-6;
            var bodyClip = complete.Speech["full"];
            Require(bodyClip.HipsMs == 320 && bodyClip.TrunkMs == 250 && bodyClip.NeckMs == 250 &&
                bodyClip.HeadMs == 200 && bodyClip.FingersMs == 150 && bodyClip.HoldMs == 0 &&
                bodyClip.ReleaseMs == 250 && bodyClip.FaceMs == 100 && bodyClip.CueMs == 120, "entry timing");
            var turn = bodyClip.Rotation("Chest", 60.5);
            Require(Near(turn.y, Math.Sin(Math.PI / 12)) && Near(turn.w, Math.Cos(Math.PI / 12)) &&
                Near(turn.w * turn.w + turn.y * turn.y, 1) && bodyClip.Rotation("Head", 110.5).w == 1 &&
                Near(bodyClip.Rotation("Chest", 300).y, Math.Sqrt(.75)), "shortest-arc rotation");
            var finger = bodyClip.Finger("Index3.R", 110.5);
            Require(Near(finger.x, Math.Sqrt(.5)) && Near(finger.w, Math.Sqrt(.5)) &&
                bodyClip.Finger("Index3.R", -1).w == 1 && bodyClip.Finger("Index3.R", 210.5).x == 1, "finger slerp");
            var hips = bodyClip.Hips(110.5);
            var gaze = bodyClip.Gaze(110.5);
            Require(Near(hips.x, .01) && Near(hips.y, .01) && Near(hips.z, .02) &&
                Near(bodyClip.Hips(-1).x, -.01) && Near(bodyClip.Hips(500).z, .04) &&
                gaze.x == -.25f && gaze.y == .5f && bodyClip.GazeWeight(60.5) == .25f &&
                bodyClip.ChinRight(60.5) == .75f, "body and gaze interpolation");
            Require(blink.Gaze(0).x == 0 && blink.GazeWeight(0) == 0 && blink.ChinRight(0) == 0 &&
                blink.Hips(0).x == 0 && bodyClip.Rotation("Neck", 10).w == 1 &&
                bodyClip.Finger("Thumb2.L", 10).w == 1 && !bodyClip.HasTarget("rotation.Neck"), "absent tracks");

            void Bad(string expected, Action<JObject> edit, string kind = "speech")
            {
                var data = Motion("test", kind);
                edit(data);
                Reject(expected, () => new StageClip(data, "test", kind != "speech", _ => true));
            }
            Bad("identity", c => c["version"] = 2);
            Bad("kind", c => c["kind"] = "sustained");
            Bad("fields", c => c["extra"] = false);
            Bad("cue", c => c["entry"]["cueMs"] = 600);
            Bad("range", c => c["entry"]["releaseMs"] = 0);
            Bad("number", c => c["entry"]["trunkMs"] = "250");
            Bad("target", c => c["tracks"][0]["target"] = "face.MouthFlat");
            Bad("target", c => c["tracks"][0]["target"] = "face.Mouth_A");
            Bad("target", c => c["tracks"][0]["target"] = "rotation.Foot.L");
            Bad("target", c => c["tracks"][0]["target"] = "finger.Index4.R");
            Bad("range", c => {
                c["tracks"][0]["target"] = "gaze.xy";
                c["tracks"][0]["keys"][0]["value"] = new JArray(1, -1.1);
            });
            Bad("duplicate target", c => ((JArray)c["tracks"]).Add(c["tracks"][0].DeepClone()));
            Bad("key order", c => c["tracks"][0]["keys"][1]["timeMs"] = 100);
            Bad("range", c => c["tracks"][0]["keys"][0]["value"][0] = 1.01);
            Bad("dimensions", c => c["tracks"][0]["keys"][0]["value"] = new JArray(1, 1));
            Bad("keys", c => c["tracks"][0]["keys"] = new JArray());
            Bad("quaternion", c => {
                c["tracks"][0]["target"] = "rotation.Head";
                c["tracks"][0]["keys"][0]["value"] = new JArray(0, 0, 0, 2);
            });
            Bad("optionalTargets", c => c["optionalTargets"] = new JArray("gaze.xy"));
            Bad("playable", c => c["optionalTargets"] = new JArray("face.WrySmile"));
            Bad("endpoint", c => c["tracks"][0]["keys"][2]["value"][0] = 1, "temporary");
            foreach (var track in gesture["tracks"].Skip(1))
            foreach (int index in new[] { 0, 2 })
            {
                var changed = (JObject)gesture.DeepClone();
                var key = changed["tracks"].Single(t => (string)t["target"] == (string)track["target"])["keys"][index];
                key["value"] = track["keys"][1]["value"].DeepClone();
                Reject("endpoint", () => new StageClip(changed, "shift", true, _ => true));
            }
            Bad("when", c => c["when"]["attention"] = new JArray("unknown"), "sustained");
            Bad("when", c => c["when"]["focus"] = new JArray("normal", "normal"), "temporary");
            Bad("when", c => c["when"]["participation"] = new JArray(), "sustained");
            Bad("when", c => c["when"]["unexpected"] = new JArray("game"), "temporary");
            Bad("multipliers", c => c["multipliers"]["attention"] = new JObject(), "sustained");
            Bad("multipliers", c => c["multipliers"]["participation"] = JObject.Parse("{'game':1}"), "temporary");
            Bad("range", c => c["multipliers"]["attention"] = JObject.Parse("{'partner':1000001}"), "temporary");
            Bad("range", c => c["multipliers"]["focus"]["focused"] = -1, "sustained");
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, true);
        }
    }
}
