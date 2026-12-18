using System;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using RiggingLab.Stage3D.Exporter;
using RiggingLab.Stage3D.Format;
using UnityEditor;
using UnityEngine;
using Object = UnityEngine.Object;

// Editor batch tests. Only the cloned objects and this run's output may be changed.
public static partial class ExportTests
{
    const string ModelId = "remie-v1.7-garmentknot";
    const string Manifest = "model.stage3d.json";
    const string Bundle = "avatar.bundle";

    static void Require(bool condition, string reason)
    {
        if (!condition) throw new Exception(reason);
    }

    static string Hash(string file)
    {
        using var sha = SHA256.Create();
        using var input = File.OpenRead(file);
        return BitConverter.ToString(sha.ComputeHash(input)).Replace("-", "").ToLowerInvariant();
    }

    static string Fingerprint(string directory)
    {
        Require(Directory.GetFileSystemEntries(directory).Length == 2, "Expected a standalone pair");
        return Hash(Path.Combine(directory, Manifest)) + " " + Hash(Path.Combine(directory, Bundle));
    }

    static SkinnedMeshRenderer Face(GameObject avatar) =>
        avatar.GetComponentsInChildren<SkinnedMeshRenderer>(true).Single(s => s.name == "R30_Portrait");

    // These local rotations and world positions are from the independent Wave 0 Avatar.prefab.
    // The six arm rotations detect omitted or double-applied post-Idle corrections.
    static void CheckPose(GameObject avatar)
    {
        var rig = avatar.GetComponentsInChildren<Transform>(true).ToDictionary(t => t.name);
        void Rotation(string name, float x, float y, float z, float w)
        {
            Require(Quaternion.Angle(rig[name].localRotation, new Quaternion(x, y, z, w)) < .1f, name);
        }
        Rotation("UpperArm.L", -.54947335f, .10544217f, .00140005f, .82882994f);
        Rotation("UpperArm.R", -.5494734f, -.10544199f, -.00140032f, .82882994f);
        Rotation("LowerArm.L", .04251894f, -.00302093f, .02816231f, .99869406f);
        Rotation("LowerArm.R", .04251888f, .00302099f, -.02816222f, .9986941f);
        Rotation("Hand.L", .13873242f, .00011515f, .0915357f, .98609054f);
        Rotation("Hand.R", .13873255f, -.00011531f, -.0915356f, .98609054f);
        Require(Vector3.Distance(rig["Head"].position, new Vector3(0, 1.380578f, -.0144f)) < .0001f, "Head");
        Require(Vector3.Distance(rig["Hand.L"].position, new Vector3(-.217483f, .881603f, .042818f)) < .0001f, "Hand.L");
        Require(Vector3.Distance(rig["Fall2_End"].position, new Vector3(0, .694798f, -.163f)) < .0001f, "Fall2_End");
    }

    static void Inspect(string directory, StageModel result, int sortingOrder, float breathPeriod = 4.6f)
    {
        var json = File.ReadAllText(Path.Combine(directory, Manifest), new UTF8Encoding(false, true));
        var model = StageFormat.Parse(json);
        CheckMotion(model, breathPeriod);
        string file = Path.Combine(directory, Bundle);
        Require(model.modelId == ModelId && model.displayName == result.displayName &&
                model.schemaVersion == 1 && model.unityVersion == "2022.3.22f1" &&
                model.target == "StandaloneWindows64" && model.bundle == Bundle && model.asset == "avatar" &&
                model.sha256 == result.sha256 && model.sha256 == Hash(file), "Envelope or file hash");
        Require(model.camera.heightM == 1.33f && model.camera.distanceM == 2f &&
                model.camera.verticalFovDeg == 28.6f, "Camera");
        var bundle = AssetBundle.LoadFromFile(file);
        Require(bundle && bundle.GetAllAssetNames().Single() == "avatar", "Expected one avatar asset");
        try
        {
            var avatar = bundle.LoadAsset<GameObject>("avatar");
            Require(avatar && avatar.GetComponentsInChildren<Component>(true).All(c => c && !(c is MonoBehaviour)) &&
                    avatar.GetComponentsInChildren<Animator>(true).All(a => !a.enabled), "Scripts or Animator");
            StageFormat.Bind(model, avatar.transform);
            CheckPose(avatar);
            var skins = avatar.GetComponentsInChildren<SkinnedMeshRenderer>();
            Require(skins.Length == 5 && Face(avatar).sortingOrder == sortingOrder, "Skin count or stale bundle");
            foreach (var skin in skins)
            {
                var mat = skin.sharedMaterials.Single();
                Require(skin.sharedMesh && skin.enabled && skin.updateWhenOffscreen &&
                        skin.bones.Length == 169 && skin.bones.All(b => b) &&
                        mat && mat.mainTexture && mat.shader && mat.shader.name.Contains("lilToon"), skin.name);
            }
            Require(model.bones.Length == 85 && model.bones.Select(b => b.role).Distinct().Count() == 85 &&
                    model.bones.All(b => avatar.transform.Find(b.path).name == b.role), "Bone bindings");
            foreach (var role in new[] { "Portrait", "Garment" })
            {
                var path = model.renderers.Single(r => r.role == role).path;
                Require(avatar.transform.Find(path).GetComponent<SkinnedMeshRenderer>().name == "R30_" + role, role);
            }
            foreach (var role in new[] { "Blink", "EyeSmile", "Mouth_A", "Mouth_I", "Mouth_U", "Mouth_E", "Mouth_O" })
            {
                var shape = model.shapes.Single(s => s.role == role);
                Require(shape.renderer == "Portrait" && shape.name == role &&
                        Face(avatar).sharedMesh.GetBlendShapeIndex(shape.name) >= 0, role);
            }
            Debug.Log($"[ExportTests] inspected {model.modelId} {model.sha256} order={sortingOrder} pose=ok skins=5 bones=85 shapes=7");
        }
        finally { bundle.Unload(true); }
    }

    static void Reject<T>(string test, Action action, string expected = "") where T : Exception
    {
        try { action(); }
        catch (T error)
        {
            Require(!string.IsNullOrWhiteSpace(error.Message) &&
                    error.Message.IndexOf(expected, StringComparison.OrdinalIgnoreCase) >= 0,
                    test + " unexpected diagnostic: " + error.Message);
            Debug.Log($"[ExportTests] rejected {test}: {error.Message}");
            return;
        }
        throw new Exception(test + " unexpectedly accepted");
    }

    static void CheckValidation(GameObject source)
    {
        var avatar = Object.Instantiate(source);
        try
        {
            avatar.GetComponent<Animator>().enabled = false;
            avatar.GetComponent<Animator>().runtimeAnimatorController = null;
            foreach (var skin in avatar.GetComponentsInChildren<SkinnedMeshRenderer>(true))
                skin.updateWhenOffscreen = true;
            var model = RemieExport.Configure(avatar);
            StageExporter.ValidateAvatar(avatar, model);
            void Invalid(string label, Action<GameObject, StageModel> corrupt, string expected)
            {
                var copy = Object.Instantiate(avatar);
                try
                {
                    var bad = JsonUtility.FromJson<StageModel>(JsonUtility.ToJson(model));
                    corrupt(copy, bad);
                    Reject<InvalidDataException>(label, () => StageExporter.ValidateAvatar(copy, bad), expected);
                }
                finally { Object.DestroyImmediate(copy); }
            }
            Invalid("schema", (_, m) => m.schemaVersion++, "schemaVersion");
            Invalid("unity-version", (_, m) => m.unityVersion = "2021.3.0f1", "unityVersion");
            Invalid("target", (_, m) => m.target = "Android", "target");
            Invalid("bundle-path", (_, m) => m.bundle = "../avatar.bundle", "bundle");
            Invalid("digest", (_, m) => m.sha256 = "0", "sha256");
            Invalid("camera", (_, m) => m.camera.distanceM = float.NaN, "camera");
            Invalid("missing-motion", (_, m) => m.motion = null, "motion");
            Invalid("motion-version", (_, m) => m.motion.version++, "version");
            Invalid("motion-period", (_, m) => m.motion.body.breathPeriodSec = 0, "breathPeriodSec");
            Invalid("motion-nonfinite", (_, m) => m.motion.hair.endDamping[0] = float.NaN, "endDamping");
            Invalid("motion-array", (_, m) => m.motion.face.vowelReferences = new float[1], "vowelReferences");
            Invalid("motion-tie", (_, m) => m.motion.tie.pendulumM[1] = m.motion.tie.pendulumM[0], "pendulumM");
            Invalid("missing-role", (_, m) => m.bones = m.bones.Where(b => b.role != "Head").ToArray(), "Head");
            Invalid("duplicate-role", (_, m) => m.bones[0].role = m.bones[1].role, "duplicate");
            Invalid("unsafe-path", (_, m) => m.bones[0].path = "../Head", "Invalid path");
            Invalid("unknown-bone", (_, m) => m.bones[0].path = "Missing", "Missing path");
            Invalid("duplicate-path", (_, m) => m.bones[0].path = m.bones[1].path, "Duplicate path");
            Invalid("wrong-shape", (_, m) => m.shapes[0].name = "Missing", "Portrait");
            Invalid("wrong-renderer", (_, m) => m.shapes[0].renderer = "Garment", "Portrait");
            Invalid("wrong-parent", (_, m) =>
            {
                var joint = m.bones.Single(b => b.role == "Tie01");
                var anchor = m.bones.Single(b => b.role == "TieChest");
                (joint.path, anchor.path) = (anchor.path, joint.path);
            }, "Wrong parent");
            Invalid("zero-length", (a, m) =>
                a.transform.Find(m.bones.Single(b => b.role == "Fall2_End").path).localPosition = Vector3.zero, "Fall2_End");
            Invalid("ambiguous-path", (a, m) =>
            {
                var head = a.transform.Find(m.bones.Single(b => b.role == "Head").path);
                new GameObject(head.name).transform.SetParent(head.parent);
            }, "Ambiguous");
            Invalid("animator", (a, _) => a.GetComponent<Animator>().enabled = true, "Animator");
            Invalid("component", (a, _) => a.AddComponent<Camera>(), "component");
            Invalid("mesh", (a, _) => Face(a).sharedMesh = null, "mesh");
            Invalid("material", (a, _) => Face(a).sharedMaterial = null, "material");
            Invalid("skin-bone", (a, _) =>
            {
                var bones = Face(a).bones;
                bones[0] = null;
                Face(a).bones = bones;
            }, "bone");
            // A transient material would fail the persistence check before the texture is inspected.
            var path = AssetDatabase.GenerateUniqueAssetPath("Assets/Stage3DTest.mat");
            var material = new Material(Face(avatar).sharedMaterial);
            AssetDatabase.CreateAsset(material, path);
            try
            {
                Face(avatar).sharedMaterial = material;
                StageExporter.ValidateAvatar(avatar, model);
                material.mainTexture = null;
                Reject<InvalidDataException>("texture", () => StageExporter.ValidateAvatar(avatar, model), "texture");
                material.shader = Shader.Find("Hidden/InternalErrorShader");
                Require(material.shader, "Missing error shader for test");
                Reject<InvalidDataException>("shader", () => StageExporter.ValidateAvatar(avatar, model), "shader");
            }
            finally { AssetDatabase.DeleteAsset(path); }
        }
        finally { Object.DestroyImmediate(avatar); }
    }

    public static void Run()
    {
        RemieExport.Setup();
        var source = RemieExport.Source();
        var directory = Path.GetFullPath(Path.Combine(Application.dataPath, "../../tests", Guid.NewGuid().ToString("N")));
        Directory.CreateDirectory(directory);
        Debug.Log("[ExportTests] output " + directory);
        int order = Face(source).sortingOrder;
        var fresh = directory + "-fresh";
        Inspect(fresh, StageExporter.Export(source, RemieExport.Configure, fresh), order);
        var first = CheckMigration(source, fresh, directory, order);
        var second = ExportRevision(source, directory);
        Require(second.modelId == first.modelId && second.sha256 != first.sha256 &&
                second.displayName == first.displayName + " (test)", "Re-export identity or revision");
        Inspect(directory, second, order + 1, 4.8f);
        CheckValidation(source);

        var saved = Fingerprint(directory);
        Reject<InvalidDataException>("bad-revision", () => StageExporter.Export(source, avatar =>
        {
            var model = RemieExport.Configure(avatar);
            Face(avatar).sharedMaterial = null;
            return model;
        }, directory), "material");
        Require(saved == Fingerprint(directory), "Invalid revision replaced previous pair");
        Reject<InvalidDataException>("different-id", () => StageExporter.Export(source, avatar =>
        {
            var model = RemieExport.Configure(avatar);
            model.modelId = "different-model";
            return model;
        }, directory), "modelId");
        Require(saved == Fingerprint(directory), "Other model replaced previous pair");
        using (File.Open(Path.Combine(directory, Manifest), FileMode.Open, FileAccess.Read, FileShare.Read))
            Reject<IOException>("locked-manifest", () => StageExporter.Export(source, RemieExport.Configure, directory));
        Require(saved == Fingerprint(directory), "I/O failure damaged previous pair");

        var file = Path.Combine(directory, Bundle);
        var attributes = File.GetAttributes(file);
        File.SetAttributes(file, attributes | FileAttributes.ReadOnly);
        try
        {
            Reject<InvalidDataException>("read-only-bundle",
                () => StageExporter.Export(source, RemieExport.Configure, directory), "read-only");
            Require(saved == Fingerprint(directory) && File.GetAttributes(file).HasFlag(FileAttributes.ReadOnly),
                    "Read-only output was replaced or modified");
        }
        finally { File.SetAttributes(file, attributes); }

        var damaged = directory + "-corrupt";
        Directory.CreateDirectory(damaged);
        File.Copy(Path.Combine(directory, Manifest), Path.Combine(damaged, Manifest));
        File.WriteAllText(Path.Combine(damaged, Bundle), "truncated");
        var prior = Fingerprint(damaged);
        Reject<InvalidDataException>("corrupt-bundle", () => StageExporter.Export(source, RemieExport.Configure, damaged), "sha256");
        Require(prior == Fingerprint(damaged), "Damaged pair was overwritten");
        File.Copy(file, Path.Combine(damaged, Bundle), true);
        var json = File.ReadAllText(Path.Combine(directory, Manifest));
        void ProtectManifest(string label, string changed, string expected)
        {
            Require(changed != json, "No change in " + label);
            File.WriteAllText(Path.Combine(damaged, Manifest), changed, new UTF8Encoding(false));
            var before = Fingerprint(damaged);
            Reject<InvalidDataException>(label,
                () => StageExporter.Export(source, RemieExport.Configure, damaged), expected);
            Require(before == Fingerprint(damaged), label + " was overwritten");
        }
        ProtectManifest("corrupt-manifest", "{", "Invalid previous manifest");
        var badMotion = Newtonsoft.Json.Linq.JObject.Parse(json);
        badMotion["motion"]["version"] = 2;
        ProtectManifest("unsupported-motion", badMotion.ToString(), "version");
        // JsonUtility can silently supply a valid 0 height when this required field is missing.
        var height = json.Split('\n').Single(s => s.Contains("\"heightM\""));
        var value = height.Split(':').Last().Trim().TrimEnd(',');
        ProtectManifest("missing-height", json.Replace(height, ""), "camera.heightM");
        ProtectManifest("string-height", json.Replace(height, height.Replace(value, "\"" + value + "\"")), "camera.heightM");
        // JSON object member order and insignificant whitespace can change without changing identity.
        var distance = json.Split('\n').Single(s => s.Contains("\"distanceM\""));
        var reordered = json.Replace(height + "\n" + distance, distance + "\n" + height);
        Require(reordered != json, "Camera fields did not change order");
        File.WriteAllText(Path.Combine(directory, Manifest), "\n  " + reordered + " \n", new UTF8Encoding(false));
        var third = StageExporter.Export(source, RemieExport.Configure, directory);
        Require(third.modelId == second.modelId && third.displayName == first.displayName &&
                third.sha256 != second.sha256, "Could not replace equivalent JSON");
        Inspect(directory, third, order);
        Debug.Log("[ExportTests] accepted reordered camera fields and whitespace");
        Require(Face(source).sortingOrder == order && source.GetComponent<Animator>().enabled, "Source was mutated");
        Debug.Log("[ExportTests] PASS");
    }
}
