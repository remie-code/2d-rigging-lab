using System;
using System.Collections;
using System.IO;
using Klak.Spout;
using UnityEngine;

// Dedicated scene: no LiveStage, socket, settings, UI or user-controlled paths.
// Matches the hidden player's WaitForEndOfFrame capture after skinning.
public sealed class BenchStage : MonoBehaviour
{
    public GameObject subject;
    public Shader resolve, tagged;
    public SpoutResources resources;
    readonly Vector4[] markerPixels = new Vector4[8];
    readonly byte[] bits = new byte[32];
    Camera capture;
    Material material;
    RenderTexture large, output;
    SpoutSender sender;
    GameObject actor;
    BodyDriver body;
    FaceDriver face;
    HairDriver hair;
    TieDriver tie;
    RecordedInput replay;
    BenchPlan plan;
    BenchLog log;
    string folder;
    uint frame;
    int segment;
    float sample;
    bool stopping, closed, saved;
    int code;

    void Start()
    {
        try
        {
            plan = new BenchPlan(Environment.GetCommandLineArgs());
            var root = Path.GetFullPath(Path.Combine(Application.dataPath, "../.."));
            folder = Path.Combine(root, "bench", plan.Id);
            Debug.Log($"[Probe] {DateTimeOffset.Now:O} {plan.Id} {plan.Mode} {plan.Seconds}s {BenchPlan.Sender}");
            QualitySettings.vSyncCount = 0;
            Application.targetFrameRate = 60;
            subject.SetActive(false);
            replay = new RecordedInput(Path.Combine(root, "live-input"));
            replay.Restart(0);
            replay.Advance(plan.Mode == "still" ? .75 : 1.0 / 60, ResetDrivers, Apply);
            capture = GetComponent<Camera>();
            capture.enabled = false;
            capture.cullingMask = ~0;
            capture.backgroundColor = Color.clear;
            capture.transform.SetPositionAndRotation(new Vector3(0, 1.33f, 2), Quaternion.Euler(0, 180, 0));
            capture.fieldOfView = 28.6f;
            capture.aspect = 720f / 840;
            capture.farClipPlane = 5;
            capture.allowHDR = capture.allowMSAA = false;
            large = new RenderTexture(1440, 1680, 24, RenderTextureFormat.ARGB32, RenderTextureReadWrite.sRGB);
            output = new RenderTexture(720, 840, 0, RenderTextureFormat.ARGB32, RenderTextureReadWrite.sRGB);
            if (!large.Create() || !output.Create()) throw new InvalidOperationException("Render texture creation");
            capture.targetTexture = large;
            material = new Material(plan.Mode == "marked" ? tagged : resolve);
            if (plan.Mode == "marked") output.filterMode = FilterMode.Point;
            sender = gameObject.AddComponent<SpoutSender>();
            sender.enabled = false;
            sender.SetResources(resources);
            sender.captureMethod = CaptureMethod.Texture;
            sender.keepAlpha = true;
            sender.spoutName = BenchPlan.Sender;
            sender.sourceTexture = output;
            frame = plan.Base;
            log = new BenchLog(folder);
            Application.wantsToQuit += RequestQuit;
            Event("start");
            StartCoroutine(Render());
            SetSending(plan.Enabled(0));
        }
        catch (Exception ex) { Fail(ex); }
    }

    void ResetDrivers(MotionSample neutral)
    {
        if (actor)
        {
            actor.SetActive(false);
            Destroy(actor);
        }
        actor = Instantiate(subject);
        actor.SetActive(true);
        body = new BodyDriver(actor.transform, neutral);
        face = new FaceDriver(actor.transform, neutral);
        hair = new HairDriver(actor.transform, original: false, pendulum: true);
        tie = new TieDriver(actor.transform);
    }

    void Apply(MotionSample s, float dt)
    {
        body.Apply(s, dt);
        face.Apply(s, dt);
        hair.Apply(dt);
        tie.Apply(dt);
        segment = s.segment;
        sample = s.time;
    }

    void Event(string name) => log.Write(name, frame, BenchLog.Now, segment, sample, sender.enabled);

    void SetSending(bool enabled)
    {
        if (sender.enabled == enabled) return;
        if (enabled && Array.IndexOf(SpoutManager.GetSourceNames(), BenchPlan.Sender) >= 0)
            throw new InvalidOperationException("Probe sender name already in use");
        // Klak's last blit can leave its buffer bound. OnDisable releases it
        // immediately, including during a mid-run off/on cycle.
        if (!enabled) RenderTexture.active = null;
        sender.enabled = enabled;
        Event(enabled ? "on" : "off");
    }

    void Update()
    {
        if (stopping || log == null) return;
        try
        {
            double seconds = log.Elapsed;
            if (seconds >= plan.Seconds) { RequestQuit(); return; }
            SetSending(plan.Enabled(seconds));
            if (plan.Mode != "still") replay.Advance(seconds + 1.0 / 60, ResetDrivers, Apply);
        }
        catch (Exception ex) { Fail(ex); }
    }

    IEnumerator Render()
    {
        var end = new WaitForEndOfFrame();
        while (!stopping)
        {
            yield return end;
            if (stopping) yield break;
            try { Resolve(); }
            catch (Exception ex) { Fail(ex); }
        }
    }

    void Resolve()
    {
        var previous = RenderTexture.active;
        try
        {
            capture.Render();
            frame = checked(frame + 1);
            if (plan.Mode == "marked")
            {
                BenchPlan.Encode(frame, bits);
                for (int i = 0; i < 8; i++)
                    markerPixels[i] = new Vector4(bits[4*i], bits[4*i+1], bits[4*i+2], bits[4*i+3]);
                material.SetVectorArray("_Tag", markerPixels);
            }
            // This stamp precedes the GPU submission. It is not a GPU fence.
            long stamp = BenchLog.Now;
            Graphics.Blit(large, output, material);
            log.Write("frame", frame, stamp, segment, sample, sender.enabled);
            if (plan.Mode == "still" && !saved && frame - plan.Base >= 5)
            {
                var pixels = new Texture2D(720, 840, TextureFormat.RGBA32, false);
                try
                {
                    RenderTexture.active = output;
                    pixels.ReadPixels(new Rect(0, 0, 720, 840), 0, 0, false);
                    using var file = new FileStream(Path.Combine(folder, "sender.png"), FileMode.CreateNew);
                    byte[] png = pixels.EncodeToPNG();
                    file.Write(png, 0, png.Length);
                }
                finally { Destroy(pixels); }
                saved = true;
                Event("shot");
            }
        }
        finally { RenderTexture.active = previous; }
    }

    void Fail(Exception ex)
    {
        Debug.LogException(ex);
        code = 1;
        if (log == null) { stopping = true; Application.Quit(code); }
        else RequestQuit();
    }

    bool RequestQuit()
    {
        if (!stopping) StartCoroutine(Close());
        return closed;
    }

    IEnumerator Close()
    {
        stopping = true;
        RenderTexture.active = null;
        try { SetSending(false); Event("stop"); }
        catch (Exception ex) { code = 1; Debug.LogException(ex); }
        yield return new WaitForEndOfFrame();
        yield return null;
        yield return new WaitForEndOfFrame();
        try { Event("closed"); log.Dispose(); }
        catch (Exception ex) { code = 1; Debug.LogException(ex); }
        closed = true;
        Debug.Log($"[Probe] closed {DateTimeOffset.Now:O} exit={code}");
        Application.Quit(code);
    }

    void OnDestroy()
    {
        Application.wantsToQuit -= RequestQuit;
        RenderTexture.active = null;
        if (sender) sender.enabled = false;
        if (capture) capture.targetTexture = null;
        log?.Dispose();
        Destroy(output);
        Destroy(large);
        Destroy(material);
    }
}
