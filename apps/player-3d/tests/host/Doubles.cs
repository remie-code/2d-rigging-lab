using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Contract;
using RiggingLab.Stage3D.Runtime;

namespace RiggingLab.Stage3D.Transport
{
    sealed class StageTransport : IDisposable
    {
        public static StageTransport Current;
        public StageTransport(string[] args) => Current = this;
        public readonly Queue<JObject> Requests = new Queue<JObject>();
        public readonly Queue<JObject> Replies = new Queue<JObject>();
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
        public void Send(long sampleSeq) { }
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

namespace RiggingLab.Stage3D.Motion
{
    sealed class StageMotion
    {
        public static float LastDt;
        public StageMotion(object root, object bindings, object profile) { }
        public void Tick(object input, object hands, float dt)
        {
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
        public (string modelId, string sha256, object camera, object motion) Model => ("model", "sha", null, null);
        public StageAvatar Actor => this;
        public object transform => null;
        public object Bindings => null;
        public void Dispose() { }
    }

    sealed class RenderTexture { public int width, height; }

    sealed class StageRenderer : IDisposable
    {
        public static int Count;
        public static bool Disposed;
        public StageRenderer(object camera) { Count = 0; Disposed = false; }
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
