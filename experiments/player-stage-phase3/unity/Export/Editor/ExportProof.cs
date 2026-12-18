using System;
using System.IO;
using System.Linq;
using System.Text;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;

public static class ExportProof
{
    [Serializable] class Pose { public Bone[] bones = null; }
    [Serializable] class Bone { public string name = null; public float[] mat = null; }

    // Match the reference pose used to produce Phase 1 evidence/sender.png.
    static void ApplyReferencePose(GameObject model)
    {
        var rig = model.GetComponentsInChildren<Transform>().ToDictionary(t => t.name);
        var bind = rig.ToDictionary(k => k.Key, k => k.Value.localToWorldMatrix);
        var axes = Matrix4x4.zero;
        axes[0, 0] = axes[2, 1] = -1;
        axes[1, 2] = axes[3, 3] = 1;
        var pose = JsonUtility.FromJson<Pose>(File.ReadAllText("Assets/Remie31/Idle.json"));
        foreach (var bone in pose.bones)
        {
            if (!rig.TryGetValue(bone.name, out var joint)) continue;
            var rotation = Matrix4x4.zero;
            for (int i = 0; i < 16; i++) rotation[i / 4, i % 4] = bone.mat[i];
            joint.rotation = (axes * rotation * axes.inverse * bind[bone.name]).rotation;
        }
        foreach (var side in new[] { "L", "R" })
        {
            var sign = side == "L" ? 1 : -1;
            rig["UpperArm." + side].Rotate(Vector3.forward, sign * 4.25f, Space.World);
            rig["LowerArm." + side].Rotate(Vector3.forward, sign * .7f, Space.World);
            rig["Hand." + side].Rotate(Vector3.forward, sign * -13, Space.World);
        }
    }

    public static void Run()
    {
        ProbeSettings.Apply("Export");
        EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
        var model = UnityEngine.Object.Instantiate(AssetDatabase.LoadAssetAtPath<GameObject>(
            "Assets/Remie17Knot/Remie17Knot.prefab"));
        if (model.GetComponentsInChildren<Component>(true).Any(c => !c || c is MonoBehaviour))
            throw new InvalidDataException("Missing or scripted component");
        model.GetComponent<Animator>().enabled = false;
        foreach (var skin in model.GetComponentsInChildren<SkinnedMeshRenderer>())
            skin.updateWhenOffscreen = true;
        ApplyReferencePose(model);
        const string prefab = "Assets/Avatar.prefab";
        if (!PrefabUtility.SaveAsPrefabAsset(model, prefab)) throw new IOException(prefab);
        if (AssetDatabase.GetDependencies(prefab).Any(p => p.EndsWith(".cs") || p.EndsWith(".dll")))
            throw new InvalidDataException("Unexpected script dependency");

        const string work = "../bundles";
        Directory.CreateDirectory(work);
        var build = new AssetBundleBuild {
            assetBundleName = StageModel.Bundle,
            assetNames = new[] { prefab },
            addressableNames = new[] { StageModel.Asset }
        };
        var result = BuildPipeline.BuildAssetBundles(work, new[] { build },
            BuildAssetBundleOptions.ChunkBasedCompression | BuildAssetBundleOptions.StrictMode, ProbeSettings.Target);
        if (!result || result.GetAllAssetBundles().Single() != StageModel.Bundle ||
            result.GetAllDependencies(StageModel.Bundle).Length != 0)
            throw new InvalidDataException("Expected one standalone bundle");

        const string output = "../model";
        Directory.CreateDirectory(output);
        string file = Path.Combine(output, StageModel.Bundle);
        File.Copy(Path.Combine(work, StageModel.Bundle), file, true);
        var metadata = new StageModel {
            schemaVersion = 1, modelId = "remie-knot-wave0", displayName = "レミエ v1.7 Knot",
            unityVersion = Application.unityVersion, target = ProbeSettings.Target.ToString(),
            bundle = StageModel.Bundle, asset = StageModel.Asset, sha256 = StageModel.Hash(file)
        };
        File.WriteAllText(Path.Combine(output, "model.stage3d.json"), JsonUtility.ToJson(metadata, true),
            new UTF8Encoding(false));
        Debug.Log($"[Proof] EXPORTED {metadata.sha256} bytes={new FileInfo(file).Length}");
    }
}
