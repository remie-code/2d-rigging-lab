#if STAGE_ISOLATED
using System;
using System.IO;
using System.Runtime.InteropServices;
using RiggingLab.Stage3D.Input;
using UnityEngine;

namespace RiggingLab.Stage3D.Runtime
{
    sealed class StageEvidence : IDisposable
    {
        [DllImport("kernel32.dll")] static extern bool QueryPerformanceCounter(out long ticks);
        [DllImport("kernel32.dll")] static extern bool QueryPerformanceFrequency(out long frequency);
        readonly StreamWriter frames;
        readonly long frequency;
        readonly string directory = Environment.GetEnvironmentVariable("STAGE_TEST_CAPTURE_DIR");
        StageInputState? state;
        long revision, samples;
        bool valid, motionMirror;
        double maxDelay;
        int captures;

        public bool Freeze => !string.IsNullOrEmpty(directory);

        public StageEvidence()
        {
            string path = Environment.GetEnvironmentVariable("STAGE_TEST_FRAME_TIMES");
            if (string.IsNullOrEmpty(path)) return;
            if (!Path.IsPathFullyQualified(path) || !QueryPerformanceFrequency(out frequency) || frequency <= 0)
                throw new InvalidDataException("Expected an absolute frame log path and QPC support");
            using var process = System.Diagnostics.Process.GetCurrentProcess();
            string file = path + "." + process.Id + ".render.csv";
            frames = new StreamWriter(new FileStream(file, FileMode.CreateNew, FileAccess.Write, FileShare.Read));
            frames.WriteLine("qpcTicks,qpcFrequency,outputActive,pixelWidth,pixelHeight,previewVisible");
        }

        // Same Windows clock as the isolated sender/receiver. This marks the end
        // of the Unity render submission, not completion on the GPU.
        public void Frame(bool active, int width, int height, bool visible)
        {
            if (frames == null) return;
            if (!QueryPerformanceCounter(out long ticks)) throw new IOException("QPC unavailable");
            frames.WriteLine(FormattableString.Invariant($"{ticks},{frequency},{(active ? 1 : 0)},{width},{height},{(visible ? 1 : 0)}"));
        }

        public void Dispose() => frames?.Dispose();

        public void Sample(StageInputFrame input, double nowMs)
        {
            if (input.IsNewSample)
            {
                samples++;
                maxDelay = Math.Max(maxDelay, nowMs - input.ReceivedMs);
            }
            var calibration = input.Sample?.Calibration;
            long current = calibration?.Revision ?? 0;
            bool calibrated = calibration?.Valid == true;
            bool mirror = input.Sample?.MotionMirror == true;
            if (input.State == state && current == revision && calibrated == valid && mirror == motionMirror) return;
            motionMirror = mirror;
            state = input.State;
            revision = current;
            valid = calibrated;
            Summary();
        }

        public void Summary()
        {
            Debug.Log(FormattableString.Invariant($"[Stage3D] INPUT state={state} revision={revision} valid={valid} samples={samples} maxReceiveRenderMs={maxDelay:F2} motionMirror={motionMirror}"));
        }

        public void Capture(StageRenderer stage, string name, double nowMs)
        {
            if (!Freeze) return;
            if (!Path.IsPathFullyQualified(directory)) throw new InvalidDataException("Expected an absolute capture directory");
            Directory.CreateDirectory(directory);
            string file = $"sender-{++captures}.png";
            stage.Snapshot(Path.Combine(directory, file));
            Debug.Log(FormattableString.Invariant($"[Stage3D] CAPTURE {file} sender={name} {stage.Output.width}x{stage.Output.height} timeMs={nowMs:F2}"));
        }
    }
}
#endif
