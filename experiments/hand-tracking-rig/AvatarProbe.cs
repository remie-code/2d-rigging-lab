using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using UnityEngine;
using Object = UnityEngine.Object;

public static class AvatarProbe
{
    const string Source = @"C:\workspace\remie\codex\astra-3d-modeling\output\avatar-player-model\remie";
    const string ExpectedHash = "06e4373006af55d616f5fad2583c287c715a849290508161ccb7da830d28ece9";

    [Serializable] class Binding { public string role, path; }
    [Serializable] class Model
    {
        public string displayName, unityVersion, bundle, asset, sha256;
        public Binding[] bones;
    }
    [Serializable] class Report
    {
        public string displayName, unityVersion, sha256;
        public string[] components, boundSleeves;
        public int liveControllers;
        public List<Joint> joints = new List<Joint>();
    }
    [Serializable] class Joint
    {
        public string name, parent;
        public Vector3 position, curlLocal, palmNormalLocal;
        public Quaternion restLocal;
        public List<Influence> skins = new List<Influence>();
    }
    [Serializable] class Influence
    {
        public string renderer;
        public int vertices;
        public float weightSum, maxWeight;
        public List<Sample> samples = new List<Sample>();
    }
    [Serializable] class Sample
    {
        public string axis;
        public int degrees, moved;
        public float maxMm;
    }

    public static void Run()
    {
        var project = Directory.GetParent(Application.dataPath);
        if (!project.Parent.FullName.Equals(@"C:\workspace\remie\private\hand-tracking\product\B", StringComparison.OrdinalIgnoreCase)
            || !Guid.TryParseExact(project.Name, "N", out _))
            throw new InvalidOperationException("Use the isolated probe launcher.");

        Inspect(project, Source, ExpectedHash, "Remie v1.8", "normal");
        Inspect(project, Source + "-furisode", "19a2b2ff893a9809820a04d23bafbf2c694444863ded37aaac038930be6971a6",
            "Remie v1.8 Furisode", "furisode");
    }

    static void Inspect(DirectoryInfo project, string source, string expected, string display, string label)
    {
        var model = JsonUtility.FromJson<Model>(File.ReadAllText(Path.Combine(source, "model.stage3d.json")));
        if (model.unityVersion != Application.unityVersion || model.bundle != "avatar.bundle"
            || model.asset != "avatar" || model.displayName != display)
            throw new InvalidDataException("Unexpected model or Unity version");
        var bytes = File.ReadAllBytes(Path.Combine(source, model.bundle));
        using var hash = SHA256.Create();
        var digest = BitConverter.ToString(hash.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant();
        if (digest != model.sha256 || digest != expected) throw new InvalidDataException("Bundle changed");
        var bundle = AssetBundle.LoadFromMemory(bytes);
        var prefab = bundle.LoadAsset<GameObject>(model.asset);
        var actor = Object.Instantiate(prefab);
        var report = new Report { displayName = model.displayName, sha256 = digest, unityVersion = Application.unityVersion };
        report.components = actor.GetComponentsInChildren<Component>(true)
            .Select(c => c ? c.GetType().FullName : "missing").Distinct().OrderBy(n => n).ToArray();
        report.liveControllers = actor.GetComponentsInChildren<Animator>(true)
            .Count(a => a.enabled || a.runtimeAnimatorController);
        report.boundSleeves = model.bones.Where(b => b.path.Contains("Sode")).Select(b => b.path).ToArray();
        var targets = actor.GetComponentsInChildren<Transform>(true).Where(t => t.name.StartsWith("Sode")).ToList();
        foreach (var side in new[] { ".L", ".R" })
        {
            foreach (var role in new[] { "Shoulder", "UpperArm", "LowerArm", "Hand" })
            {
                var bone = actor.transform.Find(model.bones.Single(b => b.role == role + side).path);
                if (!bone || bone.name != role + side) throw new InvalidDataException(role + side);
                targets.Add(bone);
                if (role == "Hand") targets.AddRange(bone.GetComponentsInChildren<Transform>(true).Where(t => t != bone));
            }
        }
        var joints = targets.ToDictionary(t => t, t => new Joint {
            name = t.name, parent = t.parent.name, position = t.position, restLocal = t.localRotation
        });
        foreach (var side in new[] { ".L", ".R" })
        {
            Vector3 P(string role) => targets.Single(t => t.name == role + side).position;
            // Same handed basis as RenderArms.Driver, expressed in each joint's rest space.
            var across = (P("Index1") - P("Little1")).normalized;
            var curl = across * (side == ".L" ? 1 : -1);
            var normal = Vector3.Cross(P("Middle1") - P("Hand"), across).normalized;
            foreach (var t in targets.Where(t => t.name.EndsWith(side)))
            {
                joints[t].curlLocal = t.InverseTransformDirection(curl);
                joints[t].palmNormalLocal = t.InverseTransformDirection(normal);
            }
        }
        report.joints.AddRange(targets.Select(t => joints[t]));
        foreach (var skin in actor.GetComponentsInChildren<SkinnedMeshRenderer>())
            if (skin.enabled) Measure(skin, joints);
        Object.DestroyImmediate(actor);
        bundle.Unload(true);
        File.WriteAllText(Path.Combine(project.FullName, label + ".json"), JsonUtility.ToJson(report, true));
    }

    static void Measure(SkinnedMeshRenderer skin, Dictionary<Transform, Joint> joints)
    {
        var mesh = skin.sharedMesh;
        var bones = skin.bones;
        var weights = mesh.GetAllBoneWeights();
        var counts = mesh.GetBonesPerVertex();
        if (counts.Length != mesh.vertexCount) throw new InvalidDataException(skin.name);
        var vertices = new Dictionary<Transform, Dictionary<int, float>>();
        int cursor = 0;
        for (int i = 0; i < counts.Length; i++)
        {
            for (int n = 0; n < counts[i]; n++)
            {
                var w = weights[cursor++];
                var bone = bones[w.boneIndex];
                if (!bone || !joints.ContainsKey(bone) || w.weight <= 0) continue;
                if (!vertices.TryGetValue(bone, out var map)) vertices.Add(bone, map = new Dictionary<int, float>());
                map.TryGetValue(i, out float existing);
                map[i] = existing + w.weight;
            }
        }
        if (cursor != weights.Length) throw new InvalidDataException("Invalid weight count");
        if (vertices.Count == 0) return;

        // Convert renderer-local deltas to world metres, including parent scale once.
        var baked = new Mesh();
        skin.BakeMesh(baked, false);
        var rest = baked.vertices;
        foreach (var pair in vertices)
        {
            var bone = pair.Key;
            var map = pair.Value;
            var influence = new Influence {
                renderer = skin.name, vertices = map.Count, weightSum = map.Values.Sum(), maxWeight = map.Values.Max()
            };
            joints[bone].skins.Add(influence);
            var initial = bone.localRotation;
            var axes = new List<Vector3> { Vector3.right, Vector3.up, Vector3.forward };
            if (joints[bone].curlLocal.sqrMagnitude > .99f) axes.Add(joints[bone].curlLocal);
            for (int a = 0; a < axes.Count; a++)
            foreach (var degrees in new[] { -45, -15, 15, 45, 0 })
            {
                bone.localRotation = initial * Quaternion.AngleAxis(degrees, axes[a]);
                skin.BakeMesh(baked, false);
                var posed = baked.vertices;
                var sample = new Sample {
                    axis = new[] { "x", "y", "z", "curl" }[a], degrees = degrees
                };
                foreach (int i in map.Keys)
                {
                    float mm = 1000f * skin.transform.TransformVector(posed[i] - rest[i]).magnitude;
                    if (float.IsNaN(mm) || float.IsInfinity(mm)) throw new InvalidDataException("Invalid vertex");
                    if (mm > 0.1f) sample.moved++;
                    sample.maxMm = Mathf.Max(sample.maxMm, mm);
                }
                influence.samples.Add(sample);
            }
            bone.localRotation = initial;
        }
        Object.DestroyImmediate(baked);
    }
}
