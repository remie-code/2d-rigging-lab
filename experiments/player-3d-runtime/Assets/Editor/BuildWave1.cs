using System;
using System.IO;
using System.Linq;
using Klak.Spout;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;

public static class BuildWave1
{
    [Serializable] class Pose { public Bone[] bones = null; }
    [Serializable] class Bone { public string name = null; public float[] mat = null; }

    // Recreate the static comparison pose from the v31 review. Do not drive the rig at runtime.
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

    static void Validate(GameObject model)
    {
        var skins = model.GetComponentsInChildren<SkinnedMeshRenderer>();
        int triangles = skins.Sum(r => r.sharedMesh.triangles.Length / 3);
        if (skins.Length != 5 || triangles != 69904)
            throw new InvalidDataException($"Unexpected model: {skins.Length} meshes, {triangles} triangles");
        foreach (var skin in skins)
        {
            skin.updateWhenOffscreen = true;
            foreach (var mat in skin.sharedMaterials)
            {
                if (!mat || !mat.mainTexture || !mat.shader.name.Contains("lilToon"))
                    throw new InvalidDataException("Invalid material on " + skin.name);
                Debug.Log($"[Wave1] {skin.name} {mat.name} {mat.mainTexture.name} {mat.shader.name}");
            }
        }
        var garment = skins.Single(r => r.name == "R30_Garment");
        if (AssetDatabase.GetAssetPath(garment.sharedMesh) != "Assets/Remie17Knot/GarmentKnot.asset")
            throw new InvalidDataException("Missing Knot mesh");
        var weights = garment.sharedMesh.boneWeights;
        foreach (var name in new[] { "Tie01", "Tie02", "Tie03", "Tie04", "TieRoot" })
        {
            int i = Array.FindIndex(garment.bones, b => b.name == name);
            int count = weights.Count(w => (w.boneIndex0 == i && w.weight0 > 0)
                                         || (w.boneIndex1 == i && w.weight1 > 0)
                                         || (w.boneIndex2 == i && w.weight2 > 0)
                                         || (w.boneIndex3 == i && w.weight3 > 0));
            if (count == 0) throw new InvalidDataException(name + " missing weights");
            Debug.Log($"[Wave1] {name} {count} vertices");
        }
        Debug.Log($"[Wave1] {triangles} triangles");
    }

    // Check what controls the dark arc to the viewer's left of the face.
    static Vector3[] CrownPositions(SkinnedMeshRenderer skin)
    {
        var baked = new Mesh();
        skin.BakeMesh(baked);
        var p = baked.vertices.Select(skin.transform.TransformPoint).ToArray();
        UnityEngine.Object.DestroyImmediate(baked);
        return p;
    }

    static void InspectRibbon(SkinnedMeshRenderer skin, Vector3[] bind)
    {
        var p = CrownPositions(skin);
        var weights = skin.sharedMesh.boneWeights;
        var bones = skin.bones;
        // In front view world +X projects to the left. Exclude the hat and glasses.
        var arc = Enumerable.Range(0, p.Length).Where(i => p[i].x > .115f
            && p[i].y > 1.33f && p[i].y < 1.49f).ToArray();
        var drivers = arc.Select(i => weights[i]).SelectMany(w => new[] {
            (w.boneIndex0, w.weight0), (w.boneIndex1, w.weight1),
            (w.boneIndex2, w.weight2), (w.boneIndex3, w.weight3)
        }).Where(v => v.Item2 > 0).Select(v => bones[v.Item1].name).Distinct();
        var displacement = arc.Max(i => Vector3.Distance(p[i], bind[i]));
        Debug.Log($"[Wave1] Crown arc count={arc.Length} bones={string.Join(",", drivers)} maxDeltaM={displacement:G6}");
    }

    public static void Run() => Build(false);
    public static void Motion() => Build(true);
    public static void Dynamics() => Build(true, true);
    public static void Live() => Build(false, false, true);
    public static void DynamicsHair() => Build(true, true, false, true);
    public static void LiveHair() => Build(false, false, true, true);
    public static void DynamicsPendulum() => Build(true, true, false, true, true);
    public static void LivePendulum() => Build(false, false, true, true, true);
    public static void Bench() => Build(false, bench: true);

    static void Build(bool motion, bool dynamics = false, bool live = false, bool looseHair = false,
                      bool pendulum = false, bool bench = false)
    {
        PlayerSettings.colorSpace = ColorSpace.Linear;
        PlayerSettings.companyName = "RiggingLab";
        PlayerSettings.productName = live ? "Remie Live" : dynamics ? "Wave3Remie3D" : motion ? "Wave2Remie3D" : "Wave1Remie3D";
        if (pendulum) PlayerSettings.productName += " Pendulum";
        if (bench) PlayerSettings.productName = "Remie Pendulum Probe";
        PlayerSettings.fullScreenMode = FullScreenMode.Windowed;
        PlayerSettings.defaultScreenWidth = live ? 600 : 720;
        PlayerSettings.defaultScreenHeight = live ? 796 : 720;
        PlayerSettings.resizableWindow = live;
        PlayerSettings.forceSingleInstance = live || bench;
        PlayerSettings.runInBackground = true;
        PlayerSettings.SetUseDefaultGraphicsAPIs(BuildTarget.StandaloneWindows64, false);
        PlayerSettings.SetGraphicsAPIs(BuildTarget.StandaloneWindows64, new[] { GraphicsDeviceType.Direct3D11 });

        var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
        var model = UnityEngine.Object.Instantiate(AssetDatabase.LoadAssetAtPath<GameObject>(
            "Assets/Remie17Knot/Remie17Knot.prefab"));
        model.name = "Remie17Knot";
        model.GetComponent<Animator>().enabled = false;
        Validate(model);
        var crown = model.GetComponentsInChildren<SkinnedMeshRenderer>().Single(r => r.name == "R30_Crown");
        var bind = CrownPositions(crown);
        ApplyReferencePose(model);
        InspectRibbon(crown, bind);

        // Key in v31 MotionReview. Keep Unity's default sky ambient.
        var key = new GameObject("Key").AddComponent<Light>();
        key.type = LightType.Directional;
        key.transform.rotation = Quaternion.Euler(30, 145, 0);
        key.intensity = 1;
        key.shadows = LightShadows.None;
        var preview = new GameObject("Preview").AddComponent<Camera>();
        preview.cullingMask = 0;
        preview.clearFlags = CameraClearFlags.SolidColor;
        preview.allowHDR = false;
        if (bench)
        {
            preview.enabled = false;
            var stage = preview.gameObject.AddComponent<BenchStage>();
            stage.subject = model;
            stage.resolve = AssetDatabase.LoadAssetAtPath<Shader>("Assets/Wave1/Resolve.shader");
            stage.tagged = AssetDatabase.LoadAssetAtPath<Shader>("Assets/Wave1/Probe/BenchResolve.shader");
            stage.resources = AssetDatabase.LoadAssetAtPath<SpoutResources>(
                "Packages/jp.keijiro.klak.spout/Editor/SpoutResources.asset");
            if (!stage.resolve || !stage.tagged || !stage.resources || !stage.resources.blitShader)
                throw new InvalidDataException("Missing probe resources");
        }
        else if (live)
        {
            var stage = preview.gameObject.AddComponent<LiveStage>();
            stage.subject = model;
            stage.looseHair = looseHair;
            stage.pendulum = pendulum;
            stage.resolve = AssetDatabase.LoadAssetAtPath<Shader>("Assets/Wave1/Resolve.shader");
            stage.resources = AssetDatabase.LoadAssetAtPath<SpoutResources>(
                "Packages/jp.keijiro.klak.spout/Editor/SpoutResources.asset");
            if (!stage.resolve || !stage.resources || !stage.resources.blitShader)
                throw new InvalidDataException("Missing output shader or Klak resources");
        }
        else if (motion)
        {
            preview.enabled = false;
            var replay = preview.gameObject.AddComponent<MotionReplay>();
            replay.subject = model;
            replay.dynamics = dynamics;
            replay.looseHair = looseHair;
            replay.pendulum = pendulum;
        }
        else AddSender(preview, model);
        var scenePath = live ? "Assets/Wave4.unity" : dynamics ? "Assets/Wave3.unity" : motion ? "Assets/Wave2.unity" : "Assets/Wave1.unity";
        if (looseHair) scenePath = scenePath.Replace(".unity", pendulum ? "Pendulum.unity" : "Hair.unity");
        if (bench) scenePath = "Assets/PendulumProbe.unity";
        if (!EditorSceneManager.SaveScene(scene, scenePath)) throw new IOException(scenePath);
        var exe = live ? "../build-live/RemieLive.exe" : dynamics ? "../build-dynamics/RemieDynamics.exe" :
            motion ? "../build-motion/RemieMotion.exe" : "../build/Remie3D.exe";
        if (looseHair) exe = exe.Replace("/Remie", pendulum ? "-pendulum/Remie" : "-hair/Remie");
        if (bench) exe = "../build-bench/RemieBench.exe";
        var result = BuildPipeline.BuildPlayer(new[] { scenePath }, exe,
            BuildTarget.StandaloneWindows64, BuildOptions.None);
        if (result.summary.result != BuildResult.Succeeded) throw new Exception("Windows build failed");
    }

    static void AddSender(Camera preview, GameObject model)
    {
        var stage = preview.gameObject.AddComponent<Wave1Stage>();
        stage.subject = model;
        stage.resolve = AssetDatabase.LoadAssetAtPath<Shader>("Assets/Wave1/Resolve.shader");
        stage.resources = AssetDatabase.LoadAssetAtPath<SpoutResources>(
            "Packages/jp.keijiro.klak.spout/Editor/SpoutResources.asset");
        if (!stage.resolve || !stage.resources || !stage.resources.blitShader)
            throw new InvalidDataException("Missing output shader or Klak resources");
    }
}
