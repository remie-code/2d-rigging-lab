using System;
using System.IO;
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
        [DllImport(Plugin)] static extern IntPtr StageDiagnostic();
        [DllImport(Plugin)] static extern IntPtr StageTakeWaitEvent();
#if STAGE_ISOLATED
        [DllImport(Plugin)] static extern int StageEnableTiming();
        [DllImport(Plugin)] static extern IntPtr StageFrameTimes(out int count, out int dropped, out long frequency);
        [DllImport(Plugin)] static extern IntPtr StageGpuWaitTicks();
        [DllImport(Plugin)] static extern IntPtr StageRenderThreads();
        [DllImport(Plugin)] static extern IntPtr StageSampleSequences();
        readonly bool traceInput = Environment.GetEnvironmentVariable("STAGE_TEST_INPUT_TRACE") == "1";
        string timingFile;
#endif

        public StageSenderState State { get; private set; }
        public string Name { get; private set; }
        public string Error { get; private set; }
        IntPtr callback;
        string requested;

        // Unity truncates the slot's -logFile on every launch. Keep failures and wait transitions,
        // independently of the sender lifecycle and without logging the command line.
        internal void ReportFailure(string detail) => Report(detail, true);

        internal void ReportUnconfirmedRelease()
        {
            DrainWaitEvents();
            ReportFailure("gpuWait=release-unconfirmed " + Marshal.PtrToStringAnsi(StageDiagnostic()));
        }

        void DrainWaitEvents()
        {
            IntPtr detail;
            while ((detail = StageTakeWaitEvent()) != IntPtr.Zero)
                Report(Marshal.PtrToStringAnsi(detail), false);
        }

        void Report(string detail, bool failed)
        {
            string line = $"[Stage3D] Native output {detail} state={State} frame={Time.frameCount} uptimeMs={(long)(Time.realtimeSinceStartupAsDouble * 1000)}";
            if (failed) Debug.LogError(line);
            else Debug.Log(line);
            try
            {
                string log = Application.consoleLogPath;
                if (string.IsNullOrEmpty(log) || !Path.IsPathFullyQualified(log)) return;
                string path = Path.Combine(Path.GetDirectoryName(log), "stage3d-output.log");
                if (File.Exists(path) && new FileInfo(path).Length >= 128 * 1024)
                {
                    string previous = Path.ChangeExtension(path, "previous.log");
                    if (File.Exists(previous)) File.Delete(previous);
                    File.Move(path, previous);
                }
                using var process = System.Diagnostics.Process.GetCurrentProcess();
                File.AppendAllText(path, $"{DateTimeOffset.Now:O} pid={process.Id} {line}{Environment.NewLine}");
            }
            catch (Exception e) { Debug.LogWarning("[Stage3D] Output diagnostic unavailable: " + e.GetType().Name); }
        }

        public void Start(string name, RenderTexture texture)
        {
            if (State != StageSenderState.Off) throw new InvalidOperationException("Sender must be off");
            if (SystemInfo.graphicsDeviceType != GraphicsDeviceType.Direct3D11 || !texture || !texture.IsCreated()
                || string.IsNullOrEmpty(name) || Array.Exists(name.ToCharArray(), c => c > 127 || c == 0))
            {
                ReportFailure($"step=validate api={SystemInfo.graphicsDeviceType} textureReady={texture && texture.IsCreated()}");
                Fail(false);
                return;
            }
            try
            {
                callback = StageRenderEvent();
                DrainWaitEvents(); // Validate the plugin ABI before retaining a Unity texture.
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
                    ReportFailure($"step=configure callback={callback != IntPtr.Zero} format={texture.graphicsFormat}");
                    Fail(false);
                    return;
                }
                requested = name;
                State = StageSenderState.Starting;
                GL.IssuePluginEvent(callback, 1);
            }
            catch (Exception e) when (e is DllNotFoundException || e is EntryPointNotFoundException || e is BadImageFormatException)
            {
                ReportFailure("step=load error=" + e.GetType().Name);
                Fail(false);
            }
        }

        public void Send(long sampleSeq)
        {
            if (State != StageSenderState.Active && State != StageSenderState.Starting) return;
            int id = 2;
#if STAGE_ISOLATED
            // The event travels with this render submission. A later main-thread sample
            // must not change the tag of a transfer already waiting for the GPU.
            if (traceInput) id = checked(1000 + (int)sampleSeq);
#endif
            GL.IssuePluginEvent(callback, id);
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
            DrainWaitEvents();
            // A pending transfer needs a render-thread poll even after normal sends stop.
            if (State == StageSenderState.Stopping && status == (int)StageSenderState.Stopping)
                GL.IssuePluginEvent(callback, 4);
#if STAGE_ISOLATED
            if (State == StageSenderState.Starting && status == (int)StageSenderState.Active)
                Debug.Log($"[Stage3D] Native output status={status} {Marshal.PtrToStringAnsi(StageDiagnostic())}");
#endif
            if (status < 0)
            {
                string detail;
                try { detail = Marshal.PtrToStringAnsi(StageDiagnostic()); }
                catch (EntryPointNotFoundException) { detail = "step=unknown"; }
                ReportFailure($"status={status} {detail}");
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
            if (timingFile == null || State == StageSenderState.Stopping || Error == "OUTPUT_RELEASE_FAILED") return;
            var buffer = StageFrameTimes(out int count, out int dropped, out long hz);
            if (buffer == IntPtr.Zero) throw new InvalidOperationException("Sender timing unavailable before release");
            var ticks = new long[count];
            Marshal.Copy(buffer, ticks, 0, count);
            var gpu = new long[count];
            var threads = new long[count];
            if (traceInput)
            {
                var sequences = new long[count];
                Marshal.Copy(StageSampleSequences(), sequences, 0, count);
                using var trace = new StreamWriter(new FileStream(Path.ChangeExtension(timingFile, "input.csv"),
                    FileMode.CreateNew, FileAccess.Write));
                trace.WriteLine("sequence,sampleSeq");
                for (int i = 0; i < count; i++)
                    trace.WriteLine(FormattableString.Invariant($"{i + 1},{sequences[i]}"));
            }
            Marshal.Copy(StageGpuWaitTicks(), gpu, 0, count);
            Marshal.Copy(StageRenderThreads(), threads, 0, count);
            string gpuPath = timingFile.Substring(0, timingFile.Length - "sender.csv".Length) + "gpu.csv";
            using var gpuFile = new FileStream(gpuPath, FileMode.CreateNew, FileAccess.Write);
            using var details = new StreamWriter(gpuFile);
            details.WriteLine("sequence,gpuWaitTicks,renderThreadId");
            for (int i = 0; i < count; i++)
                details.WriteLine(FormattableString.Invariant($"{i + 1},{gpu[i]},{threads[i]}"));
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
