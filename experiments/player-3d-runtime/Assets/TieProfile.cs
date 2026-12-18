using System;
using System.IO;
using System.Linq;
using UnityEngine;
using Object = UnityEngine.Object;

// Diagnostic slice for the two reaches in segment 5. Render only the garment.
// A second actor receives the identical body input without secondary motion.
internal sealed class TieProfile : IDisposable
{
    public const int ReferenceLayer = 30;
    const int DrivenLayer = 29;
    const int Size = 480;
    readonly GameObject reference;
    readonly BodyDriver body;
    readonly Camera side;
    readonly Texture2D pixels;
    readonly string folder;

    public static bool Requested(int index) =>
        index == 30 || index == 128 || index == 191 || index == 250 || index == 363 || index == 420;

    public TieProfile(GameObject subject, GameObject driven, MotionSample neutral, string directory)
    {
        folder = Path.Combine(directory, "profile");
        Directory.CreateDirectory(folder);
        reference = Object.Instantiate(subject);
        reference.SetActive(true);
        body = new BodyDriver(reference.transform, neutral);
        foreach (var skin in reference.GetComponentsInChildren<SkinnedMeshRenderer>())
        {
            skin.enabled = skin.name == "R30_Garment";
            skin.gameObject.layer = ReferenceLayer;
        }
        driven.GetComponentsInChildren<SkinnedMeshRenderer>().Single(r => r.name == "R30_Garment")
            .gameObject.layer = DrivenLayer;
        side = new GameObject("Tie section").AddComponent<Camera>();
        side.enabled = false;
        side.orthographic = true;
        side.orthographicSize = .285f;
        side.transform.SetPositionAndRotation(new Vector3(2, 1.17f, .15f), Quaternion.Euler(0, -90, 0));
        side.nearClipPlane = 1.92f;
        side.farClipPlane = 2.08f;
        side.allowHDR = false;
        side.clearFlags = CameraClearFlags.SolidColor;
        side.backgroundColor = new Color(.39f, .43f, .48f, 1);
        side.targetTexture = new RenderTexture(Size, Size, 24, RenderTextureFormat.ARGB32,
            RenderTextureReadWrite.sRGB) { antiAliasing = 2 };
        pixels = new Texture2D(Size, Size, TextureFormat.RGB24, false);
    }

    public void Apply(MotionSample sample, float dt) => body.Apply(sample, dt);

    public void Capture(int index)
    {
        var previous = RenderTexture.active;
        foreach (int layer in new[] { ReferenceLayer, DrivenLayer })
        {
            side.cullingMask = 1 << layer;
            side.Render();
            RenderTexture.active = side.targetTexture;
            pixels.ReadPixels(new Rect(0, 0, Size, Size), 0, 0, false);
            RenderTexture.active = previous;
            string name = layer == ReferenceLayer ? "fixed" : "driven";
            File.WriteAllBytes(Path.Combine(folder, $"{name}-{index:D4}.png"), pixels.EncodeToPNG());
        }
    }

    public void Dispose()
    {
        reference.SetActive(false);
        Object.Destroy(reference);
        Object.Destroy(pixels);
        var target = side.targetTexture;
        side.targetTexture = null;
        Object.Destroy(target);
        Object.Destroy(side.gameObject);
    }
}
