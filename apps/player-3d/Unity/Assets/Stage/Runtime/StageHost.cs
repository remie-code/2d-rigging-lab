#if STAGE_HOST
using System;
using System.IO;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Contract;
using RiggingLab.Stage3D.Motion;
using RiggingLab.Stage3D.Output;
using RiggingLab.Stage3D.Transport;
using UnityEngine;
using static RiggingLab.Stage3D.Runtime.StageControls;

namespace RiggingLab.Stage3D.Runtime
{
    sealed class StageHost : IDisposable
    {
        readonly StageTransport transport;
        readonly StageWindow preview = new StageWindow();
        readonly StageSender sender = new StageSender();
        readonly StageAutonomous autonomous = new StageAutonomous();
        StageRenderer stage;
        StageAvatar avatar;
        StageMotion motion;
        string senderName;
        long revision, configureSeq, outputSeq, stopSeq;
        bool ready, stopping, startingOutput, viewPending, viewDirty;
        StageView proposed;
        JObject terminalError;
        double stopDeadline;
#if STAGE_ISOLATED
        readonly StageEvidence evidence = new StageEvidence();
#endif

        public bool Exited { get; private set; }
        public int ExitCode { get; private set; }
        public bool Visible => ready && !stopping && preview.Visible;
        public RenderTexture Output => stage.Output;
        public StageFrame Frame { get; private set; }
        public StageView View { get; private set; }

        public StageHost(string[] args)
        {
            preview.SetVisible(false);
#if UNITY_STANDALONE_WIN && !UNITY_EDITOR
            transport = new StageTransport(args, () => System.Diagnostics.Process.GetCurrentProcess().Kill());
#else
            transport = new StageTransport(args);
#endif
        }

        public void Update(float dt)
        {
            if (Exited) return;
            try
            {
                if (transport.Disconnected && !stopping) Shutdown(0);
                if (Exited) return;
                sender.Poll();
                if (stopping) { FinishStop(); return; }
                CheckOutput();
                if (stopping || Exited) return;
                if (outputSeq == 0 && transport.TryRead(out var command)) Dispatch(command);
                if (stopping || stage == null) return;

                // Explicit rendering after the pose update also runs without a visible window.
                var input = autonomous.Active ? default : transport.ReadInput();
                JObject gesture = null;
#if STAGE_ISOLATED
                if (!evidence.Freeze)
#endif
                {
                    if (autonomous.Active) gesture = autonomous.Tick(transport.Autonomous, transport.NowMs, dt);
                    else motion.Tick(input, transport.ReadHands(), dt);
                }
                stage.Render();
                if (gesture != null) transport.Send(gesture);
#if STAGE_ISOLATED
                evidence.Frame(sender.State == StageSenderState.Active, Frame.pixelWidth, Frame.pixelHeight, preview.Visible);
                evidence.Sample(input, transport.NowMs);
#endif
                if (!ready) Ready();
                if (sender.State == StageSenderState.Active || sender.State == StageSenderState.Starting)
                {
                    stage.CopyForSender();
                    sender.Send(autonomous.Active ? autonomous.FrameSequence : input.Sample?.SampleSeq ?? 0);
                }
                if (viewDirty && !viewPending)
                {
                    transport.Send(Edit(View, revision));
                    proposed = View;
                    viewPending = true;
                    viewDirty = false;
                }
            }
            catch (Exception e)
            {
                if (stopping) { Debug.LogException(e); ExitFailed(); }
                else Fail(e, ready ? "RUNTIME_FAILED" : "RENDER_FAILED", ready ? 0 : configureSeq);
            }
        }

        void Dispatch(JObject request)
        {
            long seq = (long)request["seq"];
            string type = (string)request["type"];
            if (!ready)
            {
                if (type != "configure") throw new InvalidDataException("Expected configure");
                Configure(seq, request);
                return;
            }
            switch (type)
            {
                case "autonomousActivate":
                    bool final = (bool)request["final"];
                    var activated = Reply("autonomousActivated", seq);
                    activated["final"] = final;
                    activated["capabilities"] = autonomous.Activate((JObject)request["approval"], final,
                        avatar.Model, avatar.Bindings, avatar.Actor.transform, motion);
                    transport.Send(activated);
                    break;
                // A live reader alone is no proof that rendering is making progress.
                case "ping":
                    transport.Send(Reply("pong", seq));
                    break;
                case "output":
                    startingOutput = (bool)request["enabled"];
                    outputSeq = seq;
                    if (!startingOutput) BeginRelease();
                    else if (sender.State == StageSenderState.Off)
                    {
                        try { sender.Start(senderName, stage.PrepareTransfer()); }
                        catch (InvalidOperationException e) when (sender.State == StageSenderState.Off)
                        {
                            stage.ReleaseTransfer();
                            sender.ReportFailure("step=prepare-transfer error=" + e.GetType().Name);
                            Debug.LogWarning(e.Message);
                            transport.Send(Error("OUTPUT_FAILED", seq));
                            outputSeq = 0;
                        }
                    }
                    break;
                case "frame":
                    if (sender.State != StageSenderState.Off) throw new InvalidDataException("Output still active");
                    try
                    {
                        var next = StageControls.Frame(request["frame"]);
                        stage.SetFrame(next);
                        stage.SetView(next, View);
                        Frame = next;
                    }
                    catch (Exception e)
                    {
                        Debug.LogWarning(e.Message);
                        transport.Send(Error("FRAME_FAILED", seq));
                        return;
                    }
                    transport.Send(Reply("frameState", seq));
                    break;
                case "view":
                    long nextRevision = (long)request["revision"];
                    if (nextRevision <= revision) throw new InvalidDataException("Stale view revision");
                    var nextView = StageControls.View(request["view"]);
                    // Preserve pointer movement made while an earlier drag was being acknowledged.
                    if (!viewPending || !viewDirty || !nextView.Equals(proposed))
                    {
                        EditView(nextView);
                        viewDirty = false;
                    }
                    revision = nextRevision;
                    viewPending = false;
                    var changed = Reply("viewState", seq);
                    changed["revision"] = revision;
                    transport.Send(changed);
                    break;
                case "preview":
                    preview.SetVisible((bool)request["visible"]);
                    var state = Reply("previewState", seq);
                    state["visible"] = preview.Visible;
                    transport.Send(state);
                    break;
                case "stop":
                    Shutdown(seq);
                    break;
                default: throw new InvalidDataException("Unexpected control");
            }
        }

        void Configure(long seq, JObject request)
        {
            configureSeq = seq;
            Frame = StageControls.Frame(request["frame"]);
            View = StageControls.View(request["view"]);
            revision = (long)request["revision"];
            senderName = (string)request["senderName"];
            try
            {
                avatar = new StageAvatar((string)request["manifestPath"], (string)request["modelId"], (string)request["sha256"]);
                motion = new StageMotion(avatar.Actor.transform, avatar.Bindings, avatar.Model.motion);
            }
            catch (Exception e)
            {
                string code = e switch {
                    FileNotFoundException _ => "MODEL_MISSING",
                    DirectoryNotFoundException _ => "MODEL_MISSING",
                    InvalidDataException _ when e.Message == "Requested modelId mismatch" ||
                        e.Message == "Requested sha256 mismatch" || e.Message == "Bundle hash mismatch" => "MODEL_CHANGED",
                    InvalidDataException _ when e.Message.Contains("unityVersion") ||
                        e.Message.Contains("Expected target") || e.Message.Contains("schemaVersion") ||
                        e.Message.Contains("Unsupported shader") => "MODEL_INCOMPATIBLE",
                    InvalidDataException _ => "MODEL_INVALID",
                    _ => "MODEL_LOAD"
                };
                Fail(e, code, seq);
                return;
            }
            stage = new StageRenderer(avatar.Model.camera);
            stage.SetFrame(Frame);
            stage.SetView(Frame, View);
            preview.SetVisible((bool)request["previewVisible"]);
        }

        void Ready()
        {
            var state = Reply("ready", configureSeq);
            state["modelId"] = avatar.Model.modelId;
            state["sha256"] = avatar.Model.sha256;
            state["supportsMotionMirror"] = true;
            state["supportsTrackedStance"] = true;
            state["supportsHandTracking"] = true;
            state["supportsAutonomousV1"] = true;
            state["supportsGazeEpoch"] = true;
            state["pixelWidth"] = Output.width;
            state["pixelHeight"] = Output.height;
            state["enabled"] = false;
            transport.Send(state);
            ready = true;
        }

        void CheckOutput()
        {
            if (outputSeq != 0 && !startingOutput && ReleaseExpired())
            {
                // The parent first requests output(false), even for a full process stop.
                // Preserve its three-second deadline and never acknowledge an unconfirmed release.
                terminalError = Error("OUTPUT_FAILED", outputSeq);
                ExitFailed();
                return;
            }
            if (sender.State == StageSenderState.Failed)
            {
                string code = sender.Error == "OUTPUT_CONFLICT" ? "OUTPUT_CONFLICT" : "OUTPUT_FAILED";
                if (outputSeq == 0 || !startingOutput || sender.Error == "OUTPUT_RELEASE_FAILED")
                {
                    Fail(new IOException(code), code, 0);
                    return;
                }
                sender.Stop();
                if (sender.State == StageSenderState.Off) stage.ReleaseTransfer();
                transport.Send(Error(code, outputSeq));
                outputSeq = 0;
                return;
            }
            if (outputSeq == 0 || sender.State != (startingOutput ? StageSenderState.Active : StageSenderState.Off)) return;
            var state = Reply("outputState", outputSeq);
            state["enabled"] = startingOutput;
            if (startingOutput)
            {
                state["senderName"] = sender.Name;
                state["pixelWidth"] = Output.width;
                state["pixelHeight"] = Output.height;
#if STAGE_ISOLATED
                evidence.Capture(stage, sender.Name, transport.NowMs);
#endif
            }
            else stage.ReleaseTransfer();
            transport.Send(state);
            outputSeq = 0;
        }

        public void EditView(StageView view)
        {
            stage.SetView(Frame, view);
            View = view;
            viewDirty = true;
        }

        public void Hide()
        {
            if (stopping) return;
            try
            {
                preview.SetVisible(false);
                if (ready) transport.Send(new JObject { ["type"] = "previewState", ["visible"] = false });
            }
            catch (Exception e) { Fail(e, "RUNTIME_FAILED", 0); }
        }

        public void PreviewFailed(Exception e)
        {
            if (!stopping) Fail(e, "RUNTIME_FAILED", 0);
        }

        void Fail(Exception e, string code, long seq)
        {
            Debug.LogError($"[Stage3D] {code}: {e.Message}");
            // A fatal notification lets the parent terminate this process. Hold it
            // until sender release finishes, fails, or reaches the stop deadline.
            terminalError = Error(code, seq);
            Shutdown(0);
        }

        void ExitFailed()
        {
            ExitCode = 1;
            Exited = true;
            try { if (!transport.Disconnected) transport.Send(terminalError ?? Error("OUTPUT_FAILED", stopSeq)); }
            catch (Exception sendError) { Debug.LogWarning(sendError.GetType().Name); }
        }

        void Shutdown(long seq)
        {
            stopping = true;
            stopSeq = seq;
            ExitCode = seq > 0 ? 0 : 1;
            try { BeginRelease(); }
            catch (Exception error)
            {
                ExitFailed();
                Debug.LogException(error);
            }
        }

        void BeginRelease()
        {
            if (sender.State != StageSenderState.Stopping) stopDeadline = transport.NowMs + 2000;
            sender.Stop();
        }

        bool ReleaseExpired()
        {
            if (sender.State != StageSenderState.Stopping || transport.NowMs <= stopDeadline) return false;
            sender.ReportUnconfirmedRelease();
            return true;
        }

        void FinishStop()
        {
            if (sender.State == StageSenderState.Failed)
            {
                // Loss of ownership cannot be acknowledged as a clean handoff.
                ExitFailed();
                return;
            }
            if (sender.State != StageSenderState.Off)
            {
                if (ReleaseExpired()) throw new TimeoutException("Sender did not stop");
                return;
            }
            if (terminalError != null) { ExitFailed(); return; }
#if STAGE_ISOLATED
            if (stopSeq > 0) autonomous.CompleteTrace();
#endif
            if (stopSeq > 0) transport.Send(Reply("stopped", stopSeq));
            Exited = true;
        }

        public void Dispose()
        {
            void Release(IDisposable resource)
            {
                try { resource?.Dispose(); }
                catch (Exception e) { Debug.LogException(e); }
            }
#if STAGE_ISOLATED
            evidence.Summary();
            Release(evidence);
#endif
            Release(sender);
            // On a failed shutdown leave the transfer target alive until process teardown.
            if (sender.State != StageSenderState.Stopping && sender.Error != "OUTPUT_RELEASE_FAILED")
                Release(stage);
            Release(autonomous);
            Release(avatar);
            Release(transport);
        }
    }
}
#endif
