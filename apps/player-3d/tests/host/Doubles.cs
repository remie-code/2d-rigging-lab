using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Contract;
using RiggingLab.Stage3D.Runtime;
using RiggingLab.Stage3D.Input;
using RiggingLab.Stage3D.Format;

namespace RiggingLab.Stage3D.Transport
{
    sealed class StageTransport : IDisposable
    {
        public static StageTransport Current;
        public StageTransport(string[] args) => Current = this;
        public readonly Queue<JObject> Requests = new Queue<JObject>();
        public readonly Queue<JObject> Replies = new Queue<JObject>();
        public readonly StageAutonomousInbox Autonomous = new StageAutonomousInbox();
        public bool Disconnected { get; set; }
        public double NowMs { get; set; }
        public RiggingLab.Stage3D.Input.StageInputFrame ReadInput() => default;
        public object ReadHands() => this;
        public bool TryRead(out JObject message)
        {
            message = Requests.Count > 0 ? Requests.Dequeue() : null;
            return message != null;
        }
        public void Send(JObject message)
        {
            if ((string)message["type"] == "ready" && StageRenderer.Count == 0)
                throw new Exception("Ready before first render");
            Replies.Enqueue(message);
        }
        public bool Disposed { get; private set; }
        public void Dispose() => Disposed = true;
    }
}

namespace RiggingLab.Stage3D.Output
{
    enum StageSenderState { Off, Starting, Active, Stopping, Failed }

    sealed class StageSender : IDisposable
    {
        public static StageSender Current;
        public StageSender() => Current = this;
        public void ReportFailure(string detail) => Console.WriteLine(detail);
        public bool Unconfirmed { get; private set; }
        public void ReportUnconfirmedRelease() => Unconfirmed = true;
        public StageSenderState State { get; set; }
        public string Error { get; set; } = "OUTPUT_CONFLICT";
        public string Name { get; private set; }
        public void Start(string name, RenderTexture texture) { Name = name; State = StageSenderState.Starting; }
        public int Sends { get; private set; }
        public long LastSequence { get; private set; }
        public void Send(long sampleSeq) { Sends++; LastSequence = sampleSeq; }
        public void Poll() { }
        public void Stop()
        {
            if (State == StageSenderState.Failed && Error == "OUTPUT_RELEASE_FAILED") return;
            State = State == StageSenderState.Off || State == StageSenderState.Failed
                ? StageSenderState.Off : StageSenderState.Stopping;
        }
        public Action OnDispose { get; set; }
        public void Dispose() => OnDispose?.Invoke();
    }
}

namespace RiggingLab.Stage3D.Format
{
    sealed class StageModel
    {
        public string modelId => "model";
        public string sha256 => "sha";
        public object camera => null;
        public object motion => null;
    }

    sealed class StageBindings { }

    sealed class StageClip
    {
        public string Id, Kind;
        public double DurationMs = 300, CueMs = 75;
    }

    sealed class StageMotionLibrary
    {
        public readonly Dictionary<string, StageClip> Speech = new Dictionary<string, StageClip>();
        public readonly Dictionary<string, StageClip> Neutral = new Dictionary<string, StageClip>();
        public readonly string[] Issues = Array.Empty<string>();
        public object Calibration => null;
        public JObject Capabilities => new JObject {
            ["speechIds"] = new JArray(Speech.Keys), ["neutralIds"] = new JArray(Neutral.Keys)
        };
        public static StageMotionLibrary Load(JObject page, object model, object bindings, object root)
        {
            var library = new StageMotionLibrary();
            foreach (string id in page["speech"].Values<string>())
                library.Speech.Add(id, new StageClip { Id = id, Kind = "speech" });
            foreach (string id in page["neutral"].Values<string>())
                library.Neutral.Add(id, new StageClip { Id = id, Kind = id == "hold" ? "sustained" : "temporary" });
            return library;
        }
    }
}

namespace RiggingLab.Stage3D.Motion
{
    sealed class AutonomousBody
    {
        public const double IdleSettleMs = 1200;
        public float Contact => 0;
        public float FootSlipMm => 0;
        public float WristErrorMm => 0;
    }

    sealed class AutonomousDriver : IDisposable
    {
        public static Action OnCompleteTrace;
        public void CompleteTrace() => OnCompleteTrace?.Invoke();
        public static string Speech, Pose, Gesture;
        public static float A;
        public static bool HasGaze;
        public static int Applied;
        public static bool Disposed;
        public AutonomousBody Body { get; } = new AutonomousBody();
        public AutonomousGaze Reflex { get; } = new AutonomousGaze();
        public static long PlaySeq;
        public static double ClipMs;
        public AutonomousDriver(object bindings, object profile, StageMotion motion, object calibration,
            object root, Random random) { Disposed = false; Applied = 0; }
        public void Apply(AutonomousFrame frame, double nowMs, float dt, StageClip speech, double speechMs, long playSeq,
            StageClip pose, double poseMs, StageClip gesture, double gestureMs, bool interrupted)
        {
            A = frame?.Vowels[0] ?? 0;
            HasGaze = frame?.Gaze != null;
            Applied++;
            PlaySeq = playSeq;
            ClipMs = speechMs;
            Speech = speech?.Id;
            Pose = pose?.Id;
            Gesture = gesture?.Id;
        }
        public void Dispose() => Disposed = true;
    }

    sealed class StageMotion
    {
        public static float LastDt;
        public StageMotion(object root, object bindings, object profile) { }
        bool autonomous;
        public void ActivateAutonomous() => autonomous = true;
        public void Tick(object input, object hands, float dt)
        {
            if (autonomous) throw new Exception("Tracking input after autonomous activation");
            if (hands != Transport.StageTransport.Current) throw new Exception("Missing hand input");
            LastDt = dt;
        }
    }
}

namespace RiggingLab.Stage3D.Runtime
{
    static class Debug
    {
        public static void Log(string message) { }
        public static void LogError(string message) => Console.WriteLine(message);
        public static void LogWarning(string message) => Console.WriteLine(message);
        public static Exception LastException;
        public static void LogException(Exception e) => LastException = e;
    }

    sealed class StageWindow
    {
        public bool Visible { get; private set; }
        public void SetVisible(bool visible) => Visible = visible;
    }

    sealed class StageAvatar : IDisposable
    {
        public StageAvatar(string path, string id, string hash)
        {
            if (path == "missing") throw new System.IO.FileNotFoundException();
        }
        public StageModel Model { get; } = new StageModel();
        public StageAvatar Actor => this;
        public UnityEngine.Transform transform => null;
        public StageBindings Bindings => null;
        public void Dispose() { }
    }

    sealed class RenderTexture { public int width, height; }

    sealed class StageRenderer : IDisposable
    {
        public static int Count;
        public static bool Disposed;
        public StageRenderer(object camera) { Count = Transfers = 0; Disposed = false; }
        public RenderTexture Output { get; private set; }
        public static int Transfers { get; private set; }
        RenderTexture transfer;
        public RenderTexture PrepareTransfer() => transfer = new RenderTexture();
        public void CopyForSender()
        {
            if (transfer == null) throw new Exception("No sender target");
            Transfers++;
        }
        public void ReleaseTransfer() => transfer = null;
        public void SetFrame(StageFrame frame) => Output = new RenderTexture { width = frame.pixelWidth, height = frame.pixelHeight };
        public void SetView(StageFrame frame, StageView view) { }
        public void Snapshot(string file) => throw new Exception("Unexpected image capture");
        public static bool FailRender;
        public void Render()
        {
            if (FailRender) throw new InvalidOperationException("Render fault");
            Count++;
        }
        public void Dispose() => Disposed = true;
    }
}
