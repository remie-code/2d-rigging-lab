using System;
using System.IO;
using System.Linq;
using Klak.Spout;
using UnityEngine;

public sealed class Wave1Stage : MonoBehaviour
{
    const int Size = 1280;
    const string SenderName = "RiggingLab-W1-Remie3D";
    public GameObject subject;
    public Shader resolve;
    public SpoutResources resources;
    RenderTexture large, output;
    Camera capture;
    Material resolveMaterial;
    SpoutSender sender;
    float quitAt = float.PositiveInfinity;
    bool stopping, closed;

    static RenderTexture Target(int width, int height, int depth) =>
        new RenderTexture(width, height, depth, RenderTextureFormat.ARGB32, RenderTextureReadWrite.sRGB)
        { filterMode = FilterMode.Bilinear };

    void Start()
    {
        QualitySettings.vSyncCount = 0;
        Application.targetFrameRate = 60;
        var args = Environment.GetCommandLineArgs();
        int flag = Array.IndexOf(args, "-wave1Seconds");
        if (flag >= 0) quitAt = Time.realtimeSinceStartup + int.Parse(args[flag + 1]);
        Debug.Log($"[Wave1] {SystemInfo.graphicsDeviceName} {SystemInfo.graphicsDeviceType} {QualitySettings.activeColorSpace}");
        foreach (var skin in subject.GetComponentsInChildren<SkinnedMeshRenderer>())
            Debug.Log($"[Wave1] {skin.name} {skin.sharedMaterial.shader.name} supported={skin.sharedMaterial.shader.isSupported}");

        capture = new GameObject("Capture").AddComponent<Camera>();
        capture.enabled = false;
        capture.clearFlags = CameraClearFlags.SolidColor;
        capture.orthographic = true;
        capture.farClipPlane = 4.4f;
        capture.allowHDR = false;
        capture.allowMSAA = false;
        resolveMaterial = new Material(resolve);
        large = Target(Size * 2, Size * 2, 24);
        output = Target(Size, Size, 0);
        large.Create();
        output.Create();
        sender = gameObject.AddComponent<SpoutSender>();
        sender.SetResources(resources);
        sender.captureMethod = CaptureMethod.Texture;
        sender.keepAlpha = true;
        sender.spoutName = SenderName;
        sender.sourceTexture = output;
        Application.wantsToQuit += RequestQuit;
    }

    void Frame(Vector3 center, float height, float yaw, float elevation, RenderTexture target, Color background)
    {
        capture.transform.position = center + Quaternion.Euler(-elevation, yaw, 0) * Vector3.forward * 3;
        capture.transform.LookAt(center);
        capture.targetTexture = target;
        capture.aspect = (float)target.width / target.height;
        capture.orthographicSize = height * .5f;
        capture.backgroundColor = background;
        capture.Render();
        capture.targetTexture = null;
    }

    static void Save(RenderTexture target, string name)
    {
        var folder = Path.GetFullPath(Path.Combine(Application.dataPath, "../../evidence"));
        Directory.CreateDirectory(folder);
        var previous = RenderTexture.active;
        RenderTexture.active = target;
        var pixels = new Texture2D(target.width, target.height, TextureFormat.RGBA32, false);
        pixels.ReadPixels(new Rect(0, 0, target.width, target.height), 0, 0);
        RenderTexture.active = previous;
        File.WriteAllBytes(Path.Combine(folder, name), pixels.EncodeToPNG());
        Destroy(pixels);
    }

    void Reference()
    {
        var tie = subject.GetComponentsInChildren<Transform>().Single(t => t.name == "TieRoot");
        var comparison = Target(1280, 1528, 24);
        var reduced = Target(640, 764, 0);
        void Shot(string name)
        {
            Frame(tie.position + new Vector3(0, -.113f, -.020f), .699f, 4, 2, comparison,
                  new Color(.39f, .43f, .48f, 1));
            Graphics.Blit(comparison, reduced);
            Save(reduced, name);
        }
        Shot("comparison.png");
        var skins = subject.GetComponentsInChildren<SkinnedMeshRenderer>();
        foreach (var name in new[] { "Crown", "Stride" })
        {
            var skin = skins.Single(s => s.name == "R30_" + name);
            skin.enabled = false;
            try { Shot($"without-{name.ToLowerInvariant()}.png"); }
            finally { skin.enabled = true; }
        }
        Destroy(comparison);
        Destroy(reduced);
    }

    void LateUpdate()
    {
        if (stopping) return;
        var previous = RenderTexture.active;
        Frame(new Vector3(0, 1.30f, 0), .94f, 0, 0, large, Color.clear);
        Graphics.Blit(large, output, resolveMaterial);
        if (Time.frameCount == 30)
        {
            Reference();
            Save(output, "sender.png");
            Debug.Log($"[Wave1] captured {SenderName} {Size}x{Size} frame={Time.frameCount}");
        }
        RenderTexture.active = previous;
        if (Time.realtimeSinceStartup >= quitAt) RequestQuit();
    }

    void OnRenderImage(RenderTexture source, RenderTexture destination) => Graphics.Blit(output, destination);

    bool RequestQuit()
    {
        if (!stopping) StartCoroutine(CloseSender());
        return closed;
    }

    System.Collections.IEnumerator CloseSender()
    {
        stopping = true;
        // Klak posts its native close event to the render thread. Let the player
        // loop dispatch it while the source and the D3D device are still alive.
        RenderTexture.active = null;
        sender.enabled = false;
        yield return new WaitForEndOfFrame();
        yield return null;
        yield return new WaitForEndOfFrame();
        closed = true;
        Debug.Log("[Wave1] sender closed");
        Application.Quit();
    }

    void OnDestroy()
    {
        Application.wantsToQuit -= RequestQuit;
        if (sender) sender.enabled = false;
        Destroy(output);
        Destroy(large);
        Destroy(resolveMaterial);
    }
}
