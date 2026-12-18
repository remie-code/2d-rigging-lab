using System;
using System.Collections;
using System.Globalization;
using System.IO;
using System.Net.Sockets;
using Klak.Spout;
using UnityEngine;

// Wave 4: capture the subject before drawing the window and its controls.
public sealed class LiveStage : MonoBehaviour
{
    const string SenderName = "RiggingLab-W4-Remie3D";
    public GameObject subject;
    public bool looseHair;
    public bool pendulum;
    public Shader resolve;
    public SpoutResources resources;
    readonly RuntimePanel panel = new RuntimePanel();
    readonly MotionSample missing = new MotionSample();
    GameObject actor;
    BodyDriver body;
    FaceDriver face;
    HairDriver hair;
    TieDriver tie;
    RenderTexture large, output;
    Camera capture;
    int resolvedFrame = -1;
    Material material;
    SpoutSender sender;
    LiveInput input;
    LiveSettings settings;
    RecordedInput replay;
    FrontCalibration calibration;
    LiveCheck check;
    bool allowLive, tracking, stopping, closed;
    string file, state, notice;
    double noticeUntil, calibrationUntil, lastRead, window;
    float previous;
    int rate, samples;
    double Now => Time.realtimeSinceStartupAsDouble;

    void Start()
    {
        CultureInfo.CurrentCulture = CultureInfo.InvariantCulture;
        var root = Path.GetFullPath(Path.Combine(Application.dataPath, "../.."));
        var args = Environment.GetCommandLineArgs();
        int test = Array.IndexOf(args, "-wave4-test");
        allowLive = Array.IndexOf(args, "-wave4-live") >= 0;
        // Tests never use the production socket or production settings.
        // Launches without either switch have no network or sender.
        if (test >= 0)
        {
            allowLive = false;
            if (test + 1 == args.Length || !long.TryParse(args[test + 1], out long id) || id <= 0)
            {
                enabled = false;
                Application.Quit(2);
                return;
            }
            check = new LiveCheck(Path.Combine(root, "live-test", id.ToString()), Now);
        }
        QualitySettings.vSyncCount = 0;
        Application.targetFrameRate = check != null ? 30 : 60;
        var folder = check?.Folder ?? Path.Combine(root, (allowLive ? "live" : "replay") + (pendulum ? "-pendulum" : ""));
        file = Path.Combine(folder, "settings.json");
        try
        {
            Directory.CreateDirectory(folder);
            settings = LiveSettings.Load(file);
        }
        catch (Exception e)
        {
            Debug.LogWarning(e.Message);
            settings = new LiveSettings();
            Notify("設定を読み込めず初期値に戻しました");
        }
        if (!allowLive && check == null) settings.live = settings.sending = false;
        subject.SetActive(false);
        SetupOutput();
        Application.wantsToQuit += RequestQuit;
        try { replay = new RecordedInput(Path.Combine(root, "live-input")); }
        catch (Exception e) { Debug.LogWarning(e.Message); }
        Switch();
        sender.enabled = settings.sending;
        check?.Log($"START live={settings.live} calibrated={settings.calibrated} sending={sender.enabled}");
    }

    void SetupOutput()
    {
        GetComponent<Camera>().backgroundColor = new Color(.39f, .43f, .48f, 1);
        var cameraRig = capture = new GameObject("Capture").AddComponent<Camera>();
        cameraRig.depth = -10;
        cameraRig.clearFlags = CameraClearFlags.SolidColor;
        cameraRig.backgroundColor = Color.clear;
        cameraRig.transform.SetPositionAndRotation(new Vector3(0, 1.33f, 2), Quaternion.Euler(0, 180, 0));
        cameraRig.fieldOfView = 28.6f;
        cameraRig.aspect = 720f / 840;
        cameraRig.farClipPlane = 5;
        cameraRig.allowHDR = cameraRig.allowMSAA = false;
        large = new RenderTexture(1440, 1680, 24, RenderTextureFormat.ARGB32, RenderTextureReadWrite.sRGB);
        output = new RenderTexture(720, 840, 0, RenderTextureFormat.ARGB32, RenderTextureReadWrite.sRGB);
        large.Create();
        output.Create();
        material = new Material(resolve);
        cameraRig.targetTexture = large;
        Camera.onPostRender += ResolveFrame;
        StartCoroutine(RenderWhileHidden());
        sender = gameObject.AddComponent<SpoutSender>();
        sender.enabled = false;
        sender.SetResources(resources);
        sender.captureMethod = CaptureMethod.Texture;
        sender.keepAlpha = true;
        sender.spoutName = SenderName;
        sender.sourceTexture = output;
    }

    void ResolveFrame(Camera cameraRig)
    {
        if (cameraRig != capture) return;
        var active = RenderTexture.active;
        Graphics.Blit(large, output, material);
        RenderTexture.active = active;
        resolvedFrame = Time.frameCount;
    }

    IEnumerator RenderWhileHidden()
    {
        // Unity may suppress camera rendering when the window is minimized.
        // Always resolve after skinned mesh updates, including when no preview is drawn.
        var end = new WaitForEndOfFrame();
        while (!stopping)
        {
            yield return end;
            if (Time.frameCount != resolvedFrame)
            {
                if (check != null) check.HiddenFrames++;
                capture.Render();
            }
        }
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
        hair = new HairDriver(actor.transform, original: !looseHair, pendulum: pendulum);
        tie = new TieDriver(actor.transform);
    }

    void Apply(MotionSample s, float dt)
    {
        body.Apply(s, dt);
        face.Apply(s, dt);
        hair.Apply(dt);
        tie.Apply(dt);
    }

    void SetState(string value)
    {
        if (state == value) return;
        state = value;
        tracking = value == "TRACKED";
        check?.Log(value);
    }

    void Notify(string text)
    {
        notice = text;
        noticeUntil = Now + 2;
    }

    void Save()
    {
        try { settings.Save(file); }
        catch (Exception e)
        {
            Debug.LogWarning(e.Message);
            Notify("保存失敗　今回の変更は次回に引き継げません");
        }
    }

    void Release()
    {
        input?.Dispose();
        input = null;
        calibration = null;
    }

    void Failed(SocketException ex)
    {
        Release();
        Debug.LogWarning("Live input: " + ex.SocketErrorCode);
        SetState("FAILED");
    }

    void Switch()
    {
        Release();
        rate = samples = 0;
        lastRead = double.NegativeInfinity;
        previous = -1;
        window = Now;
        if (settings.live)
        {
            ResetDrivers(settings.Neutral(replay?.Neutral ?? missing));
            try
            {
                if (check != null) input = new LiveInput(51847, true);
                else if (allowLive) input = new LiveInput(49983, false);
                else throw new InvalidOperationException("Live input not authorized");
                SetState("WAITING");
            }
            catch (SocketException ex) { Failed(ex); }
        }
        else
        {
            replay?.Restart(Now);
            SetState(replay == null ? "NO_REPLAY" : "REPLAY");
        }
    }

    void ToggleMode()
    {
        if (!allowLive && check == null) { Notify(pendulum ? "Start-Remie-Pendulum.cmd から起動" : "ライブは Start-Remie.cmd から起動"); return; }
        noticeUntil = 0;
        settings.live = !settings.live;
        Switch();
        Save();
    }

    void ToggleSender()
    {
        if (!allowLive && check == null) { Notify(pendulum ? "Start-Remie-Pendulum.cmd から起動" : "送信は Start-Remie.cmd から起動"); return; }
        settings.sending = !sender.enabled;
        sender.enabled = settings.sending;
        check?.Log("SENDER " + sender.enabled);
        Save();
    }

    void Calibrate()
    {
        if (!settings.live || !tracking || calibration != null) return;
        calibration = new FrontCalibration();
        calibrationUntil = Now + 2;
        check?.Log("CALIBRATING");
    }

    void CancelCalibration()
    {
        calibration = null;
        Notify("校正中断　正面で静止して再試行");
        check?.Log("CANCELLED");
    }

    void LiveStep()
    {
        double now = Now;
        int count = 0;
        try
        {
            while (input != null && count < 8 && input.TryRead(out var s))
            {
                count++;
                samples++;
                float dt = previous < 0 || now - lastRead > .1 ? 1f / 60 : Mathf.Clamp(s.time - previous, .0001f, .1f);
                previous = s.time;
                lastRead = now;
                SetState(s.tracked ? "TRACKED" : "UNTRACKED");
                if (calibration != null)
                {
                    try
                    {
                        if (calibration.Add(s, settings))
                        {
                            calibration = null;
                            ResetDrivers(settings.Neutral(missing));
                            Notify("校正しました");
                            Save();
                            check?.Log("CALIBRATED");
                        }
                    }
                    catch (InvalidDataException) { CancelCalibration(); }
                }
                Apply(s, dt);
            }
        }
        catch (SocketException ex) { Failed(ex); }
        if (now - window >= .5)
        {
            rate = (int)Math.Round(samples / (now - window));
            samples = 0;
            window = now;
        }
        if (count == 0 && now - lastRead > .1)
        {
            if (now - lastRead > .25 && input != null)
                SetState(previous < 0 ? (input.InvalidCount == 0 ? "WAITING" : "INVALID") : "SILENT");
            Apply(missing, Mathf.Min(.1f, Time.unscaledDeltaTime));
        }
        if (calibration != null && (now > calibrationUntil || now - lastRead > .15)) CancelCalibration();
    }

    void Update()
    {
        if (stopping || settings == null) return;
        if (check != null)
        {
            switch (check.Command(Now))
            {
                case "mode": ToggleMode(); break;
                case "sender": ToggleSender(); break;
                case "calibrate": Calibrate(); break;
                case "shot": StartCoroutine(check.Shot(output)); break;
                case "quit": RequestQuit(); return;
            }
            if (check.Frozen) return;
        }
        if (settings.live) LiveStep();
        else if (replay != null)
        {
            replay.Advance(Now, ResetDrivers, Apply);
            if (check != null && replay.Time > .2) check.Playing(replay.Segment);
        }
        check?.Sample(body, face);
    }

    string Status()
    {
        if (calibration != null) return "正面を向いてください";
        if (Now < noticeUntil) return notice;
        switch (state)
        {
            case "FAILED": return "受信失敗　再生に切り替えてから再試行";
            case "INVALID": return "受信失敗　入力形式を確認してください";
            case "TRACKED": return rate == 0 ? "受信中" : $"受信中　{rate} Hz";
            case "UNTRACKED": return "追跡停止　顔が見つかりません";
            case "SILENT": return "信号途絶　再受信を待っています";
            case "REPLAY": return $"再生中　区間 {replay.Segment} / 7　{replay.Time:F1} 秒";
            case "NO_REPLAY": return "エラー　再生データがありません";
            default: return "未受信　iPhone の送信を待っています";
        }
    }

    void OnGUI()
    {
        if (!output || stopping || settings == null) return;
        if (Event.current.type == EventType.Repaint)
        {
            if (check != null) check.Repaints++;
            GUI.DrawTexture(new Rect(0, 0, Screen.width, Mathf.Max(1, Screen.height - RuntimePanel.Height)),
                output, ScaleMode.ScaleToFit, true);
        }
        panel.Draw(Status(), settings.live, tracking, calibration != null, sender.enabled,
            ToggleMode, Calibrate, ToggleSender, Application.Quit);
    }

    bool RequestQuit()
    {
        if (!stopping) StartCoroutine(Close());
        return closed;
    }

    IEnumerator Close()
    {
        stopping = true;
        Release();
        RenderTexture.active = null;
        sender.enabled = false;
        // Flush Klak's native render-thread close event before tearing down D3D.
        yield return new WaitForEndOfFrame();
        yield return null;
        yield return new WaitForEndOfFrame();
        closed = true;
        check?.Close();
        Application.Quit();
    }

    void OnDestroy()
    {
        Application.wantsToQuit -= RequestQuit;
        Camera.onPostRender -= ResolveFrame;
        Release();
        if (sender) sender.enabled = false;
        Destroy(output);
        Destroy(large);
        Destroy(material);
    }
}
