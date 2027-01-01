using System;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Format;
using RiggingLab.Stage3D.Input;
using RiggingLab.Stage3D.Motion;
using UnityEngine;

namespace RiggingLab.Stage3D.Format
{
    sealed class StageCalibrationBindings { }
}

namespace RiggingLab.Stage3D.Motion
{
    // This fixture measures the face at the same switch boundaries as the full-body solver.
    sealed class AutonomousBody
    {
        internal bool Changed;
        internal const double IdleSettleMs = 1200;
        internal static AutonomousBody Current;
        public AutonomousBody(StageBindings bindings, StageCalibrationBindings calibration, Transform root) => Current = this;
        public float Contact => 0;
        public float FootSlipMm => 0;
        public float WristErrorMm => 0;
        public double TimeMs;
        public StageClip Active, Gesture;
        public float Pitch, Yaw;
        public void Apply(StageClip clip, double timeMs, bool changed, float dt, float pitch, float yaw,
            StageClip gesture, double gestureMs, float gazePitch, float gazeYaw)
        {
            Active = clip;
            TimeMs = timeMs;
            Gesture = gesture;
            Changed = changed;
            Pitch = gazePitch;
            Yaw = gazeYaw;
        }
    }
}

static class AutonomousFaceTests
{
    static void Check(bool ok, [System.Runtime.CompilerServices.CallerLineNumber] int line = 0)
    { if (!ok) throw new Exception("Gaze assertion failed at line " + line); }

    static void Gaze()
    {
        foreach (int fps in new[] { 30, 60, 120 })
        {
            var gaze = new AutonomousGaze();
            var point = JObject.FromObject(new { x = 1, y = 0, strength = 1, epoch = 5 });
            float dt = 1f / fps;
            for (int i = 0; i <= fps; i++)
            {
                double ms = i * 1000d / fps;
                gaze.Advance(point, ms, dt, 0, 0);
                if (ms < 160) Check(gaze.X == 0 && gaze.Yaw == 0);
                if (ms >= 200 && ms < 300)
                    Check(gaze.X < -.45f && gaze.Y > .4f && Math.Abs(gaze.Yaw) < .5f);
            }
            Check(gaze.Pitch < -4 && gaze.Yaw < -6);
            float yaw = gaze.Yaw;
            gaze.Advance(point, 1001, 0, .5f, 1);
            Check(Math.Abs(gaze.Yaw - yaw * .11f) < 1e-5f);
            gaze.Advance(point, 1001, 0, 0, 0);
            point["epoch"] = 6;
            gaze.Advance(point, 1002, dt, 0, 0);
            Check(gaze.X == 0 && gaze.Yaw == yaw);
            gaze.Advance(null, 1080, dt, 0, 0);
            gaze.Advance(point, 1180, dt, 0, 0);
            Check(gaze.X == 0);
            gaze.Advance(point, 1400, dt, 1, 0);
            gaze.Advance(null, 1500, dt, 0, 0);
            Check(gaze.X == 0 && gaze.Yaw == 0);
            var left = JObject.FromObject(new { x = 0, y = 1, strength = .5 });
            for (int i = 0; i <= fps; ++i) gaze.Advance(left, 1600 + i * 1000d / fps, dt, 0, 0);
            Check(gaze.X > .3f && gaze.Y < -.3f && gaze.Pitch > 0 && gaze.Yaw > 0);
            for (int i = 0; i < 4 * fps; ++i) gaze.Advance(null, 2700 + i * 1000d / fps, dt, 0, 0);
            Check(Math.Abs(gaze.X) < .001f && Math.Abs(gaze.Yaw) < .001f);
            // Opposite corners with a coalesced clear. Both the pending target and the
            // eye compensation must disappear at once, while the face stays continuous.
            for (int i = 0; i <= 3 * fps; ++i) gaze.Advance(point, 7000 + i * 1000d / fps, dt, 0, 0);
            Check(gaze.Yaw < -7.9f && gaze.Pitch < -5.9f);
            for (int i = 0; i <= fps; ++i)
            {
                float previousYaw = gaze.Yaw, previousPitch = gaze.Pitch;
                double ms = i * 1000d / fps;
                gaze.Advance(left, 10000 + ms, dt, 0, 0);
                Check(Math.Abs(gaze.Yaw - previousYaw) < 40 * dt && Math.Abs(gaze.Pitch - previousPitch) < 40 * dt);
                if (ms < 160) Check(gaze.X == 0 && gaze.Y == 0 && gaze.Yaw >= previousYaw);
                else Check(gaze.X > 0 && gaze.Y < 0);
            }
            Check(gaze.Yaw > 3 && gaze.Pitch > 2);
        }
        Console.WriteLine("PASS gaze delay, directions, priority, contact, epoch, loss and decay at 30/60/120 fps");
    }

    static StageClip Face(double x, double y, params (string role, double value)[] values)
    {
        var tracks = new JArray();
        foreach (var pair in values)
            tracks.Add(JObject.FromObject(new { target = "face." + pair.role,
                keys = new[] { new { timeMs = 0, value = new[] { pair.value } } } }));
        tracks.Add(JObject.FromObject(new { target = "gaze.xy", keys = new[] { new { timeMs = 0, value = new[] { x, y } } } }));
        tracks.Add(JObject.FromObject(new { target = "gaze.weight", keys = new[] { new { timeMs = 0, value = new[] { .5 } } } }));
        var clip = JObject.FromObject(new {
            id = "sample", version = 1, kind = "speech", durationMs = 100,
            entry = new { cueMs = 0, holdMs = 0, hipsMs = 1, trunkMs = 1, neckMs = 1, headMs = 1,
                faceMs = 100, fingersMs = 1, releaseMs = 1 }, tracks
        });
        return new StageClip(clip, "sample", false, target => true);
    }

    internal static StageBindings Bindings(int count)
    {
        var b = new StageBindings();
        b.Bones["Head"] = new Transform();
        b.Renderers["Portrait"] = new SkinnedMeshRenderer();
        b.Renderers["Ink"] = new SkinnedMeshRenderer();
        var roles = new[] { "Blink", "EyeSmile", "Mouth_A", "Mouth_I", "Mouth_U", "Mouth_E", "Mouth_O",
            "Ink_A", "Ink_I", "Ink_U", "Ink_E", "Ink_O", "MouthSmile", "Wink.L", "Wink.R",
            "GazeRight", "GazeLeft", "GazeUp", "GazeDown", "Startled", "WrySmile", "MouthFlat" };
        for (int i = 0; i < count; i++)
        {
            string role = roles[i];
            var renderer = b.Renderers[role.StartsWith("Ink_") ? "Ink" : "Portrait"];
            b.Shapes.Add(role, i);
            b.ShapeRenderers.Add(role, renderer);
            renderer.SetBlendShapeWeight(i, 0);
        }
        return b;
    }

    static void Run(int count)
    {
        var b = Bindings(count);
        void Expect(string role, float expected)
        {
            float actual = b.ShapeRenderers[role].GetBlendShapeWeight(b.Shapes[role]);
            if (!(Math.Abs(expected - actual) < .001f)) throw new Exception($"{role}: {actual}, expected {expected}");
        }
        // Stand-ins record elapsed secondary motion using the legacy hair and tie hooks.
        var profile = new StageMotionProfile { version = 1 };
        var motion = new StageMotion(new Transform(), b, profile);
        motion.ActivateAutonomous();
        using var driver = new AutonomousDriver(b, profile, motion, null, new Transform(), new Random(42));
        var frame = new AutonomousFrame(JObject.FromObject(new {
            frameSeq = 1, mouth = new { a = .1, i = .2, u = .05, e = .15, o = .1, open = .6 }
        }), 10);
        var speech = Face(.8, -.5, ("Startled", 1), ("WrySmile", 1), ("MouthSmile", .25), ("Blink", .5), ("EyeSmile", .2));
        driver.Apply(frame, 10, .016f, speech, 0, 1, null, 0, null, 0);
        for (int i = 0; i < 5; i++)
        {
            Expect("Mouth_" + "AIUEO"[i], frame.Vowels[i] * 100);
            if (count > 7) Expect("Ink_" + "AIUEO"[i], frame.Vowels[i] * 100);
        }
        Expect("Blink", 40);
        Expect("EyeSmile", 20);
        if (count > 7) Expect("MouthSmile", 25);
        if (count == 22)
        {
            Expect("Startled", 24);
            Expect("WrySmile", 24);
            Expect("MouthFlat", 15);
        }
        var next = Face(-.4, .2, ("MouthSmile", .75));
        driver.Apply(null, 40, .03f, next, 0, 2, null, 0, null, 0);
        if (!driver.Body.Changed) throw new Exception("No body switch");
        Expect("Mouth_A", 0);
        if (count == 22) Expect("MouthFlat", 37.5f);
        if (count > 7) { Expect("GazeRight", 16); Expect("GazeDown", 10); }
        driver.Apply(frame, 90, .05f, next, 50, 2, null, 0, null, 0);
        if (driver.Body.Changed) throw new Exception("Repeated body switch");
        Expect("Mouth_A", 10);
        if (count > 7) { Expect("MouthSmile", 50); Expect("GazeRight", 6.75f); Expect("GazeDown", 5.0625f); }
        // Restart the same ID mid-fade. Keep the actual mix and let speech end immediately.
        driver.Apply(null, 100, .01f, next, 0, 3, null, 0, null, 0);
        if (!driver.Body.Changed) throw new Exception("Missed repeated play");
        Expect("Mouth_A", 0);
        if (count > 7) { Expect("MouthSmile", 50); Expect("GazeRight", 6.75f); }
        driver.Apply(null, 200, .1f, next, 100, 3, null, 0, null, 0);
        if (count > 7) { Expect("GazeLeft", 20); Expect("GazeUp", 10); Expect("GazeRight", 0); }
        driver.Apply(null, 210, .01f, null, 0, 0, null, 0, null, 0);
        if (count > 7) Expect("MouthSmile", 75);
        driver.Apply(null, 430, .22f, null, 0, 0, null, 0, null, 0);
        foreach (var role in b.Shapes.Keys) Expect(role, role == "MouthSmile" ? 11 : 0);
        if (motion.Hair.Seconds <= .031 || motion.Tie.Seconds <= .031) throw new Exception("Idle dynamics stopped");
        if (count == 22)
        {
            var point = new AutonomousFrame(JObject.FromObject(new {
                frameSeq = 2, mouth = new { a = .2, i = 0, u = 0, e = 0, o = 0, open = .2 },
                gaze = new { x = 1, y = 0, strength = 1 }
            }), 500);
            var pose = Face(.2, .1, ("MouthSmile", .3));
            driver.Apply(point, 500, .016f, null, 0, 0, pose, 0, null, 0);
            Check(driver.Body.Active == pose && driver.Body.Changed);
            driver.Apply(point, 640, .14f, null, 0, 0, pose, 140, null, 0);
            Expect("GazeRight", 20);
            Expect("MouthSmile", 30);
            var gesture = Face(-.4, .2, ("MouthSmile", .1));
            driver.Apply(point, 700, .06f, null, 0, 0, pose, 200, gesture, 50);
            Check(!driver.Body.Changed && driver.Body.Gesture == gesture && driver.Reflex.Priority == 1);
            Expect("GazeLeft", 20);
            Expect("GazeUp", 30);
            Expect("MouthSmile", 40);
            Expect("Mouth_A", 20);
            driver.Apply(point, 710, .01f, null, 0, 0, pose, 210, null, 0, true);
            Check(driver.Body.Changed && driver.Body.Gesture == null);
            Expect("GazeLeft", 20);
            driver.Apply(point, 900, .19f, null, 0, 0, pose, 400, null, 0);
            Check(driver.Body.Pitch < 0 && driver.Body.Yaw < 0 && driver.Reflex.X < 0);
            Expect("MouthSmile", 30);
        }
    }

    static void Main(string[] args)
    {
        if (args.Length != 0) { AutonomousCatalogTests.Run(args[0], args[1]); return; }
        Gaze();
        foreach (int count in new[] { 7, 19, 22 }) Run(count);
        Console.WriteLine("PASS 7/19/22 shapes, vowel/ink weights, smile, eyelids, expression mix, release and dynamics");
    }
}
