using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using UnityEngine;
using Object = UnityEngine.Object;

// Offline diagnostics only. A second, isolated actor supplies the original
// behaviour for rear views absent from the original Wave 3 capture.
internal sealed class HairRear : IDisposable
{
    public const int ReferenceLayer = 28;
    readonly HashSet<(int, int)> shots;
    readonly Camera rear;
    readonly Texture2D pixels;
    readonly string folder;
    readonly bool pendulum;
    GameObject reference;
    BodyDriver body;
    FaceDriver face;
    HairDriver hair;
    TieDriver tie;

    public HairRear(string directory, bool pendulum, bool holding)
    {
        this.pendulum = pendulum;
        folder = Path.Combine(directory, "rear");
        Directory.CreateDirectory(folder);
        if (!holding) shots = new HashSet<(int, int)>(File.ReadLines(Path.Combine(directory, "rear.csv"))
            .Skip(1).Select(line => line.Split(',')).Select(r => (int.Parse(r[0]), int.Parse(r[1]))));
        rear = new GameObject("Rear comparison").AddComponent<Camera>();
        rear.enabled = false;
        rear.transform.SetPositionAndRotation(new Vector3(0, 1.18f, -2.25f), Quaternion.identity);
        rear.fieldOfView = 30;
        rear.aspect = 6f / 7;
        rear.farClipPlane = 5;
        rear.clearFlags = CameraClearFlags.SolidColor;
        rear.backgroundColor = new Color(.39f, .43f, .48f, 1);
        rear.allowHDR = false;
        rear.targetTexture = new RenderTexture(480, 560, 24, RenderTextureFormat.ARGB32,
            RenderTextureReadWrite.sRGB) { antiAliasing = 2 };
        pixels = new Texture2D(480, 560, TextureFormat.RGB24, false);
    }

    public void Reset(GameObject subject, MotionSample neutral, int segment)
    {
        ReleaseActor();
        if (shots != null && !shots.Any(p => p.Item1 == segment)) return;
        reference = Object.Instantiate(subject);
        reference.SetActive(true);
        foreach (var skin in reference.GetComponentsInChildren<SkinnedMeshRenderer>())
            skin.gameObject.layer = ReferenceLayer;
        body = new BodyDriver(reference.transform, neutral);
        face = new FaceDriver(reference.transform, neutral);
        hair = new HairDriver(reference.transform, original: !pendulum);
        tie = new TieDriver(reference.transform);
    }

    public void Apply(MotionSample s, float dt)
    {
        if (!reference) return;
        body.Apply(s, dt);
        face.Apply(s, dt);
        hair.Apply(dt);
        tie.Apply(dt);
    }

    public void Capture(int segment, int index)
    {
        if (!shots.Contains((segment, index))) return;
        CapturePair($"{segment}-{index:D4}");
    }

    public void AdvanceHair(float dt) => hair.Apply(dt);
    public string HeldRow => body.CsvRow + "," + face.CsvRow + "," + tie.CsvRow + "," + hair.CsvRow;

    public void CapturePair(string key)
    {
        foreach (bool original in new[] { true, false })
        {
            rear.cullingMask = original ? 1 << ReferenceLayer :
                ~((1 << ReferenceLayer) | (1 << TieProfile.ReferenceLayer));
            var previous = RenderTexture.active;
            rear.Render();
            RenderTexture.active = rear.targetTexture;
            pixels.ReadPixels(new Rect(0, 0, pixels.width, pixels.height), 0, 0, false);
            RenderTexture.active = previous;
            string name = pendulum ? (original ? "loose" : "pendulum") : (original ? "original" : "loose");
            File.WriteAllBytes(Path.Combine(folder, $"{name}-{key}.jpg"), pixels.EncodeToJPG(97));
        }
    }

    void ReleaseActor()
    {
        if (!reference) return;
        reference.SetActive(false);
        Object.Destroy(reference);
        reference = null;
    }

    public void Dispose()
    {
        ReleaseActor();
        Object.Destroy(pixels);
        var target = rear.targetTexture;
        rear.targetTexture = null;
        Object.Destroy(target);
        Object.Destroy(rear.gameObject);
    }
}
