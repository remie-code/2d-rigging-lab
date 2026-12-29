using System;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using RiggingLab.Stage3D.Exporter;
using RiggingLab.Stage3D.Format;
using UnityEngine;
using Object = UnityEngine.Object;

public static class BindProbe
{
    public static void Run()
    {
        var project = Directory.GetParent(Application.dataPath);
        if (!project.Parent.FullName.Equals(@"C:\workspace\remie\private\hand-tracking\product\B", StringComparison.OrdinalIgnoreCase)
            || !Guid.TryParseExact(project.Name, "N", out _)) throw new InvalidOperationException("Use probe.ps1 -Bind");
        Check(project.FullName, "remie", "06e4373006af55d616f5fad2583c287c715a849290508161ccb7da830d28ece9");
        Check(project.FullName, "remie-furisode", "19a2b2ff893a9809820a04d23bafbf2c694444863ded37aaac038930be6971a6");
        File.WriteAllText(Path.Combine(project.FullName, "bind.txt"), "PASS: 2 legacy + 2 finger bindings");
    }

    static void Check(string project, string label, string expected)
    {
        const string manifest = "model.stage3d.json";
        var original = Path.Combine(project, "legacy", label);
        var enhanced = Path.Combine(project, "fingers", label);
        var utf8 = new UTF8Encoding(false, true);
        var model = StageFormat.Parse(utf8.GetString(File.ReadAllBytes(Path.Combine(original, manifest))));
        if (model.fingers != null || model.unityVersion != Application.unityVersion)
            throw new InvalidDataException("Unexpected baseline");
        var bundlePath = Path.Combine(original, model.bundle);
        var bytes = File.ReadAllBytes(bundlePath);
        using var hash = SHA256.Create();
        var digest = BitConverter.ToString(hash.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant();
        if (digest != model.sha256 || digest != expected) throw new InvalidDataException("Bundle changed");
        var bundle = AssetBundle.LoadFromMemory(bytes);
        var actor = Object.Instantiate(bundle.LoadAsset<GameObject>(model.asset));
        try
        {
            var baseline = StageFormat.Bind(model, actor.transform);
            if (baseline.Fingers.Count != 0) throw new InvalidDataException("Unexpected fingers");
            // The two W0 fixtures happen to share these names. Production gets an explicit map.
            var nodes = actor.GetComponentsInChildren<Transform>(true);
            var joints = StageFormat.FingerRoles.ToDictionary(role => role, role => nodes.Single(n => n.name == role));
            model.fingers = StageFingerPaths.FromRig(actor.transform, joints);
            if (label == "remie-furisode")
            {
                var sleeves = StageFormat.SleeveRoles.ToDictionary(role => role, role => {
                    string name = "Sode" + role.Last() + (role.StartsWith("SleeveEnd.") ? "_End" : "_1");
                    return nodes.Single(n => n.name == name);
                });
                model.sleeves = StageFingerPaths.SleevesFromRig(actor.transform, sleeves);
            }
            Directory.CreateDirectory(enhanced);
            File.Copy(bundlePath, Path.Combine(enhanced, model.bundle));
            var path = Path.Combine(enhanced, manifest);
            File.WriteAllText(path, StageFormat.Serialize(model), utf8);
            var bound = StageFormat.Bind(StageFormat.Parse(utf8.GetString(File.ReadAllBytes(path))), actor.transform);
            if (bound.Fingers.Count != 30 || joints.Any(p => bound.Fingers[p.Key] != p.Value))
                throw new InvalidDataException("Finger mapping changed");
            if (bound.Sleeves.Count != (label == "remie-furisode" ? 4 : 0))
                throw new InvalidDataException("Sleeve mapping changed");
            Debug.Log("PASS legacy and finger bindings: " + label);
        }
        finally
        {
            Object.DestroyImmediate(actor);
            bundle.Unload(true);
        }
    }
}
