using System;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Format;
using UnityEngine;

static partial class FormatTests
{
    static string calibrationFixture;

    static void ExpressionModels(string directory)
    {
        StageModel Load(int n) => StageFormat.Parse(File.ReadAllText(Path.Combine(directory, $"valid-v2-{n}.stage3d.json")));
        var basic = Load(19);
        var extended = Load(22);
        var extras = new[] { "Startled", "WrySmile", "MouthFlat" };
        if (StageFormat.ExpressionShapes(Read().motion).Any() ||
            !StageFormat.ExpressionShapes(extended.motion).SequenceEqual(extras) ||
            !StageFormat.RequiredShapes(extended.motion).SequenceEqual(basic.shapes.Select(s => s.role)))
            throw new Exception("Required and optional roles diverged");
        foreach (var model in new[] { basic, extended })
        {
            var root = Scene(model);
            var parsed = StageFormat.Parse(StageFormat.Serialize(model));
            var bindings = StageFormat.Bind(parsed, root);
            if (bindings.Bones.Count != 15 || bindings.Shapes.Count != (model == basic ? 19 : 22))
                throw new Exception("Wrong v2 bindings");
            TestCalibration(model, root, bindings);
            FingerBindings(model, root, bindings.Renderers["Portrait"]);
            SleeveBindings(model, root, bindings.Renderers["Garment"]);
            if (model == basic) continue;
            foreach (string role in extras)
            {
                var portrait = bindings.Renderers["Portrait"];
                int index = bindings.Shapes[role];
                if (bindings.ShapeRenderers[role] != portrait || portrait.sharedMesh.names[index] != role)
                    throw new Exception("Extra role bound to the wrong mesh or index");
                portrait.sharedMesh.names[index] = "other";
                Reject("Missing " + role, () => StageFormat.Bind(model, root));
                portrait.sharedMesh.names[index] = role;
            }
        }
        var additions = extended.shapes.Skip(19).ToArray();
        Invalid("Unknown", m => m.shapes = m.shapes.Concat(additions).ToArray());
        foreach (var shape in additions)
        {
            var subset = Load(19);
            subset.shapes = subset.shapes.Append(shape).ToArray();
            Reject("Missing shapes role", () => StageFormat.Validate(subset));
            subset.shapes = extended.shapes.Where(s => s.role != shape.role).ToArray();
            Reject("Missing shapes role", () => StageFormat.Validate(subset));
        }
        extended.shapes.Last().renderer = "Ink";
        Reject("requires renderer Portrait", () => StageFormat.Validate(extended));
        extended.shapes.Last().role = "Startled";
        Reject("duplicate", () => StageFormat.Validate(extended));
        extended.shapes.Last().role = "UnknownExtra";
        Reject("Unknown", () => StageFormat.Validate(extended));
    }

    static void CalibrationFormat()
    {
        StageCalibration Parse(string json) => StageFormat.ParseCalibration(json);
        void Bad(string expected, Action<JObject> change)
        {
            var source = JObject.Parse(calibrationFixture);
            change(source);
            Reject(expected, () => Parse(source.ToString()));
        }
        var minimal = JObject.Parse(calibrationFixture);
        minimal.Remove("legs");
        minimal.Remove("contacts");
        minimal["rest"] = new JArray();
        var profile = Parse(minimal.ToString());
        var model = Read();
        var root = Scene(model);
        var bound = StageFormat.BindCalibration(profile, model, root, StageFormat.Bind(model, root));
        if (bound.HasPlantedFeet || bound.HasChinRight || bound.Calibration.heightM != 1.65f)
            throw new Exception("Minimal calibration");
        Reject("BOM", () => Parse("\uFEFF" + calibrationFixture));
        Reject("already exists", () => Parse(calibrationFixture.Replace("\"version\": 1", "\"version\":1,\"version\":1")));
        Bad("version", o => o["version"] = 2);
        Bad("modelId", o => o["modelId"] = "../avatar");
        Bad("sha256", o => o["sha256"] = "wrong");
        Bad("heightM", o => o["heightM"] = 0);
        Bad("heightM", o => o["heightM"] = 1e80);
        Bad("heightM", o => o["heightM"] = "1");
        Bad("Unexpected", o => o["extra"] = false);
        Bad("rest", o => o.Remove("rest"));
        Bad("rest", o => o["rest"][0]["role"] = "unmapped");
        Bad("duplicate rest", o => ((JArray)o["rest"]).Add(o["rest"][0].DeepClone()));
        Bad("unit quaternion", o => o["rest"][0]["rotation"][3] = 0.1);
        Bad("legs", o => o["legs"] = JValue.CreateNull());
        Bad("legs", o => o["legs"] = new JArray());
        Bad("legs", o => o["legs"][0]["role"] = "Foot.R");
        Bad("Duplicate path", o => o["legs"][0]["path"] = o["legs"][1]["path"]);
        Bad("Invalid path", o => o["legs"][1]["path"] = "../outside");
        Bad("contacts", o => o["contacts"] = JValue.CreateNull());
        Bad("chinRight", o => o["contacts"] = new JObject());
        Bad("headPointM", o => o["contacts"]["chinRight"]["headPointM"] = new JArray(0, 0));
        Bad("handPointM", o => o["contacts"]["chinRight"]["handPointM"][0] = false);
        Bad("unit quaternion", o => o["contacts"]["chinRight"]["wristRotation"][0] = 1);
        Bad("elbowDirection", o => o["contacts"]["chinRight"]["elbowDirection"] = new JArray(0, 0, 0));
    }

    static void TestCalibration(StageModel model, Transform root, StageBindings bindings)
    {
        StageCalibration ReadCalibration() => StageFormat.ParseCalibration(calibrationFixture);
        StageCalibrationBindings Bind(StageCalibration data) => StageFormat.BindCalibration(data, model, root, bindings);
        var calibration = ReadCalibration();
        Reject("Missing path", () => Bind(calibration));
        var legs = calibration.legs.Select(e => root.EnsurePath(e.path)).ToArray();
        Reject("absent from skin", () => Bind(calibration));
        var tracked = StageFormat.Parse(StageFormat.Serialize(model));
        tracked.bones = tracked.bones.Concat(calibration.legs).ToArray();
        if (model.motion.version == 1)
            Reject("absent from skin", () => StageFormat.Bind(tracked, root));
        else
            Reject("Unknown or duplicate", () => StageFormat.Validate(tracked));
        var skin = bindings.Renderers["Portrait"];
        skin.bones = skin.bones.Concat(legs).ToArray();
        skin.sharedMesh.bindposeCount = skin.bones.Length;
        var bound = Bind(calibration);
        if (!bound.HasPlantedFeet || bound.HasChinRight || bound.Legs["Foot.R"] != legs[1])
            throw new Exception("Leg binding or chin contact without fingers");
        void Bad(string expected, Action<StageCalibration> change)
        {
            var invalid = ReadCalibration();
            change(invalid);
            Reject(expected, () => Bind(invalid));
        }
        Bad("modelId", c => c.modelId = "other");
        Bad("sha256", c => c.sha256 = new string('0', 64));
        Bad("Unbound rest", c => c.rest[0].role = "Index3.R");
        Bad("Duplicate leg", c => c.legs[0].path = model.bones[0].path);
        Bad("Wrong parent", c => (c.legs[0].path, c.legs[1].path) = (c.legs[1].path, c.legs[0].path));
        Bad("Wrong parent", c => (c.legs[2].path, c.legs[3].path) = (c.legs[3].path, c.legs[2].path));
        Reject("match", () => StageFormat.BindCalibration(calibration, model, new Transform(), bindings));
        var previous = legs[0].position;
        legs[0].position = legs[0].parent.position;
        Reject("Zero or invalid", () => Bind(calibration));
        legs[0].position.x = float.NaN;
        Reject("Non-finite", () => Bind(calibration));
        legs[0].position = previous;
        if (model.motion.version == 1)
        {
            var roundTrip = StageFormat.Parse(StageFormat.Serialize(tracked));
            var both = StageFormat.Bind(roundTrip, root);
            var shared = StageFormat.BindCalibration(calibration, roundTrip, root, both);
            foreach (var role in StageFormat.TrackingLegRoles)
                if (both.Bones[role] != bound.Legs[role] || shared.Legs[role] != both.Bones[role])
                    throw new Exception("Inconsistent leg bindings: " + role);
            var conflict = ReadCalibration();
            conflict.legs[0].path = conflict.legs[1].path + "/other";
            root.EnsurePath(conflict.legs[0].path);
            Reject("Duplicate leg", () => StageFormat.BindCalibration(conflict, roundTrip, root, both));
            var feet = roundTrip.bones.Where(b => b.role.StartsWith("Foot.")).ToArray();
            (feet[0].path, feet[1].path) = (feet[1].path, feet[0].path);
            Reject("Wrong parent", () => StageFormat.Bind(roundTrip, root));
            tracked.bones = tracked.bones.Take(tracked.bones.Length - 1).ToArray();
            Reject("Missing bones role", () => StageFormat.Validate(tracked));
        }
        StageFormat.Bind(model, root);
    }
}
