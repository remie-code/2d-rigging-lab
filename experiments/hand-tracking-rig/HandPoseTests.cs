using System;
using System.IO;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Format;
using RiggingLab.Stage3D.Input;
using RiggingLab.Stage3D.Motion;
using UnityEngine;

// Runs in an empty editor project. Only the synthetic rig is written to targets.json.
public static class HandPoseTests
{
    static int checks;
    static JObject source;

    static void Check(bool ok, string label)
    {
        if (!ok) throw new InvalidDataException("Hand motion: " + label);
        checks++;
    }

    static StageBindings Rig(bool fingers = true)
    {
        var b = new StageBindings();
        Transform Add(string name, Transform parent, Vector3 offset, bool finger = false)
        {
            var t = new GameObject(name).transform;
            t.SetParent(parent, false);
            t.localPosition = offset;
            (finger ? b.Fingers : b.Bones).Add(name, t);
            return t;
        }
        var chest = Add("Chest", null, Vector3.zero);
        foreach (var side in new[] { ".L", ".R" })
        {
            var x = side == ".L" ? Vector3.left : Vector3.right;
            var shoulder = Add("Shoulder" + side, chest, x * .06f);
            var upper = Add("UpperArm" + side, shoulder, x * .1f);
            var lower = Add("LowerArm" + side, upper, Vector3.down * .28f);
            var wrist = Add("Hand" + side, lower, Vector3.down * .25f);
            if (!fingers) continue;
            int index = 2;
            foreach (var name in new[] { "Thumb", "Index", "Middle", "Ring", "Little" })
            {
                var first = Add(name + "1" + side, wrist, Vector3.down * .08f + x * (.022f * index--), true);
                var second = Add(name + "2" + side, first, Vector3.down * .04f + (name == "Index" ? x * .005f : Vector3.zero), true);
                Add(name + "3" + side, second, Vector3.down * .025f, true);
            }
        }
        return b;
    }

    // Relative to the wrist. A fully open finger reaches .7 palm lengths.
    static Vector3[] Shape(float width = .7f, int folded = 0, float thumb = .7f, float thumbBase = .22f)
    {
        var h = new Vector3[21];
        h[1] = new Vector3(thumbBase, .35f);
        h[2] = new Vector3(.35f, .55f);
        h[3] = new Vector3(.5f, .7f);
        h[4] = new Vector3(thumb, .9f);
        for (int i = 0; i < 4; i++)
        {
            int k = 5 + i * 4;
            h[k] = new Vector3((1 - i) * width / 3, 1);
            float reach = (folded & (1 << i)) == 0 ? .7f : -.1f;
            for (int j = 1; j <= 3; j++) h[k+j] = h[k] + Vector3.up * (j * reach / 3);
        }
        return h;
    }

    static StageHandObservation Sample(int seq, long stamp, int folded = 0, float dx = 0, float dy = 0,
        bool held = false, bool partial = false, bool noArm = false, bool raised = true,
        int width = 1280, int height = 720, int generation = 1, Vector3[] shape = null)
    {
        var row = (JObject)source.DeepClone();
        row["seq"] = seq;
        row["captureUs"] = row["left"]["lastDetectedUs"] = stamp;
        row["ageUs"] = 0;
        row["generation"] = generation;
        row["width"] = width;
        row["height"] = height;
        row["right"]["lastDetectedUs"] = stamp - 1;
        if (held)
        {
            row["left"]["held"] = true;
            row["left"]["lastDetectedUs"] = stamp - 1;
        }
        foreach (var side in new[] { "left", "right" })
        foreach (var p in row[side]["arm"])
        {
            p["x"] = (float)p["x"] * width / 640;
            p["y"] = (float)p["y"] * height / 480;
        }
        if (noArm) row["left"]["arm"][1] = null;
        if (!raised) row["left"]["arm"][2]["y"] = height * .8f;
        var h = shape ?? Shape(folded: folded);
        for (int i = 0; i < h.Length; i++)
        {
            var p = row["left"]["hand"][i];
            p["x"] = (860 + dx - h[i].x * 70) * width / 1280;
            p["y"] = (255 + dy - h[i].y * 70) * height / 720;
        }
        if (partial) row["left"]["hand"][20] = null;
        return new StageHandObservation(row);
    }

    static void PalmAndFingers()
    {
        HandPose Pose(Vector3[] shape)
        {
            var pose = new HandPose();
            pose.Observe(shape, -1, 1, true, 1, Vector2.zero);
            return pose;
        }
        var front = Pose(Shape());
        var flat = front.Orientation;
        float Turn(HandPose pose) => Quaternion.Angle(flat, pose.Orientation);
        Check(Turn(Pose(Shape(.02f, thumb: 0, thumbBase: 0))) > 88, "edge-on palm");
        Check(Turn(Pose(Shape(-.7f, thumb: -.7f))) > 178, "back of hand");
        var near = Pose(Shape(.36f, thumb: -.4f, thumbBase: 0));
        var far = Pose(Shape(.36f, thumb: .7f));
        Check((near.Orientation * Vector3.up).z * (far.Orientation * Vector3.up).z < -.5f, "near side cue");
        var peace = Pose(Shape(.54f, 12, -.25f, 0));
        Check(Turn(peace) < 12 && Turn(Pose(Shape(.54f, 0, -.25f, 0))) > 70, "partial grip discounts thumb");
        Check(Turn(Pose(Shape(.68f, 0, -.25f))) < 2, "broad palm discounts thumb");
        Check(peace.Curls[4] < 1 && peace.Curls[7] < 1 && peace.Curls[10] > 85 && peace.Curls[13] > 85, "V sign");
        Check(peace.Curls[9] > 70 && peace.Curls[11] > 54, "linked knuckles");
        var occluded = Pose(Shape(.1f, 8));
        Check(occluded.Curls[13] < 10, "occluded little finger");
        var spread = Shape();
        spread[8].x += .6f;
        Check(Mathf.Abs(Pose(spread).Spread(1, 0)) > 15, "open splay");
        Check(Mathf.Abs(peace.Spread(3, 15)) < .1f, "closed splay");
        var thumb = Shape();
        thumb[3] = thumb[2] + Vector3.right;
        thumb[4] = thumb[3] + Vector3.down;
        Check(Mathf.Abs(Pose(thumb).Curls[2] - 38.5f) < .01f, "thumb bend cap");
        for (int i = 1; i <= 10; i++)
        {
            var previous = front.Orientation;
            front.Observe(Shape(-.7f, thumb: -.7f), 1, 1, true, 1 + 33333 * i, Vector2.zero);
            Check(Quaternion.Angle(previous, front.Orientation) <= 18.4f, "bounded continuous turn");
            if (i == 5) Check(Turn(front) > 85 && Turn(front) < 95, "turn passes through profile");
        }
        Check(Turn(front) > 178, "turn reaches back");
    }

    static void History()
    {
        var tracking = new ArmTracking(Rig(), ".L");
        ArmTarget Step(StageHandObservation sample)
        {
            tracking.Observe(sample, sample.Left, .32f / 440, 1);
            return tracking.Target;
        }
        Check(!Step(Sample(1, 1000, held: true)).raised, "held cannot raise");
        Check(!Step(Sample(2, 2000, partial: true)).raised, "partial cannot raise");
        Check(!Step(Sample(3, 3000, raised: false)).raised, "lowered arm");
        var open = Step(Sample(4, 4000));
        Check(open.raised && open.pose.Curls[4] < 1, "fresh raise");
        var blip = Step(Sample(5, 37000, 15));
        Check(blip.pose.Curls[4] < 1, "single false fist");
        var held = Step(Sample(6, 70000, 15, held: true));
        Check(held.pose == open.pose && held.pose.Curls[4] < 1, "held does not advance median");
        Check(Step(Sample(7, 103000, 15, partial: true)).pose.Curls[4] < 1, "partial does not advance median");
        Check(Step(Sample(8, 136000, 15, noArm: true)).pose.Curls[4] < 1, "missing arm does not advance median");
        Check(Step(Sample(9, 223000, 15, held: true)).pose != null, "arm valid at 120 ms");
        Check(Step(Sample(10, 257000, 15, held: true)).pose != null, "hand valid at 220 ms");
        var expired = Step(Sample(11, 257001, 15, held: true));
        Check(expired.raised && expired.pose == null, "hand expires before arm");
        var recovered = Step(Sample(12, 280000, 15, dx: 200));
        Check(recovered.pose != open.pose && recovered.pose.Curls[4] > 85, "fresh median and velocity on recovery");
        Step(Sample(13, 380000, held: true));
        Step(Sample(14, 480000, held: true));
        Step(Sample(15, 580000, held: true));
        Check(Step(Sample(16, 600000, held: true)).raised, "raised through 320 ms");
        Check(!Step(Sample(17, 600001, held: true)).raised, "raised expired");
        Step(Sample(18, 610000));
        Check(!Step(Sample(19, 730001, noArm: true)).raised, "arm expired");

        // A new detection can cross the expiry threshold without an intermediate expired frame.
        Step(Sample(20, 740000));
        Step(Sample(21, 840000, held: true));
        Step(Sample(22, 940000, held: true));
        Check(Step(Sample(23, 970000, 15)).pose.Curls[4] > 85, "direct recovery after 230 ms");
    }

    sealed class Trial
    {
        readonly StageHandInbox inbox = new StageHandInbox();
        readonly StageBindings rig;
        readonly HandMotion motion;
        readonly bool mirror;

        internal Trial(bool mirror = false, bool fingers = true)
        {
            this.mirror = mirror;
            rig = Rig(fingers);
            motion = new HandMotion(rig);
        }

        internal StageHandFrame Input(StageHandObservation sample, double? receivedMs = null)
        {
            var time = receivedMs ?? sample.CaptureUs / 1000d;
            if (!inbox.Accept(sample, mirror, time)) throw new InvalidDataException("Unexpected sample rejection");
            return inbox.Read(time);
        }

        internal void Draw(StageHandFrame frame, float dt = 1f / 30)
        {
            motion.RestoreBase();
            motion.Observe(frame);
            motion.Apply(frame, dt);
        }

        internal void Stop() => inbox.Stop(1);
        internal void Observe(StageHandFrame frame) => motion.Observe(frame);
        internal void Repeat(double now) => Draw(inbox.Read(now));
        internal Quaternion Wrist(string side = ".L") => rig.Bones["Hand" + side].rotation;
        internal float Arm(string side = ".L") => Quaternion.Angle(Quaternion.identity, rig.Bones["UpperArm" + side].localRotation);
        internal float Bend(string side = ".L", string finger = "Index") =>
            Quaternion.Angle(Quaternion.identity, rig.Fingers[finger + "2" + side].localRotation);
    }

    static void Timing()
    {
        // At 30 Hz, 20 reference pixels is just over the speed threshold.
        float Grip(int width, int height, int elapsed, float dx, float dy = 0, bool hold = false)
        {
            var trial = new Trial();
            trial.Draw(trial.Input(Sample(1, 1000, width: width, height: height)));
            if (hold) trial.Draw(trial.Input(Sample(2, 50000, held: true, width: width, height: height)));
            for (int i = 0; i < 6; i++)
                trial.Draw(trial.Input(Sample(3+i, 1000 + elapsed + i * 15000, 15, dx, dy, width: width, height: height)));
            return trial.Bend();
        }
        foreach (var size in new[] { (640, 360), (1280, 720), (1920, 1080), (640, 480) })
        {
            Check(Grip(size.Item1, size.Item2, 33333, 20) < 8, "fast horizontal wave");
            Check(Grip(size.Item1, size.Item2, 33333, 0, 20) < 8, "fast vertical wave");
            Check(Grip(size.Item1, size.Item2, 33333, 17) > 65, "slow intentional fist");
        }
        Check(Grip(1280, 720, 0, 100) > 65, "zero elapsed time cannot imply wave");
        Check(Grip(1280, 720, 66000, 20) > 65, "slower observation interval");
        Check(Grip(1280, 720, 80000, 20, hold: true) > 65, "velocity spans short hold");
        Check(Grip(1280, 720, 80000, 50, hold: true) < 8, "fast motion across short hold");

        var trial = new Trial();
        trial.Draw(trial.Input(Sample(1, 1000)));
        var one = trial.Input(Sample(2, 34000, 15));
        trial.Observe(one);
        for (int i = 0; i < 4; i++) trial.Draw(one, 1f / 60);
        trial.Repeat(110);
        Check(trial.Bend() < 1, "redraw and duplicate sequence do not advance median");
        trial.Draw(trial.Input(Sample(3, 130000, 15)));
        float first = trial.Bend();
        trial.Repeat(160);
        Check(first > 10 && trial.Bend() > first, "draw follows a stable target");
        var batched = new Trial();
        batched.Observe(batched.Input(Sample(1, 1000)));
        batched.Observe(batched.Input(Sample(2, 34000, 15)));
        batched.Draw(batched.Input(Sample(3, 67000, 15)));
        Check(batched.Bend() > 20, "ordered observations between renders");
    }

    static void WristBlendCrossing()
    {
        foreach (int hz in new[] { 30, 60 })
        foreach (int sign in new[] { -1, 1 })
        {
            var rig = Rig();
            var driver = new ArmDriver(rig, ".L");
            var forearm = rig.Bones["LowerArm.L"];
            var wrist = rig.Bones["Hand.L"];
            var shape = Shape();
            for (int i = 0; i < shape.Length; i++) shape[i] = -shape[i];
            var pose = new HandPose();
            pose.Observe(shape, -1, 1, true, 1, Vector2.zero);
            var target = new ArmTarget {
                raised = true, pose = pose,
                shoulder = rig.Bones["UpperArm.L"].position,
                elbow = forearm.position, wrist = wrist.position
            };
            // A fixed palm faces down. A small turn of the forearm takes its
            // rest orientation through the antipode during fade-in and release.
            float dt = 1f / hz;
            void Draw(float angle)
            {
                forearm.localRotation = Quaternion.AngleAxis(sign * angle, Vector3.down);
                driver.Apply(target, dt);
            }
            Draw(179);
            var before = wrist.rotation;
            Draw(181);
            float step = Quaternion.Angle(before, wrist.rotation);
            Check(step <= 180 * dt / .10f + 3, $"wrist fade-in across 180 at {hz} Hz: {step}");
            before = wrist.rotation;
            target.pose = null;
            Draw(181);
            Check(Quaternion.Angle(before, wrist.rotation) <= 180 * dt / .18f + 3, "reverse partial wrist fade-in");
            before = wrist.rotation;
            target.pose = pose;
            Draw(179);
            Check(Quaternion.Angle(before, wrist.rotation) <= 180 * dt / .10f + 3, "resume partial wrist fade-in");
            for (int i = 0; i < 7; i++) Draw(181);
            Check(Quaternion.Angle(wrist.rotation, Quaternion.identity) < .1f, "full wrist target");
            target.pose = null;
            Draw(181);
            before = wrist.rotation;
            Draw(179);
            step = Quaternion.Angle(before, wrist.rotation);
            Check(step <= 180 * dt / .18f + 3, $"wrist release across 180 at {hz} Hz: {step}");
            for (int i = 0; i < 12; i++) Draw(179);
            Check(Quaternion.Angle(wrist.localRotation, Quaternion.identity) < .1f, "released wrist rest");
            target.pose = pose;
            foreach (float angle in new[] { 359.99f, 360f, 360.01f, 0f })
            {
                // Start with a neutral forearm after release, without IK lag.
                driver.Reset();
                Draw(angle);
                Draw(angle);
                Check(Quaternion.Angle(wrist.localRotation, Quaternion.identity) < .1f, "near identity wrist blend");
            }
        }
    }

    static void ReacquireHand()
    {
        foreach (int hz in new[] { 60, 30 })
        foreach (bool held in new[] { true, false })
        foreach (bool changed in new[] { false, true })
        {
            var trial = new Trial();
            float dt = 1f / hz;
            // A steady fist followed by six held or incomplete observations
            // (200 ms). The arm stays visible throughout the interruption.
            for (int i = 1; i <= 12; i++)
            {
                var frame = trial.Input(Sample(i, i * 33333, 15, held: i > 6 && held, partial: i > 6 && !held));
                for (int j = 0; j < hz / 30; j++) trial.Draw(frame, dt);
            }
            float bend = trial.Bend();
            var wrist = trial.Wrist();
            Check(bend > 85, "grip before hand reacquisition");
            // First detection after 233 ms must start a new estimate but
            // continue rendering from the last applied pose.
            var next = changed ? Shape(.15f) : Shape(folded: 15);
            trial.Draw(trial.Input(Sample(13, 13 * 33333, shape: next)), dt);
            float curlStep = bend - trial.Bend();
            float wristStep = Quaternion.Angle(wrist, trial.Wrist());
            if (changed)
            {
                Check(curlStep > 1 && curlStep <= 650 * dt + .1f, "limited finger recovery");
                Check(wristStep > 1 && wristStep <= 630 * dt + .1f, "limited wrist recovery");
            }
            else
            {
                Check(Mathf.Abs(curlStep) < .1f, $"same grip at {hz} Hz: {bend} -> {trial.Bend()}");
                Check(wristStep < .1f, "same wrist on hand reacquisition");
            }
        }
    }

    static void Recovery()
    {
        foreach (var mode in new[] { "stale", "gap", "stopped", "generation", "width", "height" })
        {
            var trial = new Trial();
            for (int i = 1; i <= 5; i++) trial.Draw(trial.Input(Sample(i, i * 33000)));
            if (mode == "stale") trial.Repeat(286);
            if (mode == "stopped")
            {
                trial.Stop();
                trial.Repeat(166);
            }
            var next = Sample(6, mode == "gap" ? 290000 : 198000, 15, dx: 100,
                generation: mode == "generation" || mode == "stopped" ? 2 : 1,
                width: mode == "width" ? 640 : 1280, height: mode == "height" ? 360 : 720);
            trial.Draw(trial.Input(next, 290));
            var clean = new Trial();
            clean.Draw(clean.Input(next));
            Check(trial.Bend() > 20 && Mathf.Abs(trial.Bend() - clean.Bend()) < .1f &&
                Quaternion.Angle(trial.Wrist(), clean.Wrist()) < .1f, "clean recovery after " + mode);
        }
        var stopped = new Trial();
        for (int i = 1; i <= 5; i++) stopped.Draw(stopped.Input(Sample(i, i * 33000, 15)));
        stopped.Stop();
        stopped.Repeat(166);
        Check(stopped.Bend() > 30 && stopped.Bend() < 80, "release after stop starts gradually");
        for (int i = 0; i < 10; i++) stopped.Repeat(200 + i * 33);
        Check(stopped.Arm() < .1f && stopped.Bend() < .1f, "stop releases arm and fingers");
        stopped.Draw(stopped.Input(Sample(1, 1000, held: true, generation: 2), 540));
        Check(stopped.Arm() < .1f, "held reconnect cannot reactivate");
    }

    static void Render()
    {
        var wave = new Trial();
        float maxCurl = 0;
        for (int i = 0; i < 48; i++)
        {
            // Two false fist observations at each reversal would pass a three-sample median.
            float x = 90 * Mathf.Sin(i * Mathf.PI / 6);
            var sample = Sample(i + 1, (i + 1) * 33333, i % 6 == 3 || i % 6 == 4 ? 15 : 0, x);
            var frame = wave.Input(sample);
            for (int j = 0; j < 2; j++)
            {
                wave.Draw(frame, 1f / 60);
                foreach (var finger in new[] { "Index", "Middle", "Ring", "Little" })
                    maxCurl = Mathf.Max(maxCurl, wave.Bend(finger: finger));
            }
        }
        Check(maxCurl < 8, "no false grip on wave reversal");
        for (int i = 49; i < 65; i++) wave.Draw(wave.Input(Sample(i, i * 33333, 15)));
        Check(wave.Bend() > 80, "intentional fist after wave");

        var left = new Trial();
        var right = new Trial(mirror: true);
        var legacy = new Trial(fingers: false);
        var shape = Shape(.36f, 15, -.4f, 0);
        for (int i = 1; i <= 8; i++)
        {
            var sample = Sample(i, 33000 * i, shape: shape);
            left.Draw(left.Input(sample));
            right.Draw(right.Input(sample));
            legacy.Draw(legacy.Input(sample));
        }
        Check(left.Bend() > 80 && left.Bend(".R") < 1 && right.Bend() < 1 && right.Bend(".R") > 80, "mirror swaps hands");
        var a = left.Wrist() * Vector3.right;
        var b = right.Wrist(".R") * Vector3.left;
        Check(Mathf.Abs(a.z) > .4f && Vector3.Distance(new Vector3(-a.x, a.y, a.z), b) < .001f, "single mirrored twist");
        Check(legacy.Arm() > 5 && legacy.Arm(".R") < .1f && Vector3.Angle(legacy.Wrist() * Vector3.down, Vector3.up) < 70,
            "legacy wrist direction without finger bones");

        var slow = new Trial();
        var fast = new Trial();
        var uneven = new Trial();
        float maxBend = 0, maxWrist = 0;
        for (int i = 1; i <= 48; i++)
        {
            float width = Mathf.Lerp(.7f, -.7f, Mathf.PingPong((i - 1) / 24f, 1));
            int grip = i > 8 && i < 28 ? 15 : 0;
            var sample = Sample(i, i * 33333, shape: Shape(width, grip, width, width * .33f));
            slow.Draw(slow.Input(sample));
            var frame = fast.Input(sample);
            fast.Draw(frame, 1f / 60);
            fast.Draw(frame, 1f / 60);
            frame = uneven.Input(sample);
            float dt = i % 2 == 0 ? .008f : .025f;
            uneven.Draw(frame, dt);
            uneven.Draw(frame, 1f / 30 - dt);
            maxBend = Mathf.Max(maxBend, Mathf.Abs(slow.Bend() - fast.Bend()), Mathf.Abs(slow.Bend() - uneven.Bend()));
            maxWrist = Mathf.Max(maxWrist, Quaternion.Angle(slow.Wrist(), fast.Wrist()), Quaternion.Angle(slow.Wrist(), uneven.Wrist()));
        }
        Check(maxBend < 6, "30/60/uneven finger difference " + maxBend);
        Check(maxWrist < 3, "30/60/uneven wrist difference " + maxWrist);
    }

    static int Regression(string path)
    {
        var rig = Rig();
        var root = new GameObject("Actor").transform;
        Transform Joint(string name, Transform parent)
        {
            var joint = new GameObject(name).transform;
            joint.SetParent(parent, false);
            rig.Bones[name] = joint;
            return joint;
        }
        var hips = Joint("Hips", root);
        var chest = rig.Bones["Chest"];
        chest.SetParent(Joint("Spine", hips), false);
        var head = Joint("Head", Joint("Neck", chest));
        foreach (var side in new[] { ".L", ".R" })
        {
            Joint("UpperLeg" + side, hips);
            Joint("Eye" + side, head);
        }
        var skin = head.gameObject.AddComponent<SkinnedMeshRenderer>();
        var mesh = new Mesh { vertices = new[] { Vector3.zero } };
        rig.Renderers.Add("Portrait", skin);
        foreach (var name in new[] { "Blink", "EyeSmile", "Mouth_A", "Mouth_I", "Mouth_U", "Mouth_E", "Mouth_O" })
        {
            mesh.AddBlendShapeFrame(name, 100, new[] { Vector3.up }, null, null);
            rig.Shapes.Add(name, mesh.GetBlendShapeIndex(name));
            rig.ShapeRenderers.Add(name, skin);
        }
        skin.sharedMesh = mesh;
        var legacy = new StageBindings();
        foreach (var pair in rig.Bones) legacy.Bones.Add(pair.Key, pair.Value);
        foreach (var pair in rig.Shapes) legacy.Shapes.Add(pair.Key, pair.Value);
        foreach (var pair in rig.ShapeRenderers) legacy.ShapeRenderers.Add(pair.Key, pair.Value);
        legacy.Renderers.Add("Portrait", skin);
        var settings = JsonUtility.FromJson<StageMotionProfile>(File.ReadAllText(Path.Combine(path, "motion.json")));
        var profile = new StageMotionProfile { version = 2, body = settings.body, face = settings.face, swings = Array.Empty<StageSwing>() };
        profile.Validate();
        return HandTests.Run(path, root, rig, legacy, profile);
    }

    public static void Run()
    {
        var path = Directory.GetParent(Application.dataPath).FullName;
        source = StageJson.ReadObject(File.ReadAllText(Path.Combine(path, "sample.json")));
        int regression = Regression(path);
        PalmAndFingers();
        History();
        Timing();
        WristBlendCrossing();
        ReacquireHand();
        Recovery();
        Render();
        File.WriteAllText(Path.Combine(path, "done"), $"PASS: {checks} synthetic hand checks, {regression} regression checks");
    }
}
