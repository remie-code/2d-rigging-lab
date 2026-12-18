using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using RiggingLab.Stage3D.Exporter;
using RiggingLab.Stage3D.Format;
using UnityEditor;
using UnityEngine;
using UnityEngine.Rendering;

// The model owner supplies this profile alongside the authoring assets.
public static class RemieExport
{
    [Serializable] class Pose { public Bone[] bones = null; }
    [Serializable] class Bone { public string name = null; public float[] mat = null; }

    public static GameObject Source()
    {
        const string path = "Assets/Remie17Knot/Remie17Knot.prefab";
        var source = AssetDatabase.LoadAssetAtPath<GameObject>(path);
        if (!source) throw new InvalidDataException("Missing source " + path);
        return source;
    }

    static IEnumerable<string> Roles()
    {
        var roles = new List<string> { "Hips", "Spine", "Chest", "Neck", "Head" };
        foreach (string side in new[] { ".L", ".R" })
            foreach (string part in new[] { "UpperLeg", "Shoulder", "UpperArm", "LowerArm", "Hand", "Eye" })
                roles.Add(part + side);
        roles.AddRange(new[] { "TieRoot", "TieChest", "Tie01", "Tie02", "Tie03", "Tie04" });
        void Strand(string name, int count)
        {
            for (int i = 1; i <= count; i++) roles.Add(name + "_" + i);
            roles.Add(name + "_End");
        }
        for (int i = 0; i < 5; i++) Strand("Fall" + i, 6);
        foreach (var side in new[] { "L", "R" })
        {
            Strand("Lock" + side, 4);
            Strand("Flick" + side, 3);
        }
        for (int i = 0; i < 3; i++) Strand("Bangs" + i, 2);
        return roles;
    }

    // Match Phase 1 BuildWave1.ApplyReferencePose. The old Idle file also names
    // hair and skirt bones that were replaced before the GarmentKnot revision.
    static void BakeIdle(Dictionary<string, Transform> rig)
    {
        var bind = rig.ToDictionary(k => k.Key, k => k.Value.localToWorldMatrix);
        var axes = Matrix4x4.zero;
        axes[0, 0] = axes[2, 1] = -1;
        axes[1, 2] = axes[3, 3] = 1;
        var pose = JsonUtility.FromJson<Pose>(File.ReadAllText("Assets/Remie31/Idle.json"));
        if (pose?.bones == null) throw new InvalidDataException("Missing Idle bones");
        var seen = new HashSet<string>();
        foreach (var bone in pose.bones)
        {
            if (string.IsNullOrEmpty(bone?.name) || !seen.Add(bone.name) || bone.mat?.Length != 16 ||
                bone.mat.Any(v => float.IsNaN(v) || float.IsInfinity(v)))
                throw new InvalidDataException("Invalid Idle bone: " + bone?.name);
            if (!rig.TryGetValue(bone.name, out var joint)) continue;
            var rotation = Matrix4x4.zero;
            for (int i = 0; i < 16; i++) rotation[i / 4, i % 4] = bone.mat[i];
            joint.rotation = (axes * rotation * axes.inverse * bind[bone.name]).rotation;
        }
        foreach (string role in Roles().Where(r => !r.Contains("_") && r != "TieChest"))
            if (!seen.Contains(role)) throw new InvalidDataException("Missing Idle bone: " + role);
        foreach (var side in new[] { "L", "R" })
        {
            var sign = side == "L" ? 1 : -1;
            rig["UpperArm." + side].Rotate(Vector3.forward, sign * 4.25f, Space.World);
            rig["LowerArm." + side].Rotate(Vector3.forward, sign * .7f, Space.World);
            rig["Hand." + side].Rotate(Vector3.forward, sign * -13, Space.World);
        }
    }

    public static StageMotionProfile Motion()
    {
        const string path = "Assets/Editor/motion.json";
        try
        {
            return StageFormat.ParseMotion(new UTF8Encoding(false, true).GetString(File.ReadAllBytes(path)));
        }
        catch (Exception e) when (e is IOException || e is InvalidDataException || e is DecoderFallbackException)
        {
            throw new InvalidDataException(path + ": " + e.Message, e);
        }
    }

    public static StageModel Configure(GameObject root)
    {
        if (EditorUtility.IsPersistent(root)) throw new InvalidDataException("Configure a fresh clone only");
        var rig = new Dictionary<string, Transform>();
        foreach (var node in root.GetComponentsInChildren<Transform>(true))
            if (!rig.TryAdd(node.name, node)) throw new InvalidDataException("Duplicate Remie node: " + node.name);
        RolePath Resolve(string role, string name)
        {
            if (!rig.TryGetValue(name, out var node)) throw new InvalidDataException("Missing Remie node: " + name);
            return new RolePath { role = role, path = AnimationUtility.CalculateTransformPath(node, root.transform) };
        }
        var skins = root.GetComponentsInChildren<SkinnedMeshRenderer>(true);
        if (skins.Length != 5) throw new InvalidDataException("Expected five Remie skins");
        foreach (string name in new[] { "Crown", "Hair", "Portrait", "Garment", "Stride" })
        {
            string material = name == "Portrait" ? "Portrait17" : name;
            var skin = skins.SingleOrDefault(s => s.name == "R30_" + name);
            if (!skin || !skin.sharedMesh || skin.bones.Length != 169 || !skin.rootBone || skin.rootBone.name != "Hips" ||
                !skin.sharedMaterial || skin.sharedMaterial.name != material ||
                !skin.sharedMaterial.shader || skin.sharedMaterial.shader.name != "lilToon" ||
                !skin.sharedMaterial.mainTexture || skin.sharedMaterial.mainTexture.name != material)
                throw new InvalidDataException("Unexpected Remie mesh, bones, material or texture: " + name);
            if (name == "Garment" && AssetDatabase.GetAssetPath(skin.sharedMesh) != "Assets/Remie17Knot/GarmentKnot.asset")
                throw new InvalidDataException("Expected GarmentKnot mesh");
        }
        var model = new StageModel {
            schemaVersion = 1, modelId = "remie-v1.7-garmentknot", displayName = "レミエ v1.7 GarmentKnot",
            unityVersion = Application.unityVersion, target = EditorUserBuildSettings.activeBuildTarget.ToString(),
            bundle = "avatar.bundle", asset = "avatar", sha256 = new string('0', 64),
            camera = new StageCamera { heightM = 1.33f, distanceM = 2, verticalFovDeg = 28.6f },
            motion = Motion(),
            bones = Roles().Select(r => Resolve(r, r)).ToArray(),
            renderers = new[] { Resolve("Portrait", "R30_Portrait"), Resolve("Garment", "R30_Garment") },
            shapes = new[] { "Blink", "EyeSmile", "Mouth_A", "Mouth_I", "Mouth_U", "Mouth_E", "Mouth_O" }
                .Select(r => new ShapeBinding { role = r, renderer = "Portrait", name = r }).ToArray()
        };
        BakeIdle(rig);
        return model;
    }

    public static void Setup()
    {
        const BuildTarget target = BuildTarget.StandaloneWindows64;
        PlayerSettings.companyName = "RiggingLabStage3Export";
        PlayerSettings.productName = "RemieExport";
        PlayerSettings.SetApplicationIdentifier(BuildTargetGroup.Standalone, "lab.stage3export.remie");
        PlayerSettings.colorSpace = ColorSpace.Linear;
        PlayerSettings.SetUseDefaultGraphicsAPIs(target, false);
        PlayerSettings.SetGraphicsAPIs(target, new[] { GraphicsDeviceType.Direct3D11 });
    }

    public static void Run()
    {
        Setup();
        var model = StageExporter.Export(Source(), Configure, "../model");
        Debug.Log($"[Stage3D] EXPORTED {model.modelId} {model.sha256} bones={model.bones.Length} shapes={model.shapes.Length} motion={model.motion.version}");
    }
}
