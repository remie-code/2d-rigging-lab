using System;
using System.Runtime.InteropServices;
using UnityEngine;
using UnityEngine.Rendering;

namespace RiggingLab.Stage3D.Output
{
    public enum StageSenderState { Off, Starting, Active, Stopping, Failed }

    // One Stage per player process. The host keeps the texture alive until Off or Failed.
    public sealed class StageSender : IDisposable
    {
        const string Plugin = "StageSpout";
        [DllImport(Plugin)] static extern IntPtr StageRenderEvent();
        [DllImport(Plugin)] static extern int StageConfigure([MarshalAs(UnmanagedType.LPStr)] string name, IntPtr source);
        [DllImport(Plugin)] static extern int StageStatus();
        [DllImport(Plugin)] static extern void StageStopping();
#if STAGE_ISOLATED
        [DllImport(Plugin)] static extern IntPtr StageDiagnostic();
        [DllImport(Plugin)] static extern int StageEnableTiming();
        [DllImport(Plugin)] static extern IntPtr StageFrameTimes(out int count, out int dropped, out long frequency);
        string timingFile;
#endif

        public StageSenderState State { get; private set; }
        public string Name { get; private set; }
        public string Error { get; private set; }
        IntPtr callback;
        string requested;

        public void Start(string name, RenderTexture texture)
        {
            if (State != StageSenderState.Off) throw new InvalidOperationException("Sender must be off");
            if (SystemInfo.graphicsDeviceType != GraphicsDeviceType.Direct3D11 || !texture || !texture.IsCreated()
                || string.IsNullOrEmpty(name) || Array.Exists(name.ToCharArray(), c => c > 127 || c == 0))
            {
#if STAGE_ISOLATED
                Debug.LogError("[Stage3D] Native output invalid texture or sender name");
#endif
                Fail(false);
                return;
            }
            try
            {
                callback = StageRenderEvent();
#if STAGE_ISOLATED
                string path = Environment.GetEnvironmentVariable("STAGE_TEST_FRAME_TIMES");
                if (timingFile == null && !string.IsNullOrEmpty(path))
                {
                    if (!System.IO.Path.IsPathFullyQualified(path) || StageEnableTiming() == 0)
                        throw new InvalidOperationException("Cannot enable native frame timing");
                    using var process = System.Diagnostics.Process.GetCurrentProcess();
                    timingFile = path + "." + process.Id + ".sender.csv";
                }
#endif
                bool configured = callback != IntPtr.Zero && StageConfigure(name, texture.GetNativeTexturePtr()) != 0;
#if STAGE_ISOLATED
                Debug.Log($"[Stage3D] Native output callback={callback != IntPtr.Zero} configured={configured} format={texture.graphicsFormat}");
#endif
                if (!configured)
                {
                    Fail(false);
                    return;
                }
                requested = name;
                State = StageSenderState.Starting;
                GL.IssuePluginEvent(callback, 1);
            }
            catch (Exception e) when (e is DllNotFoundException || e is EntryPointNotFoundException || e is BadImageFormatException)
            {
#if STAGE_ISOLATED
                Debug.LogError("[Stage3D] Native output load failed: " + e.GetType().Name);
#endif
                Fail(false);
            }
        }

        public void Send()
        {
            if (State == StageSenderState.Active || State == StageSenderState.Starting)
                GL.IssuePluginEvent(callback, 2);
        }

        public void Stop()
        {
            if (State == StageSenderState.Failed)
            {
                if (Error == "OUTPUT_RELEASE_FAILED") return;
                Error = null;
                State = StageSenderState.Off;
                return;
            }
            if (State == StageSenderState.Off || State == StageSenderState.Stopping) return;
            State = StageSenderState.Stopping;
            StageStopping();
            GL.IssuePluginEvent(callback, 3);
        }

        public StageSenderState Poll()
        {
            if (State == StageSenderState.Off || State == StageSenderState.Failed) return State;
            int status = StageStatus();
#if STAGE_ISOLATED
            if (status < 0 || (State == StageSenderState.Starting && status == (int)StageSenderState.Active))
                Debug.Log($"[Stage3D] Native output status={status} {Marshal.PtrToStringAnsi(StageDiagnostic())}");
#endif
            if (status < 0)
            {
                Fail(status == -2);
                if (status == -3) Error = "OUTPUT_RELEASE_FAILED";
            }
            else
            {
                State = (StageSenderState)status;
                // Active is published only after the native name matches before and after registration.
                Name = State == StageSenderState.Active ? requested : null;
            }
            return State;
        }

        void Fail(bool conflict)
        {
            State = StageSenderState.Failed;
            Error = conflict ? "OUTPUT_CONFLICT" : "OUTPUT_FAILED";
            Name = null;
        }

        public void Dispose()
        {
            Stop();
#if STAGE_ISOLATED
            if (timingFile == null) return;
            var buffer = StageFrameTimes(out int count, out int dropped, out long hz);
            if (buffer == IntPtr.Zero) throw new InvalidOperationException("Sender timing unavailable before release");
            var ticks = new long[count];
            Marshal.Copy(buffer, ticks, 0, count);
            using var file = new System.IO.FileStream(timingFile, System.IO.FileMode.CreateNew, System.IO.FileAccess.Write);
            using var csv = new System.IO.StreamWriter(file);
            csv.WriteLine("qpcTicks,qpcFrequency,sequence,dropped");
            for (int i = 0; i < count; i++)
                csv.WriteLine(FormattableString.Invariant($"{ticks[i]},{hz},{i + 1},{dropped}"));
            if (dropped != 0) Debug.LogError($"[Stage3D] Invalid sender timing: dropped={dropped}");
            timingFile = null;
#endif
        }
    }
}
