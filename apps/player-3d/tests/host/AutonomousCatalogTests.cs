using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Format;
using RiggingLab.Stage3D.Input;
using RiggingLab.Stage3D.Motion;
using RiggingLab.Stage3D.Runtime;
using UnityEngine;

namespace UnityEngine
{
    static class Debug { public static void LogWarning(string message) => throw new Exception(message); }
}

namespace RiggingLab.Stage3D.Format
{
    // File approval, model capabilities and real bindings are exercised by Format's own suite.
    // Feed the production clip decoder's output into a single running StageAutonomous session.
    static class StageFormat
    {
        public static IEnumerable<string> FingerRoles =>
            from side in new[] { "L", "R" }
            from digit in new[] { "Thumb", "Index", "Middle", "Ring", "Little" }
            from index in Enumerable.Range(1, 3)
            select digit + index + "." + side;
    }

    sealed class StageMotionLibrary
    {
        internal readonly Dictionary<string, StageClip> Speech = new Dictionary<string, StageClip>();
        internal readonly Dictionary<string, StageClip> Neutral = new Dictionary<string, StageClip>();
        internal string[] Issues => Array.Empty<string>();
        internal JObject Capabilities => new JObject();
        internal StageCalibrationBindings Calibration => null;
        internal static readonly StageMotionLibrary Fixture = new StageMotionLibrary();
        internal static StageMotionLibrary Load(JObject approval, StageModel model, StageBindings bindings, Transform root)
            => Fixture;
    }
}

static class AutonomousCatalogTests
{
    static void Check(bool ok, string message) { if (!ok) throw new Exception(message); }

    internal static void Run(string directory, string catalog)
    {
        var clips = StageMotionLibrary.Fixture.Speech;
        var pairs = new List<(string performance, string target, string id)>();
        foreach (var take in JArray.Parse(File.ReadAllText(catalog)))
        {
            string id = (string)take["clipId"];
            var data = JObject.Parse(File.ReadAllText(Path.Combine(directory, id + ".json")));
            clips.Add(id, new StageClip(data, id, false, target => true));
            foreach (var target in take["targets"])
                pairs.Add(((string)take["performanceId"], (string)target, id));
        }
        Check(pairs.Select(p => (p.performance, p.target)).Distinct().Count() == pairs.Count,
            "Ambiguous performance/attention pair");
        Check(pairs.Select(p => p.id).Distinct().Count() == clips.Count, "Unreferenced clip");
        CheckSectionBoundaries(Path.Combine(directory, "..", "neutral"), pairs);
        int performances = pairs.Select(p => p.performance).Distinct().Count();
        int total = pairs.Count;
        // A new data ID, chosen after compilation, must work with the same runtime and clock.
        string alias = "extra-" + Guid.NewGuid().ToString("N");
        var extra = JObject.Parse(File.ReadAllText(Path.Combine(directory, pairs[0].id + ".json")));
        extra["id"] = alias;
        clips.Add(alias, new StageClip(extra, alias, false, target => true));
        pairs.Add((alias, pairs[0].target, alias));

        var model = new StageModel { motion = new StageMotionProfile { version = 1 } };
        var root = new Transform();
        var bindings = AutonomousFaceTests.Bindings(22);
        var motion = new StageMotion(root, bindings, model.motion);
        var inbox = new StageAutonomousInbox();
        using var player = new StageAutonomous(42);
        player.Activate(new JObject(), true, model, bindings, root, motion);
        var body = AutonomousBody.Current;
        double now = 0;
        int section = 0, frames = 0, sampled = 0;
        string location = "";
        float Read(string role) =>
            bindings.ShapeRenderers[role].GetBlendShapeWeight(bindings.Shapes[role]) / 100;
        void Near(string role, float expected)
        {
            float actual = Read(role);
            if (!(Math.Abs(actual - expected) < 1e-5f))
                throw new Exception($"{location} {role} expected {expected}, got {actual}");
        }
        void Begin((string performance, string target, string id) pair)
        {
            ++section;
            foreach (var op in new[] { "begin", "play", "end" })
            {
                var e = JObject.FromObject(new { owner = 1, generation = 1, sectionIndex = section, op });
                if (op == "play")
                {
                    e["performanceId"] = pair.performance;
                    e["attentionTargetId"] = pair.target;
                    e["clipId"] = pair.id;
                }
                inbox.AcceptEvent(e, now);
            }
        }

        void Draw(StageClip clip, double timeMs, bool start, bool settled)
        {
            location = $"{clip.Id} #{section} at {timeMs:F2}";
            var weights = new float[5];
            int phase = frames++ % 7;
            if (phase < 5) weights[phase] = .2f + phase * .2f;
            if (phase == 5) weights = new[] { .05f, .15f, .1f, .2f, .3f };
            float open = weights.Sum();
            inbox.AcceptFrame(JObject.FromObject(new {
                frameSeq = frames, neutral = (object)null, gaze = (object)null,
                mouth = new { a = weights[0], i = weights[1], u = weights[2], e = weights[3], o = weights[4], open }
            }), now);
            Check(player.Tick(inbox, now, .025f) == null, location + " spurious gesture");
            Check(player.PlaySeq == section && player.FrameSequence == frames && body.Active == clip &&
                body.Changed == start && Math.Abs(body.TimeMs - timeMs) < .00001 &&
                Math.Abs(player.ClipMs - timeMs) < .00001, location + " wrong clip, restart or sample time");
            for (int i = 0; i < 5; ++i)
            {
                Near("Mouth_" + "AIUEO"[i], weights[i]);
                Near("Ink_" + "AIUEO"[i], weights[i]);
            }
            foreach (var role in bindings.Shapes.Keys)
            {
                float value = Read(role);
                if (!(value >= -1e-6f && value <= 1.000001f)) throw new Exception(location + " invalid " + role);
            }
            float blink = Read("Blink"), smile = Read("EyeSmile");
            Check(blink + smile <= 1.000001f && Read("Startled") + Read("WrySmile") <= 1.000001f &&
                Read("GazeLeft") * Read("GazeRight") == 0 && Read("GazeUp") * Read("GazeDown") == 0,
                location + " conflicting face shapes");
            if (!settled) return;
            sampled++;
            float startled = clip.Face("Startled", timeMs), wry = clip.Face("WrySmile", timeMs);
            float sum = Math.Max(1, startled + wry);
            float corners = clip.HasTarget("face.MouthSmile")
                ? clip.Face("MouthSmile", timeMs) : (.11f + .1f * open) * (1 - startled);
            Near("EyeSmile", clip.Face("EyeSmile", timeMs));
            Check(blink + 1e-5f >= clip.Face("Blink", timeMs) * (1 - smile), location + " lost eyelid");
            Near("MouthSmile", corners);
            Near("Startled", startled / sum * (1 - blink) * (1 - smile));
            Near("WrySmile", wry / sum * (1 - blink) * (1 - smile));
            Near("MouthFlat", startled / sum * (1 - open) * (1 - corners));
            float visible = Math.Max(0, 1 - blink - smile);
            Near("Wink.L", clip.Face("Wink.L", timeMs) * visible);
            Near("Wink.R", clip.Face("Wink.R", timeMs) * visible);
            var gaze = clip.Gaze(timeMs);
            float strength = clip.HasTarget("gaze.weight") ? clip.GazeWeight(timeMs) : 1;
            Near("GazeRight", Math.Max(0, gaze.x) * strength * visible);
            Near("GazeLeft", Math.Max(0, -gaze.x) * strength * visible);
            Near("GazeUp", Math.Max(0, gaze.y) * strength * visible);
            Near("GazeDown", Math.Max(0, -gaze.y) * strength * visible);
        }

        foreach (var pair in pairs)
        {
            var clip = clips[pair.id];
            Begin(pair);
            int before = sampled;
            for (int t = 0; t < clip.DurationMs; t += 25, now += 25)
                Draw(clip, t, t == 0, t >= clip.FaceMs);
            Check(sampled > before, location + " never reached the authored expression");
            player.Tick(inbox, now, .025f);
            Check(player.PlaySeq == 0 && body.Active == null, location + " natural end");
            now += AutonomousBody.IdleSettleMs + 1;
            player.Tick(inbox, now, .025f);
            Near("Mouth_A", 0);
            Near("Ink_A", 0);
        }
        int fullFrames = frames, fullSettled = sampled;
        // Carry directly into the next performance, and then restart the same clip.
        Begin(pairs[0]);
        Draw(clips[pairs[0].id], 0, true, false);
        foreach (var pair in pairs)
        {
            var clip = clips[pair.id];
            for (int restart = 0; restart < 2; ++restart)
            {
                float smile = Read("MouthSmile"), eyes = Read("EyeSmile");
                now += 25;
                Begin(pair);
                Draw(clip, clip.CueMs, true, false);
                Near("MouthSmile", smile);
                Near("EyeSmile", eyes);
                double into = (clip.DurationMs - clip.CueMs) / 2;
                now += into;
                Draw(clip, clip.CueMs + into, false, into >= clip.FaceMs);
            }
        }
        Console.WriteLine($"PASS {performances} performances, {clips.Count - 1} clips, {total} pairs plus one new ID, " +
            $"{fullFrames} frames at 40 Hz, {fullSettled} settled samples, {pairs.Count * 2} interruptions");
    }

    // In the live W5 run these three boundaries included one neutral sample.
    // Compare the two possible delivery schedules with a fixed mouth and no input loss.
    static void CheckSectionBoundaries(string folder, List<(string performance, string target, string id)> pairs)
    {
        var library = StageMotionLibrary.Fixture;
        foreach (var pose in new[] { "quiet-rest", "sit-tall" })
        {
            var json = JObject.Parse(File.ReadAllText(Path.Combine(folder, pose + ".json")));
            library.Neutral.Add(pose, new StageClip(json, pose, true, target => true));
        }
        foreach (int cut in new[] { 21, 33, 59 })
        foreach (bool gap in new[] { false, true })
        {
            var model = new StageModel { motion = new StageMotionProfile { version = 1 } };
            var root = new Transform();
            var b = AutonomousFaceTests.Bindings(22);
            var motion = new StageMotion(root, b, model.motion);
            var inbox = new StageAutonomousInbox();
            using var player = new StageAutonomous(42);
            player.Activate(new JObject(), true, model, b, root, motion);
            var body = AutonomousBody.Current;
            string poseId = cut == 59 ? "sit-tall" : "quiet-rest";
            var first = library.Speech[pairs[cut - 1].id];
            var second = library.Speech[pairs[cut].id];
            int frameSeq = 0;
            double now = 0;
            void Event(int section, string op)
            {
                var e = JObject.FromObject(new { owner = 1, generation = 2, sectionIndex = section, op });
                if (op == "play")
                {
                    var pair = pairs[section - 1];
                    e["performanceId"] = pair.performance;
                    e["attentionTargetId"] = pair.target;
                    e["clipId"] = pair.id;
                }
                inbox.AcceptEvent(e, now);
            }
            float[] Sample()
            {
                inbox.AcceptFrame(JObject.FromObject(new {
                    frameSeq = ++frameSeq, gaze = (object)null,
                    neutral = new { owner = 1, generation = 2, selectionSeq = 1, poseId, gestureId = (string)null },
                    mouth = new { a = .4, i = 0, u = 0, e = 0, o = 0, open = .4 }
                }), now);
                Check(player.Tick(inbox, now, 1f / 60) == null && player.FrameSequence == frameSeq,
                    "Unexpected notification or stale input at " + cut);
                return b.Shapes.Select(p => b.ShapeRenderers[p.Key].GetBlendShapeWeight(p.Value)).ToArray();
            }
            Event(cut, "begin");
            Event(cut, "play");
            Event(cut, "end");
            Sample();
            now = 1300;
            var before = Sample();
            Check(body.Active == first && player.PlaySeq == 1 && player.PoseId == null, "Previous clip " + cut);
            now += 1000d / 60;
            Event(cut + 1, "begin");
            if (gap)
            {
                Check(before.SequenceEqual(Sample()), "Unexpected face change on begin " + cut);
                Check(player.PoseId == poseId && body.Active.Id == poseId && body.Changed &&
                    player.PlaySeq == 0 && player.GestureId == null, "Missing one-render idle " + cut);
                now += 1000d / 60;
            }
            Event(cut + 1, "play");
            Check(before.SequenceEqual(Sample()), "Unexpected face change on play " + cut);
            Check(body.Active == second && body.Changed && player.PoseId == null && player.PlaySeq == 2 &&
                player.ClipMs == second.CueMs, "New clip failed to interrupt " + cut);
        }
        Console.WriteLine("PASS boundaries 21/22, 33/34, 59/60 with or without a neutral render, 22 face weights continuous");
    }
}
