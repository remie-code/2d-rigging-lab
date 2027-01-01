using System;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Format;
using UnityEngine;

static partial class FormatTests
{
    static int rejected;
    static string fixture;
    static StageModel Read() => StageFormat.Parse(fixture);

    static void Reject(string expected, Action run)
    {
        try { run(); }
        catch (InvalidDataException error) when (error.Message.Contains(expected))
        {
            rejected++;
            return;
        }
        throw new Exception("Expected rejection mentioning " + expected);
    }

    static void Invalid(string expected, Action<StageModel> change)
    {
        var model = Read();
        change(model);
        Reject(expected, () => StageFormat.Validate(model));
    }

    static void ParseManifest()
    {
        string source = fixture.Replace("\r\n", "\n");
        // Reorder and compact the first two fields, vary whitespace and use a JSON exponent.
        var reordered = source.Replace("\"schemaVersion\": 1,\n  \"modelId\": \"sample-3d\"",
            "\"modelId\":\"sample-3d\",\t\"schemaVersion\":1").Replace("1.33", "133e-2");
        var parsed = StageFormat.Parse("\n\t" + reordered + "\r\n ");
        if (reordered.IndexOf("modelId") > reordered.IndexOf("schemaVersion") || parsed.camera.heightM != 1.33f)
            throw new Exception("Property order or numeric value changed");
        var escaped = StageFormat.Parse(source.Replace("合成モデル", @"\u5408成モデル\/\\"));
        if (escaped.displayName != "合成モデル/\\") throw new Exception("JSON escape handling");

        void Bad(string input, string expected) => Reject(expected, () => StageFormat.Parse(input));
        Bad(null, "Empty manifest");
        Bad("", "Empty manifest");
        Bad("\uFEFF" + source, "Unexpected UTF-8 BOM");
        Bad(" {", "Invalid manifest JSON");
        Bad(source + "{}", "Invalid manifest JSON");
        Bad(source.Replace("\"schemaVersion\": 1", "\"schemaVersion\": 1, \"schemaVersion\": 1"), "already exists");
        Bad(source.Replace("\"heightM\": 1.33", "\"heightM\": 1.33, \"heightM\": 1.33"), "already exists");
        Bad(source.Replace("\"heightM\": 1.33,", ""), "Missing field camera.heightM");
        Bad(source.Replace("\"heightM\": 1.33", "\"heightM\": \"1.33\""), "Expected Single at camera.heightM");
        Bad(source.Replace("\"heightM\": 1.33", "\"heightM\": null"), "Expected Single at camera.heightM");
        Bad(source.Replace("\"modelId\": \"sample-3d\"", "\"modelId\": 123"), "Expected String at modelId");
        Bad(source.Replace("\"schemaVersion\": 1", "\"schemaVersion\": 1.0"), "Expected Int32 at schemaVersion");
        Bad(source.Replace("\"schemaVersion\": 1", "\"schemaVersion\": 99999999999"), "Invalid manifest JSON");
        Bad(source.Replace("\"schemaVersion\": 1", "\"schemaVersion\": 2"), "Expected schemaVersion");
        Bad(source.Replace("\"target\":", "\"Target\":true, \"target\":"), "Unexpected manifest fields");
        Bad(source.Replace("\"distanceM\":", "\"extra\":0, \"distanceM\":"), "Unexpected manifest fields at camera");
        Bad(source.Replace("\"role\": \"Hips\"", "\"role\": false"), "Expected String at bones[0].role");
        Bad(source.Replace("\"bones\": [", "\"bones\": [null,"), "Expected RolePath at bones[0]");
        Bad(source.Replace("\"modelId\"", "modelId"), "Invalid JSON token");
        Bad(source.Replace("\"modelId\"", "'modelId'"), "Invalid JSON token");
        Bad(source.Replace("sample-3d", "sample\n3d"), "Invalid JSON token");
        Bad(source.Replace("sample-3d", @"sample\'3d"), "Invalid JSON token");
        Bad(source.Replace("1.33", "1.33,"), "Invalid manifest JSON");
        Bad(source.Replace("28.6", "28.6,"), "Invalid JSON token");
        Bad("/* comment */" + source, "Invalid JSON token");
        foreach (string number in new[] { "01", "0x01", ".1", "1.", "+1", "NaN", "Infinity" })
            Bad(source.Replace("1.33", number), "Invalid JSON token");
    }

    static void BlinkSensitivity()
    {
        var existing = Read();
        if (existing.motion.face.blinkSensitivity != 1.15f) throw new Exception("Default blink sensitivity");
        var model = JObject.Parse(fixture);
        var face = model["motion"]["face"];
        face["blinkSensitivity"] = .75;
        var adjusted = StageFormat.Parse(model.ToString());
        if (StageFormat.Parse(StageFormat.Serialize(adjusted)).motion.face.blinkSensitivity != .75f ||
            Read().motion.face.blinkSensitivity != 1.15f || existing.motion.face.blinkSensitivity != 1.15f)
            throw new Exception("Model-specific blink sensitivity");
        foreach (var value in new JToken[] { -0.1, 2.1, "1.15", JValue.CreateNull() })
        {
            face["blinkSensitivity"] = value;
            Reject("blinkSensitivity", () => StageFormat.Parse(model.ToString()));
        }
        face["blinkSensitivity"] = 1;
        face["extra"] = 0;
        Reject("Unexpected manifest fields", () => StageFormat.Parse(model.ToString()));
    }

    static void ParseMotionAndMigration()
    {
        var current = JObject.Parse(fixture);
        var motion = (JObject)current["motion"];
        if (StageFormat.ParseExisting(fixture).motion.version != 1 ||
            StageFormat.ParseMotion(motion.ToString()).version != 1)
            throw new Exception("Failed to read current model and motion profile");

        current.Remove("motion");
        var legacy = StageFormat.ParseExisting(current.ToString());
        if (legacy.motion != null || legacy.modelId != Read().modelId || legacy.bones.Length != 85)
            throw new Exception("Failed to preserve existing Wave 1 output");
        Reject("Missing field motion", () => StageFormat.Parse(current.ToString()));
        Reject("Missing motion", () => StageFormat.Validate(legacy));
        Reject("Missing motion", () => StageFormat.Bind(legacy, new Transform()));
        Reject("Unexpected UTF-8 BOM", () => StageFormat.ParseExisting("\uFEFF" + current.ToString()));
        current["Motion"] = motion;
        Reject("Unexpected manifest fields", () => StageFormat.ParseExisting(current.ToString()));
        current.Remove("Motion");
        current["sha256"] = "bad";
        Reject("sha256", () => StageFormat.ParseExisting(current.ToString()));
        current["sha256"] = legacy.sha256;
        ((JObject)current["camera"]).Remove("heightM");
        Reject("Missing field camera.heightM", () => StageFormat.ParseExisting(current.ToString()));

        // Once motion exists, the exporter must reject every malformed profile too.
        current = JObject.Parse(fixture);
        void InvalidMotion(JToken profile, string reason)
        {
            current["motion"] = profile;
            Reject(reason, () => StageFormat.Parse(current.ToString()));
            Reject(reason, () => StageFormat.ParseExisting(current.ToString()));
        }
        InvalidMotion(JValue.CreateNull(), "Expected StageMotionProfile at motion");
        InvalidMotion(new JObject(), "Missing field motion.");
        motion["version"] = 2;
        InvalidMotion(motion, "version");
        Reject("version", () => StageFormat.ParseMotion(motion.ToString()));
        motion["version"] = "1";
        InvalidMotion(motion, "Expected Int32 at motion.version");
        Reject("Expected Int32 at version", () => StageFormat.ParseMotion(motion.ToString()));
        motion["version"] = 1;
        motion["body"]["headMinDeg"][0] = "0";
        InvalidMotion(motion, "Expected Single at motion.body.headMinDeg[0]");
        Reject("Expected Single at body.headMinDeg[0]", () => StageFormat.ParseMotion(motion.ToString()));
        ((JObject)motion["body"]).Remove("headMinDeg");
        InvalidMotion(motion, "Missing field motion.body.headMinDeg");
        Reject("Missing field body.headMinDeg", () => StageFormat.ParseMotion(motion.ToString()));
        Reject("Unexpected UTF-8 BOM", () => StageFormat.ParseMotion("\uFEFF" + motion.ToString()));
        Reject("already exists", () => StageFormat.ParseMotion("{\"version\":1,\"version\":1}"));
    }

    static void ValidateManifest()
    {
        StageFormat.Validate(Read());
        var limits = Read();
        limits.modelId = "1.-_" + new string('z', 124);
        limits.displayName = new string('字', 128);
        limits.camera.heightM = 0;
        Array.Reverse(limits.bones);
        StageFormat.Validate(limits);

        Reject("stage model", () => StageFormat.Validate(null));
        Invalid("schemaVersion", m => m.schemaVersion = 2);
        foreach (var id in new[] { null, "", "-id", "a\n", "a/b", "é", new string('a', 129) })
            Invalid("modelId", m => m.modelId = id);
        foreach (var name in new[] { null, "", " name", "name　", "\uFEFFtest", "a\tb", "a\u007fb", new string('x', 129) })
            Invalid("displayName", m => m.displayName = name);
        Invalid("unityVersion", m => m.unityVersion = "2022.3");
        Invalid("target", m => m.target = "Android");
        Invalid("bundle", m => m.bundle = "../avatar.bundle");
        Invalid("asset", m => m.asset = "Avatar");
        Invalid("sha256", m => m.sha256 = m.sha256.ToUpperInvariant());
        Invalid("sha256", m => m.sha256 += "\n");
        Invalid("sha256", m => m.sha256 = m.sha256.Substring(1));
        Invalid("camera", m => m.camera = null);
        Invalid("heightM", m => m.camera.heightM = float.NaN);
        Invalid("distanceM", m => m.camera.distanceM = float.PositiveInfinity);
        Invalid("distanceM", m => m.camera.distanceM = 0);
        Invalid("verticalFovDeg", m => m.camera.verticalFovDeg = float.NegativeInfinity);
        Invalid("verticalFovDeg", m => m.camera.verticalFovDeg = 180);
        Invalid("verticalFovDeg", m => m.camera.verticalFovDeg = 0);
        Invalid("bones", m => m.bones = null);
        Invalid("bones[0]", m => m.bones[0] = null);
        Invalid("Hips", m => m.bones = m.bones.Skip(1).ToArray());
        Invalid("Spine", m => m.bones[0].role = "Spine");
        Invalid("UnknownRole", m => m.bones[0].role = "UnknownRole");
        foreach (var path in new[] { null, "", "/a", "a/", "a//b", "a/./b", "../a", "a\\b", "a/\0" })
            Invalid("Hips", m => m.bones[0].path = path);
        Invalid("Duplicate path", m => m.bones[1].path = m.bones[0].path);
        Invalid("Garment", m => m.renderers = m.renderers.Take(1).ToArray());
        Invalid("Portrait", m => m.renderers[1].role = "Portrait");
        Invalid("Blink", m => m.shapes = m.shapes.Skip(1).ToArray());
        Invalid("EyeSmile", m => m.shapes[0].role = "EyeSmile");
        Invalid("Blink", m => m.shapes[0].renderer = "Garment");
        Invalid("Blink", m => m.shapes[0].name = "");
        Invalid("Duplicate shape", m => m.shapes[0].name = m.shapes[1].name);
    }

    static RolePath[] FingerPaths(StageModel model)
    {
        var paths = new System.Collections.Generic.List<RolePath>();
        foreach (string side in new[] { ".L", ".R" })
        foreach (string digit in new[] { "Thumb", "Index", "Middle", "Ring", "Little" })
        {
            var path = model.bones.Single(b => b.role == "Hand" + side).path;
            for (int i = 1; i <= 3; i++)
            {
                path += "/custom" + paths.Count;
                paths.Add(new RolePath { role = digit + i + side, path = path });
            }
        }
        return paths.ToArray();
    }

    static void FingerBindings(StageModel model, Transform root, SkinnedMeshRenderer skin)
    {
        if (StageFormat.Serialize(model).Contains("\"fingers\"") || StageFormat.Bind(model, root).Fingers.Count != 0)
            throw new Exception("Legacy model gained fingers");
        var json = JObject.Parse(fixture);
        json["fingers"] = JValue.CreateNull();
        Reject("fingers", () => StageFormat.Parse(json.ToString()));
        json["fingers"] = new JArray();
        Reject("fingers", () => StageFormat.Parse(json.ToString()));

        var paths = FingerPaths(model);
        model.fingers = paths.Take(29).ToArray();
        Reject("Little3.R", () => StageFormat.Validate(model));
        model.fingers = paths.AsEnumerable().Reverse().ToArray();
        var first = model.fingers[0];
        first.role = "Thumb1.L";
        Reject("duplicate", () => StageFormat.Validate(model));
        first.role = "Little3.R";
        string saved = first.path;
        first.path = model.bones[0].path;
        Reject("Duplicate path", () => StageFormat.Validate(model));
        first.path = "../outside";
        Reject("Invalid path", () => StageFormat.Validate(model));
        first.path = saved;
        var transforms = model.fingers.Select(f => root.EnsurePath(f.path)).ToArray();
        Reject("absent from skin", () => StageFormat.Bind(model, root));
        var bones = skin.bones;
        skin.bones = bones.Concat(transforms).ToArray();
        skin.sharedMesh.bindposeCount = skin.bones.Length;
        var bound = StageFormat.Bind(StageFormat.Parse(StageFormat.Serialize(model)), root);
        if (bound.Fingers.Count != 30 || bound.Fingers[first.role] != transforms[0] || bound.Bones.Count != model.bones.Length)
            throw new Exception("Finger round trip");
        var calibrated = StageFormat.BindCalibration(StageFormat.ParseCalibration(calibrationFixture), model, root, bound);
        if (!calibrated.HasChinRight || !calibrated.HasPlantedFeet)
            throw new Exception("Expected finger and leg bindings to enable contact and planted feet");
        first.path = model.bones.Single(b => b.role == "Hand.L").path + "/wrong";
        root.EnsurePath(first.path);
        Reject("Wrong parent", () => StageFormat.Bind(model, root));
        first.path = saved;
        transforms[0].position = transforms[0].parent.position;
        Reject("Zero or invalid", () => StageFormat.Bind(model, root));
        model.fingers = null;
        skin.bones = bones;
        skin.sharedMesh.bindposeCount = bones.Length;
    }

    static void SleeveBindings(StageModel model, Transform root, SkinnedMeshRenderer skin)
    {
        if (StageFormat.Serialize(model).Contains("\"sleeves\"") || StageFormat.Bind(model, root).Sleeves.Count != 0)
            throw new Exception("Legacy model gained sleeves");
        var json = JObject.Parse(fixture);
        json["sleeves"] = JValue.CreateNull();
        Reject("sleeves", () => StageFormat.Parse(json.ToString()));
        json["sleeves"] = new JArray();
        Reject("sleeves", () => StageFormat.Parse(json.ToString()));

        string PathFor(string side) => model.bones.Single(b => b.role == "LowerArm" + side).path + "/cloth";
        model.sleeves = StageFormat.SleeveRoles.Select(role => new RolePath {
            role = role,
            path = PathFor(role.Substring(role.Length - 2)) + (role.StartsWith("SleeveEnd.") ? "/joint/tip" : "")
        }).ToArray();
        foreach (var sleeve in model.sleeves) root.EnsurePath(sleeve.path);
        Reject("absent from skin", () => StageFormat.Bind(model, root));
        var bones = skin.bones;
        skin.bones = bones.Concat(new[] { root.EnsurePath(PathFor(".L")), root.EnsurePath(PathFor(".R")) }).ToArray();
        skin.sharedMesh.bindposeCount = skin.bones.Length;
        var bound = StageFormat.Bind(StageFormat.Parse(StageFormat.Serialize(model)), root);
        if (bound.Sleeves.Count != 4 || bound.Fingers.Count != 0)
            throw new Exception("Sleeves must not require fingers");
        var left = model.sleeves.Single(e => e.role == "Sleeve.L");
        var tip = model.sleeves.Single(e => e.role == "SleeveEnd.L");
        string saved = tip.path;
        tip.path = left.path;
        Reject("Duplicate path", () => StageFormat.Validate(model));
        tip.path = PathFor(".R") + "/joint";
        Reject("Invalid sleeve end", () => StageFormat.Bind(model, root));
        tip.path = saved;
        var end = root.EnsurePath(tip.path);
        end.position = root.EnsurePath(left.path).position;
        Reject("Invalid sleeve end", () => StageFormat.Bind(model, root));
        left.path = PathFor(".R") + "/other";
        root.EnsurePath(left.path);
        Reject("Wrong parent", () => StageFormat.Bind(model, root));
        model.sleeves = null;
        skin.bones = bones;
        skin.sharedMesh.bindposeCount = bones.Length;
    }

    static Transform Scene(StageModel model)
    {
        var root = new Transform();
        var rig = model.bones.ToDictionary(b => b.role, b => root.EnsurePath(b.path));
        foreach (var entry in model.renderers)
        {
            var names = model.shapes.Where(s => s.renderer == entry.role).Select(s => s.name).Reverse().ToArray();
            var joints = rig.Where(p => p.Key != "TieChest").Select(p => p.Value).ToArray();
            var node = root.EnsurePath(entry.path);
            var skin = new SkinnedMeshRenderer {
                name = node.name, transform = node, rootBone = rig["Hips"], bones = joints,
                sharedMesh = new Mesh { names = names, bindposeCount = joints.Length }
            };
            node.skins = new[] { skin };
        }
        return root;
    }

    static void BindScene()
    {
        var model = Read();
        var root = Scene(model);
        var bindings = StageFormat.Bind(model, root);
        var rig = bindings.Bones;
        if (bindings.Bones.Count != 85 || bindings.Renderers.Count != 2 || bindings.Shapes.Count != 7 ||
            bindings.Bones["Tie04"] != rig["Tie04"] || bindings.Shapes["Blink"] != 6 ||
            bindings.Renderers["Portrait"] != root.EnsurePath("Skins/face").skins.Single())
            throw new Exception("Incorrect binding result");

        TestCalibration(model, root, bindings);
        FingerBindings(model, root, bindings.Renderers["Portrait"]);
        SleeveBindings(model, root, bindings.Renderers["Garment"]);
        void Fail(string target) => Reject(target, () => StageFormat.Bind(model, root));
        Reject("root", () => StageFormat.Bind(model, null));
        var end = rig["Fall0_End"];
        var original = end.position;
        end.position = end.parent.position;
        Fail("Zero or invalid link length for Fall0_End");
        end.position.x = float.PositiveInfinity;
        Fail("Non-finite transform for Fall0_End");
        end.position = original;
        var tie = model.bones.Single(b => b.role == "Tie04");
        string path = tie.path;
        tie.path = "Rig/missing";
        Fail("Missing path for Tie04");
        tie.path = "Rig/wrong";
        root.EnsurePath(tie.path);
        Fail("Wrong parent for Tie04");
        tie.path = path;
        var portrait = root.EnsurePath("Skins/face");
        var skinRef = portrait.skins.Single();
        var animator = new Animator();
        root.extra = new Component[] { null };
        Fail("Missing or unsupported component");
        root.extra[0] = animator;
        animator.enabled = true;
        Fail("Animator must be disabled");
        animator.enabled = false;
        animator.runtimeAnimatorController = new GameObject();
        Fail("without a controller");
        animator.runtimeAnimatorController = null;
        skinRef.updateWhenOffscreen = false;
        Fail("invalid renderer");
        skinRef.updateWhenOffscreen = true;
        portrait.gameObject.activeSelf = false;
        Fail("Inactive renderer");
        portrait.gameObject.activeSelf = true;
        var bones = skinRef.bones;
        var bone = bones[0];
        bones[0] = bones[1];
        Fail("Invalid skin bone references");
        bones[0] = new Transform();
        Fail("Invalid skin bone references");
        bones[0] = rig["TieChest"];
        var garment = bindings.Renderers["Garment"];
        garment.bones[0] = rig["TieChest"];
        Fail("Role absent from skin bones");
        garment.bones[0] = bones[0] = bone;
        var materials = skinRef.sharedMaterials;
        skinRef.sharedMaterials = Array.Empty<Material>();
        Fail("Material count");
        skinRef.sharedMaterials = materials;
        var mat = materials[0];
        materials[0] = null;
        Fail("Missing or unsaved material");
        materials[0] = mat;
        mat.shader.isSupported = false;
        Fail("Unsupported shader");
        mat.shader.isSupported = true;
        mat.shader.name = "Hidden/InternalErrorShader";
        Fail("Unsupported shader");
        mat.shader.name = "supported";
        mat.mainTexture = null;
        Fail("Missing or unsaved main texture");
        mat.mainTexture = new Texture();
        StageFormat.Bind(model, root);
        skinRef.sharedMesh.names[6] = "different";
        Fail("Missing Blink");
        skinRef.sharedMesh = null;
        Fail("Portrait");
        portrait.skins = Array.Empty<SkinnedMeshRenderer>();
        Fail("Portrait");
        root.Add("Rig");
        Fail("Ambiguous path for Hips");
    }

    static void PivotModel()
    {
        var model = Read();
        StageFormat.Parse(StageFormat.Serialize(model));
        var swing = new StageSwing { role = "Bob", parent = "Head", lengthM = .1f,
            frequencyHz = 2, damping = .35f, inertia = .8f, gravity = .2f, limitDeg = 7 };
        var motion = model.motion;
        motion.hair = null;
        motion.tie = null;
        motion.version = 2;
        motion.swings = new[] { swing };
        model.bones = StageFormat.RequiredBones(motion).Select(role =>
            new RolePath { role = role, path = "Rig/" + role }).ToArray();
        model.renderers = model.renderers.Append(new RolePath { role = "Ink", path = "outline" }).ToArray();
        model.shapes = StageFormat.RequiredShapes(motion).Select(role => new ShapeBinding {
            role = role, renderer = role.StartsWith("Ink_") ? "Ink" : "Portrait",
            name = role.Replace("Ink_", "Mouth_") }).ToArray();
        string json = StageFormat.Serialize(model);
        if (StageFormat.Parse(json).bones.Length != 16 || model.shapes.Length != 19)
            throw new Exception("Pivot topology");
        var bad = JObject.Parse(json);
        bad["motion"]["hair"] = null;
        Reject("version", () => StageFormat.Parse(bad.ToString()));
        swing.damping = float.NaN;
        Reject("damping", () => StageFormat.Validate(model));
        swing.damping = .35f;
        swing.parent = "Bob";
        Reject("parent", () => StageFormat.Validate(model));
        swing.parent = "Head";
        motion.swings = new[] { swing, swing };
        Reject("Duplicate", () => StageFormat.Validate(model));
        motion.swings = new[] { swing };
        model.shapes.Last().renderer = "Portrait";
        Reject("requires renderer Ink", () => StageFormat.Validate(model));
    }

    internal static void Main(string[] args)
    {
        if (args[0] == "--distribution")
        {
            TestDistribution(args[1], args[2]);
            return;
        }
        fixture = File.ReadAllText(args[0]);
        var directory = Path.GetDirectoryName(args[0]);
        calibrationFixture = File.ReadAllText(Path.Combine(directory, "valid.calibration.json"));
        ParseManifest();
        BlinkSensitivity();
        ParseMotionAndMigration();
        ValidateManifest();
        BindScene();
        PivotModel();
        ExpressionModels(directory);
        CalibrationFormat();
        MotionLibrary(directory);
        Console.WriteLine($"PASS: v1 and v2 bindings, limits, serialization and {rejected} rejections.");
    }
}
