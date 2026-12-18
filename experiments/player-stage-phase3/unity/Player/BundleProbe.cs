using System;
using System.IO;
using System.Linq;
using UnityEngine;
using UnityEngine.Rendering;

public sealed class BundleProbe : MonoBehaviour
{
    const int Size = 1280;
    Camera capture;
    Material resolve;
    Transform head;
    SkinnedMeshRenderer face;
    Quaternion rest;
    int blink, mouth;
    string evidence;
    RenderTexture large, output;

    [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
    static void StartProbe() => new GameObject("Probe").AddComponent<BundleProbe>();

    static GameObject Load(string metadataPath)
    {
        var info = JsonUtility.FromJson<StageModel>(File.ReadAllText(metadataPath));
        if (info.schemaVersion != 1 || info.unityVersion != Application.unityVersion ||
            info.unityVersion != StageModel.Version || info.target != "StandaloneWindows64" ||
            info.bundle != StageModel.Bundle || info.asset != StageModel.Asset ||
            string.IsNullOrWhiteSpace(info.modelId) || string.IsNullOrWhiteSpace(info.displayName))
            throw new InvalidDataException("Invalid model metadata");
        var file = Path.Combine(Path.GetDirectoryName(metadataPath), info.bundle);
        if (StageModel.Hash(file) != info.sha256) throw new InvalidDataException("Bundle hash mismatch");
        var bundle = AssetBundle.LoadFromFile(file);
        if (!bundle || bundle.GetAllAssetNames().Single() != info.asset)
            throw new InvalidDataException("Missing avatar asset");
        var prefab = bundle.LoadAsset<GameObject>(info.asset);
        if (!prefab || prefab.GetComponentsInChildren<Component>(true).Any(c => !c || c is MonoBehaviour))
            throw new InvalidDataException("Expected a script-free avatar");
        Debug.Log($"[Proof] LOADED {info.modelId} {info.sha256} {file}");
        return Instantiate(prefab);
    }

    void Start()
    {
        try
        {
            Debug.Log($"[Proof] {SystemInfo.graphicsDeviceName} {SystemInfo.graphicsDeviceType} {QualitySettings.activeColorSpace} {Application.unityVersion}");
            if (SystemInfo.graphicsDeviceType != GraphicsDeviceType.Direct3D11 ||
                QualitySettings.activeColorSpace != ColorSpace.Linear || GraphicsSettings.currentRenderPipeline)
                throw new InvalidOperationException("Expected D3D11 Linear built-in");
            var args = Environment.GetCommandLineArgs();
            int flag = Array.IndexOf(args, "-stageModel");
            if (flag < 0) throw new ArgumentException("Missing -stageModel");
            var model = Load(args[flag + 1]);
            var skins = model.GetComponentsInChildren<SkinnedMeshRenderer>();
            if (skins.Length != 5) throw new InvalidDataException("Expected five skins");
            foreach (var skin in skins)
            {
                var mat = skin.sharedMaterials.Single();
                if (!skin.sharedMesh || !mat || !mat.mainTexture || !mat.shader ||
                    !mat.shader.name.Contains("lilToon") || !mat.shader.isSupported ||
                    skin.bones.Length == 0 || skin.bones.Any(b => !b))
                    throw new InvalidDataException("Missing mesh, material, shader, texture or bone: " + skin.name);
                Debug.Log($"[Proof] SKIN {skin.name} {mat.name} {mat.mainTexture.name} {mat.shader.name} supported=True bones={skin.bones.Length}");
            }
            face = skins.Single(s => s.name == "R30_Portrait");
            head = face.bones.Single(t => t.name == "Head");
            rest = head.localRotation;
            blink = face.sharedMesh.GetBlendShapeIndex("Blink");
            mouth = face.sharedMesh.GetBlendShapeIndex("Mouth_A");
            if (blink < 0 || mouth < 0) throw new InvalidDataException("Missing face shapes");

            var key = new GameObject("Key").AddComponent<Light>();
            key.type = LightType.Directional;
            key.transform.rotation = Quaternion.Euler(30, 145, 0);
            key.intensity = 1;
            key.shadows = LightShadows.None;
            capture = gameObject.AddComponent<Camera>();
            capture.enabled = false;
            capture.clearFlags = CameraClearFlags.SolidColor;
            capture.backgroundColor = Color.clear;
            capture.orthographic = true;
            capture.orthographicSize = .47f;
            capture.aspect = 1;
            capture.farClipPlane = 4.4f;
            capture.allowHDR = capture.allowMSAA = false;
            capture.transform.position = new Vector3(0, 1.30f, 3);
            capture.transform.LookAt(new Vector3(0, 1.30f, 0));
            large = new RenderTexture(Size * 2, Size * 2, 24, RenderTextureFormat.ARGB32, RenderTextureReadWrite.sRGB);
            output = new RenderTexture(Size, Size, 0, RenderTextureFormat.ARGB32, RenderTextureReadWrite.sRGB);
            capture.targetTexture = large;
            resolve = new Material(Resources.Load<Shader>("Resolve"));
            evidence = Path.GetFullPath(Path.Combine(Application.dataPath, "../../evidence"));
            Directory.CreateDirectory(evidence);
        }
        catch (Exception e) { Fail(e); }
    }

    void Fail(Exception e)
    {
        enabled = false;
        Debug.LogError("[Proof] FAILED " + e);
        Application.Quit(1);
    }

    void LateUpdate()
    {
        try
        {
            switch (Time.frameCount)
            {
                case 30:
                    Save("rest");
                    head.Rotate(Vector3.forward, 15, Space.World);
                    break;
                case 33:
                    Save("head");
                    head.localRotation = rest;
                    face.SetBlendShapeWeight(blink, 100);
                    face.SetBlendShapeWeight(mouth, 100);
                    break;
                case 36:
                    Save("face");
                    face.SetBlendShapeWeight(blink, 0);
                    face.SetBlendShapeWeight(mouth, 0);
                    break;
                case 39:
                    Save("restored");
                    Debug.Log("[Proof] PASS Head=15deg Blink=100 Mouth_A=100");
                    Application.Quit();
                    break;
            }
        }
        catch (Exception e) { Fail(e); }
    }

    void Save(string name)
    {
        var previous = RenderTexture.active;
        capture.Render();
        Graphics.Blit(large, output, resolve);
        RenderTexture.active = output;
        var pixels = new Texture2D(Size, Size, TextureFormat.RGBA32, false);
        pixels.ReadPixels(new Rect(0, 0, Size, Size), 0, 0);
        RenderTexture.active = previous;
        File.WriteAllBytes(Path.Combine(evidence, name + ".png"), pixels.EncodeToPNG());
        Destroy(pixels);
    }
}
