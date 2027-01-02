using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using RiggingLab.Stage3D.Exporter;
using RiggingLab.Stage3D.Format;
using UnityEngine;
using Object = UnityEngine.Object;

// Editor-only entry point copied to a new project by add-bindings.ps1.
public static class AddBindings
{
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
    const string Manifest = "model.stage3d.json";

    public static void Run() => ExportAll(false);
    public static void AddLegs() => ExportAll(true);

    static void ExportAll(bool legsOnly)
    {
        var project = Directory.GetParent(Application.dataPath).FullName;
        string inputs = Path.Combine(project, "inputs");
        string pending = Path.Combine(project, "pending");
        Directory.CreateDirectory(pending);
        foreach (var source in Directory.GetDirectories(inputs))
            Export(source, Path.Combine(pending, Path.GetFileName(source)), legsOnly);
        Directory.Move(pending, Path.Combine(project, "models"));
        Debug.Log("[Stage3D] Exported verified bindings");
    }

    static void Export(string source, string target, bool legsOnly)
    {
        var model = StageFormat.Parse(Utf8.GetString(File.ReadAllBytes(Path.Combine(source, Manifest))));
        if (Application.unityVersion != model.unityVersion || (!legsOnly && (model.fingers != null || model.sleeves != null)))
            throw new InvalidDataException("Expected an unextended model from the same Unity version");

        var bytes = File.ReadAllBytes(Path.Combine(source, model.bundle));
        using var hash = SHA256.Create();
        if (BitConverter.ToString(hash.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant() != model.sha256)
            throw new InvalidDataException("Mismatched source bundle");

        var bundle = AssetBundle.LoadFromMemory(bytes);
        if (!bundle) throw new InvalidDataException("Unable to load bundle");
        GameObject actor = null;
        try
        {
            actor = Object.Instantiate(bundle.LoadAsset<GameObject>(model.asset));
            var root = actor.transform;
            StageFormat.Bind(model, root);
            var nodes = actor.GetComponentsInChildren<Transform>(true).ToLookup(t => t.name);
            var mapping = new Dictionary<string, Transform>();
            foreach (var line in File.ReadAllLines(Path.Combine(source, "roles.tsv"), Utf8))
            {
                var fields = line.Split('\t');
                if (fields.Length != 2 || nodes[fields[1]].Count() != 1)
                    throw new InvalidDataException("Expected one unique transform for " + fields[0]);
                mapping.Add(fields[0], nodes[fields[1]].Single());
            }
            if (legsOnly)
                model.bones = model.bones.Concat(StageFingerPaths.LegsFromRig(root, mapping)).ToArray();
            else
            {
                var required = StageFormat.FingerRoles;
                if (mapping.Keys.Except(required.Concat(StageFormat.SleeveRoles)).Any())
                    throw new InvalidDataException("Unknown role");
                var fingers = required.ToDictionary(key => key, key => mapping[key]);
                model.fingers = StageFingerPaths.FromRig(root, fingers);
                if (mapping.Count > fingers.Count)
                {
                    var sleeves = StageFormat.SleeveRoles.ToDictionary(key => key, key => mapping[key]);
                    model.sleeves = StageFingerPaths.SleevesFromRig(root, sleeves);
                }
            }
            var text = StageFormat.Serialize(model);
            var bound = StageFormat.Bind(StageFormat.Parse(text), root);
            var added = legsOnly ? bound.Bones.Where(p => StageFormat.TrackingLegRoles.Contains(p.Key))
                : bound.Fingers.Concat(bound.Sleeves);
            if (added.Count() != mapping.Count || added.Any(p => mapping[p.Key] != p.Value))
                throw new InvalidDataException("Binding round trip failed");

            Directory.CreateDirectory(target);
            File.WriteAllBytes(Path.Combine(target, model.bundle), bytes);
            File.WriteAllText(Path.Combine(target, Manifest), text, Utf8);
            Debug.Log($"[Stage3D] Verified {model.modelId}: {bound.Fingers.Count} fingers, {bound.Sleeves.Count} sleeve anchors, {bound.Bones.Count} bones");
        }
        finally
        {
            if (actor) Object.DestroyImmediate(actor);
            bundle.Unload(true);
        }
    }
}
