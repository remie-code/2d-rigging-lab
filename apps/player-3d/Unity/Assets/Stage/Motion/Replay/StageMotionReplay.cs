#if STAGE_MOTION_REPLAY
using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using RiggingLab.Stage3D.Input;
using RiggingLab.Stage3D.Runtime;
using UnityEngine;

namespace RiggingLab.Stage3D.Motion
{
    // Batch-only comparison. Use the production loader, bindings and motion, without a live clock or socket.
    public sealed class StageMotionReplay : MonoBehaviour
    {
        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
        static void Launch()
        {
            if (Array.IndexOf(Environment.GetCommandLineArgs(), "-stageMotionReplay") >= 0)
                new GameObject("Stage motion replay").AddComponent<StageMotionReplay>();
        }

        static string Argument(string name)
        {
            var args = Environment.GetCommandLineArgs();
            int i = Array.IndexOf(args, name);
            if (i < 0 || i + 1 >= args.Length || !Path.IsPathFullyQualified(args[i + 1]))
                throw new ArgumentException("Missing absolute path for " + name);
            return args[i + 1];
        }

        IEnumerator steps;

        void Start() => steps = Run();

        // Keep each requested pose through a full skinning update before sampling the cameras.
        void LateUpdate()
        {
            if (steps == null) return;
            try
            {
                if (steps.MoveNext()) return;
                steps = null;
                Debug.Log("[MotionReplay] completed");
                Application.Quit();
            }
            catch (Exception error)
            {
                steps = null;
                Debug.LogException(error);
                Application.Quit(1);
            }
        }

        void OnDestroy() => (steps as IDisposable)?.Dispose();

        static StreamWriter Output(string directory, string name) =>
            new StreamWriter(new FileStream(Path.Combine(directory, name), FileMode.CreateNew, FileAccess.Write));

        IEnumerator Run()
        {
            if (!Application.isBatchMode) throw new InvalidOperationException("Replay requires -batchmode");
            CultureInfo.CurrentCulture = CultureInfo.InvariantCulture;
            QualitySettings.vSyncCount = 0;
            Application.targetFrameRate = 60;
            var root = Argument("-stageMotionReplay");
            bool mirror = Array.IndexOf(Environment.GetCommandLineArgs(), "-stageMotionMirror") >= 0;
            bool probe = Array.IndexOf(Environment.GetCommandLineArgs(), "-stageMotionProbe") >= 0;
            Debug.Log($"[MotionReplay] motionMirror={mirror} synthetic={probe}");
            var run = Path.Combine(root, "dynamics-pendulum");
            var held = Path.Combine(root, "pendulum-hold");
            if (!File.Exists(Path.Combine(root, "prepared"))) throw new InvalidDataException("Prepare a fresh replay first");
            using var avatar = new StageAvatar(Argument("-stageModel"), null, null);
            var motion = new StageMotion(avatar.Actor.transform, avatar.Bindings, avatar.Model.motion);
            Debug.Log($"[MotionReplay] model {avatar.Model.modelId} bundle {avatar.Model.sha256} {Application.unityVersion} {SystemInfo.graphicsDeviceType}");
            var key = new GameObject("Key").AddComponent<Light>();
            key.type = LightType.Directional;
            key.transform.rotation = Quaternion.Euler(30, 145, 0);
            key.shadows = LightShadows.None;
            if (Array.IndexOf(Environment.GetCommandLineArgs(), "-stageBindingProbe") >= 0)
            {
                foreach (var step in BindingProbe.Run(root, avatar, motion)) yield return step;
                using var marker = Output(root, "completed");
                marker.WriteLine(avatar.Model.sha256);
                yield break;
            }
            if (avatar.Model.motion.version == 2)
            {
                foreach (var step in SwingReplay.Run(root, avatar, motion)) yield return step;
                using var marker = Output(root, "completed");
                marker.WriteLine(avatar.Model.sha256);
                yield break;
            }
            using var front = new ReplayCamera(false);
            using var rear = new ReplayCamera(true);
            var backs = new HashSet<string>(File.ReadLines(Path.Combine(run, "rear.csv")).Skip(1));
            var tilt = new List<Observation>();
            using (var samples = Output(run, "samples.csv"))
            using (var profile = Output(run, "profile.csv"))
            {
                int last = 0;
                foreach (var row in Read(run, mirror, probe))
                {
                    if (last != row.Segment)
                    {
                        motion.Reset();
                        last = row.Segment;
                    }
                    if (last == 2) tilt.Add(row);
                    motion.Tick(row.Frame, row.Dt);
                    if (last == 1 && row.Index == 0)
                    {
                        samples.WriteLine("segment,time,tracked,dt," + row.Channels + "," +
                            motion.Body.CsvHeader + "," + motion.Face.CsvHeader + "," +
                            motion.Hair.CsvHeader + "," + motion.Tie.CsvHeader);
                        profile.WriteLine("segment,index,time," + motion.Tie.ProjectionHeader);
                    }
                    samples.WriteLine(row.Prefix + "," + motion.Body.CsvRow + "," + motion.Face.CsvRow +
                                      "," + motion.Hair.CsvRow + "," + motion.Tie.CsvRow);
                    if (!row.Capture) continue;
                    yield return null;
                    string id = $"{last}-{row.Index:D4}";
                    front.Capture(run, id);
                    if (backs.Remove($"{last},{row.Index}")) rear.Capture(run, "pendulum-" + id);
                    profile.WriteLine($"{last},{row.Index},{row.Stamp}," + motion.Tie.ProjectionRow);
                }
                if (last == 0 || (!probe && last != 7) || backs.Count != 0) throw new InvalidDataException("Incomplete replay");
            }

            if (probe)
            {
                using var finished = Output(root, "completed");
                finished.WriteLine(avatar.Model.sha256);
                yield break;
            }

            // Restart from the start of the recorded tilt each time. Only hair moves after the stop.
            using (var log = Output(held, "held.csv"))
            {
                log.WriteLine("stop,index,offset,stamp,variant," + motion.Body.CsvHeader + "," +
                              motion.Face.CsvHeader + "," + motion.Tie.CsvHeader + "," + motion.Hair.CsvHeader);
                foreach (int stop in new[] { 156, 288 })
                {
                    motion.Reset();
                    void Record(int index, double offset) =>
                        log.WriteLine($"{stop},{index},{offset:F6},{tilt[index].Time:R},pendulum," +
                            motion.Body.CsvRow + "," + motion.Face.CsvRow + "," + motion.Tie.CsvRow + "," + motion.Hair.CsvRow);
                    void Shot(int frame)
                    {
                        string id = $"pendulum-{stop}-{frame:D3}";
                        front.Capture(held, id);
                        rear.Capture(held, id);
                    }
                    int next = 0;
                    for (int i = 0; i <= stop; i++)
                    {
                        motion.Tick(tilt[i].Frame, tilt[i].Dt);
                        if (i == stop) break;
                        float stamp = tilt[stop].Time + (next - 26) / 20f;
                        if (next >= 26 || tilt[i + 1].Time <= stamp) continue;
                        Record(i, (next - 26) / 20.0);
                        yield return null;
                        Shot(next++);
                    }
                    if (next != 26) throw new InvalidDataException("Missing approach frames");
                    for (int step = 0; step <= 720; step++)
                    {
                        if (step > 0) motion.Hair.Apply(1f / 60);
                        if (step <= 180 || step == 720) Record(stop, step / 60.0);
                        if (step > 180 || step % 3 != 0) continue;
                        yield return null;
                        Shot(next++);
                    }
                }
            }
            CheckRecovery(motion, tilt[204].Frame.Sample);
            using var done = Output(root, "completed");
            done.WriteLine(avatar.Model.sha256);
        }

        sealed class Observation
        {
            internal int Segment, Index;
            internal float Time, Dt;
            internal bool Capture;
            internal string Stamp, Prefix, Channels;
            internal StageInputFrame Frame;
        }

        // The prepared tables have numeric cells and unquoted channel names only.
        static IEnumerable<Observation> Read(string run, bool mirror, bool probe)
        {
            Vector3 Vector(string[] r, int i) => new Vector3(float.Parse(r[i]), float.Parse(r[i + 1]), float.Parse(r[i + 2]));
            var neutral = File.ReadAllLines(Path.Combine(run, "neutral.csv"));
            var n = neutral.Skip(1).Single().Split(',');
            var calibration = new StageInputCalibration(1, true, Vector(n, 3), Vector(n, 6), Vector(n, 9), Vector(n, 12));
            // Older recordings have no blink calibration. A calibrated replay appends all four columns.
            var header = neutral[0].Split(',');
            var columns = new[] { "blinkLeftMin", "blinkLeftMax", "blinkRightMin", "blinkRightMax" };
            var eyes = StageBlinkCalibration.Default;
            if (header.Intersect(columns).Any())
            {
                int start = header.Length - columns.Length;
                if (n.Length != header.Length || !header.Skip(start).SequenceEqual(columns))
                    throw new InvalidDataException("Incomplete blink calibration in neutral.csv");
                eyes = new StageBlinkCalibration(double.Parse(n[start]), double.Parse(n[start + 1]),
                    double.Parse(n[start + 2]), double.Parse(n[start + 3]));
            }
            using var input = File.OpenText(Path.Combine(run, "input.csv"));
            string[] names = input.ReadLine().Split(',');
            // Synthetic runs may reverse on a specified tick. Keep the extra column
            // separate from raw observations and facial weights.
            bool switches = probe && names[names.Length - 1] == "reverseDirection";
            if (switches) Array.Resize(ref names, names.Length - 1);
            string channels = string.Join(",", names, 4, names.Length - 4);
            int previousSegment = 0, index = 0;
            float previous = 0, missing = 0;
            string line;
            while ((line = input.ReadLine()) != null)
            {
                var fields = line.Split(',');
                bool reverse = switches && fields[names.Length] == "1";
                if (switches) Array.Resize(ref fields, names.Length);
                int segment = int.Parse(fields[1]);
                if (segment != previousSegment)
                {
                    if (segment != previousSegment + 1) throw new InvalidDataException("Unexpected recording order");
                    previousSegment = segment;
                    previous = missing = 0;
                    index = 0;
                }
                float stamp = float.Parse(fields[2]);
                float dt = stamp - previous;
                previous = stamp;
                bool tracked = fields[3] == "1";
                missing = tracked ? 0 : missing + dt;
                var weights = new Dictionary<string, float>();
                for (int j = 16; j < names.Length; j++) weights.Add(names[j], float.Parse(fields[j]));
                var sample = new StageInputSample(index + 1, double.Parse(fields[2]) * 1000, tracked,
                    Vector(fields, 4), Vector(fields, 7), Vector(fields, 10), Vector(fields, 13), weights, calibration,
                    mirror ^ reverse, eyes);
                var state = tracked ? StageInputState.Tracking : StageInputState.Untracked;
                yield return new Observation {
                    Segment = segment, Index = index++, Time = stamp, Stamp = fields[2], Dt = dt,
                    Capture = fields[0] == "1", Channels = channels,
                    Prefix = $"{segment},{fields[2]},{fields[3]},{dt:R}," + string.Join(",", fields, 4, fields.Length - 4),
                    Frame = new StageInputFrame(state, true, missing, sample)
                };
            }
        }

        static void CheckRecovery(StageMotion motion, StageInputSample pose)
        {
            // Synthetic outage, not one of the recorded intervals. Repeated stale frames hold the same DTO.
            motion.Reset();
            const float dt = 1f / 60;
            int tick = 0;
            StageInputSample current = null;
            void Track(StageInputCalibration calibration)
            {
                tick++;
                current = new StageInputSample(tick, tick * 1000.0 / 60, true, pose.HeadDeg, pose.PositionM,
                    pose.LeftEyeDeg, pose.RightEyeDeg, pose.Weights, calibration, pose.MotionMirror, pose.BlinkCalibration);
                motion.Tick(new StageInputFrame(StageInputState.Tracking, true, 0, current), dt);
            }
            for (int i = 0; i < 60; i++) Track(pose.Calibration);
            int roll = Array.IndexOf(motion.Body.CsvHeader.Split(','), "body_head_roll");
            float Tilt() => Math.Abs(float.Parse(motion.Body.CsvRow.Split(',')[roll]));
            float initial = Tilt();
            float stale = 0;
            for (int i = 1; i <= 120; i++)
            {
                tick++;
                var state = i <= 60 ? StageInputState.Stale : StageInputState.Disconnected;
                motion.Tick(new StageInputFrame(state, false, i / 60.0, current), dt);
                if (i == 60) stale = Tilt();
            }
            float lost = Tilt();
            for (int i = 0; i < 60; i++) Track(pose.Calibration);
            float recovered = Tilt();
            Track(new StageInputCalibration(2, true, pose.HeadDeg, pose.PositionM, pose.LeftEyeDeg, pose.RightEyeDeg));
            float reset = Tilt();
            Debug.Log($"[MotionReplay] simulated |roll| {initial} -> stale {stale} -> disconnected {lost} -> recovered {recovered} -> calibrated {reset}");
            if (!(initial > stale && stale > lost && recovered > lost && reset == 0))
                throw new InvalidDataException("Unexpected response to simulated outage or calibration");
        }
    }
}
#endif
