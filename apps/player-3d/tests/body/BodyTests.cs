using System;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Format;
using RiggingLab.Stage3D.Motion;
using UnityEngine;

static class BodyTests
{
    static float[] Values(Quaternion q) => new[] { q.q.X, q.q.Y, q.q.Z, q.q.W };
    static void Check(bool ok, string reason)
    {
        if (!ok) throw new Exception(reason);
    }

    static StageClip Clip(bool touch, string kind = "speech")
    {
        var tracks = new JArray();
        void Track(string target, float[] start, float[] end)
        {
            var track = JObject.FromObject(new { target, keys = new[] {
                new { timeMs = 0, value = start }, new { timeMs = 1000, value = end }
            }});
            if (kind == "temporary")
                ((JArray)track["keys"]).Add(JObject.FromObject(new { timeMs = 2000, value = start }));
            tracks.Add(track);
        }
        void Rotate(string name, Quaternion q) => Track(name, Values(Quaternion.identity), Values(q));
        if (kind == "temporary")
        {
            Rotate("rotation.Head", Quaternion.Euler(5, 0, 0));
            Rotate("rotation.Chest", Quaternion.Euler(0, -3, 0));
            Rotate("finger.Index3.R", Quaternion.Euler(0, 6, 0));
            Track("position.Hips", new float[3], new[] { .006f, -.003f, 0 });
            Track("contact.chinRight", new[] { 0f }, new[] { .2f });
        }
        else if (touch)
        {
            Track("position.Hips", new float[3], new[] { -.032f, -.009f, .005f });
            Rotate("rotation.Hips", Quaternion.Euler(0, 6, -3));
            Rotate("rotation.Chest", Quaternion.Euler(4, -6, 2));
            Rotate("rotation.Head", Quaternion.Euler(-4, -16, 3));
            Rotate("finger.Index3.R", Quaternion.Euler(0, 0, -19));
            Track("contact.chinRight", new[] { 0f }, new[] { 1f });
        }
        else
        {
            Track("position.Hips", new float[3], new[] { .029f, -.006f, -.015f });
            Rotate("rotation.Head", Quaternion.Euler(-12, 38, 0));
            Rotate("rotation.Chest", Quaternion.Euler(2, 13, 0));
            Rotate("rotation.LowerArm.R", Quaternion.Euler(-16, -2, 0));
        }
        var clip = JObject.FromObject(new {
            id = "sample", version = 1, kind, durationMs = kind == "temporary" ? 2000 : 5000,
            entry = new { cueMs = 0, holdMs = 600, hipsMs = 2700, trunkMs = 800, neckMs = 400,
                headMs = 200, faceMs = 300, fingersMs = 350, releaseMs = 900 }, tracks
        });
        if (kind != "speech")
        {
            clip["description"] = "neutral test";
            clip["weight"] = 1;
            clip["cooldownMs"] = 0;
        }
        return new StageClip(clip, "sample", kind != "speech", target => true);
    }

    static void TrackedFeet()
    {
        var root = new Transform { localRotation = Quaternion.Euler(12, 153, -6) };
        var bindings = new StageBindings();
        var bones = bindings.Bones;
        var hips = bones["Hips"] = new Transform { parent = root, localPosition = new Vector3(0, .9f, 0) };
        Check(PlantedFeet.ForTracking(bindings, root.rotation) == null, "legacy rig enabled IK");
        foreach (var side in new[] { ".L", ".R" })
        {
            var thigh = bones["UpperLeg" + side] = new Transform {
                parent = hips, localPosition = new Vector3(side == ".L" ? -.08f : .08f, 0, 0)
            };
            var shin = bones["LowerLeg" + side] = new Transform {
                parent = thigh, localPosition = new Vector3(0, -.42f, .01f)
            };
            bones["Foot" + side] = new Transform {
                parent = shin, localPosition = new Vector3(0, -.39f, -.01f), localRotation = Quaternion.Euler(0, 8, 0)
            };
        }
        foreach (var role in new[] { "LowerLeg.L", "Foot.L", "LowerLeg.R", "Foot.R" })
        {
            var joint = bones[role];
            bones.Remove(role);
            Check(PlantedFeet.ForTracking(bindings, root.rotation) == null, "IK without " + role);
            bones.Add(role, joint);
        }
        var feet = PlantedFeet.ForTracking(bindings, root.rotation);
        Check(feet != null, "complete leg bindings ignored");
        var anchors = new[] { bones["Foot.L"], bones["Foot.R"] }.Select(f => (f, f.position, f.rotation)).ToArray();
        foreach (int direction in new[] { -1, 1 })
        {
            hips.localPosition = new Vector3(direction * .06f, .92f, .02f);
            hips.localRotation = Quaternion.Euler(0, direction * 8, direction * 4);
            float slip = feet.Plant();
            Check(hips.localPosition.y < .9f && slip < .05f, $"tracked pelvis dip or slip {slip} mm");
            foreach (var anchor in anchors)
                Check(Vector3.Distance(anchor.f.position, anchor.position) < .00005f &&
                    Quaternion.Angle(anchor.f.rotation, anchor.rotation) < .1f, "tracked foot anchor moved");
        }
        Console.WriteLine("PASS optional leg bindings, rotated root, pelvis dip and both tracked foot anchors");
    }

    static void Run(float scale, int fps, StageClip[] examples, StageClip[] gestures)
    {
        var root = new Transform { localRotation = Quaternion.Euler(0, 27, 0) };
        var bindings = new StageBindings();
        var bones = bindings.Bones;
        var calibration = new StageCalibrationBindings();
        var profile = calibration.Calibration;
        profile.heightM = 1.65f * scale;
        var rest = Quaternion.Euler(7, 0, 0);
        profile.rest = new[] { new StageRestRotation { role = "Index3.R", rotation = Values(rest) } };
        Transform Child(Transform parent, float x, float y, float z) =>
            new Transform { parent = parent, localPosition = new Vector3(x, y, z) * scale };
        var hips = bones["Hips"] = Child(root, 0, .88f, 0);
        var spine = bones["Spine"] = Child(hips, 0, .21f, 0);
        var chest = bones["Chest"] = Child(spine, 0, .19f, 0);
        var neck = bones["Neck"] = Child(chest, 0, .14f, 0);
        var head = bones["Head"] = Child(neck, 0, .1f, 0);
        foreach (int sign in new[] { -1, 1 })
        {
            string side = sign == 1 ? ".R" : ".L";
            var shoulder = bones["Shoulder" + side] = Child(chest, sign * .06f, .08f, 0);
            var upper = bones["UpperArm" + side] = Child(shoulder, sign * .13f, 0, 0);
            var lower = bones["LowerArm" + side] = Child(upper, 0, -.27f, 0);
            bones["Hand" + side] = Child(lower, 0, -.24f, .02f);
            foreach (var name in new[] { "Thumb", "Index", "Middle", "Ring", "Little" })
            {
                var parent = bones["Hand" + side];
                for (int joint = 1; joint <= 3; ++joint)
                    parent = bindings.Fingers[name + joint + side] = Child(parent, 0, .02f, 0);
            }
            var thigh = bones["UpperLeg" + side] = Child(hips, sign * .08f, 0, 0);
            var shin = calibration.Legs["LowerLeg" + side] = Child(thigh, 0, -.41f, .015f);
            calibration.Legs["Foot" + side] = Child(shin, 0, -.4f, -.015f);
        }
        var wrist = bones["Hand.R"];
        var finger = bindings.Fingers["Index3.R"];
        profile.contacts.chinRight = new StageChinContact {
            headPointM = new[] { .015f * scale, -.06f * scale, .12f * scale },
            handPointM = new[] { 0, .04f * scale, 0 },
            wristRotation = Values(Quaternion.identity), elbowDirection = new[] { .2f, -1f, .45f }
        };
        var rig = bones.Values.Concat(calibration.Legs.Values).Concat(bindings.Fingers.Values).ToArray();
        var body = new AutonomousBody(bindings, calibration, root);
        var touch = Clip(true);
        var turn = Clip(false);
        var anchor = hips.position;
        float slip = 0, error = 0;
        void Step(StageClip clip, double ms, bool begin = false, StageClip gesture = null, double gestureMs = 0,
            float pitch = 0, float yaw = 0)
        {
            body.Apply(clip, ms, begin, 1f / fps, 0, 0, gesture, gestureMs, pitch, yaw);
            slip = Math.Max(slip, body.FootSlipMm);
            error = Math.Max(error, body.WristErrorMm);
            Check(slip < .05f && error < .05f, $"IK error at {ms} ms, feet {slip} mm, wrist {error} mm");
            if (body.Contact == 1)
            {
                var point = head.position + head.rotation * (new Vector3(.015f, -.06f, .12f) * scale);
                var palm = wrist.position + wrist.rotation * (new Vector3(0, .04f, 0) * scale);
                Check(Vector3.Distance(palm, point) < .00005f, "head-relative contact");
            }
        }
        void ExpectPose((Vector3 position, Quaternion rotation)[] snapshot, string reason)
        {
            for (int i = 0; i < rig.Length; ++i)
            {
                Check(Vector3.Distance(snapshot[i].position, rig[i].position) < .0001f, $"{reason} position {i}");
                Check(Quaternion.Angle(snapshot[i].rotation, rig[i].rotation) < .1f, $"{reason} rotation {i}");
            }
        }
        void Change(StageClip clip, double ms = 0, StageClip nextGesture = null)
        {
            var snapshot = rig.Select(t => (t.position, t.rotation)).ToArray();
            var weight = body.Contact;
            Step(clip, ms, true, nextGesture);
            Check(Math.Abs(weight - body.Contact) < .00001f, "contact changed on cut");
            ExpectPose(snapshot, "cut to " + clip?.Id);
        }
        Step(null, 0);
        Change(touch);
        Step(touch, 500);
        Check(Math.Abs(body.Contact - .5f) < .001f, "partial reach");
        Change(touch);
        for (int i = 1; i <= 3 * fps; ++i) Step(touch, 1000d * i / fps);
        Check(body.Contact == 1, "reach completed");
        Check(Quaternion.Angle(finger.localRotation, Quaternion.Euler(0, 0, -19) * rest) < .1f, "local finger");
        Check(Vector3.Distance(hips.position, anchor + root.rotation * (touch.Hips(3000) * profile.heightM)) < .0001f,
            "calibrated hip shift");
        Change(turn);
        for (int i = 1; i <= fps / 2; ++i) Step(turn, 1000d * i / fps);
        Check(body.Contact == 1 && Vector3.Dot(hips.position - anchor, root.rotation * new Vector3(1, 0, 0)) < 0,
            "hand and stance retained");
        Check(Quaternion.Angle(head.rotation, root.rotation * turn.Rotation("Head", 500)) < .1f, "head moved first");
        Change(turn);
        Step(turn, 500);
        Step(turn, 1050);
        Check(body.Contact > .45f && body.Contact < .55f, "releasing");
        Change(touch, 200);
        Step(touch, 400);
        Change(null);
        for (int i = 1; i <= 2 * fps; ++i) Step(null, 0);
        Check(body.Contact == 0 && Vector3.Distance(hips.position, anchor) < .0001f, "idle release");
        Check(Quaternion.Angle(finger.localRotation, rest) < .1f, "calibrated rest");
        foreach (var example in examples)
        {
            Change(example);
            double bodyMs = Math.Max(Math.Max(example.TrunkMs, example.HipsMs), Math.Max(example.HeadMs, example.NeckMs));
            for (int frame = 1; frame * 1000d / fps < example.DurationMs; ++frame)
            {
                double ms = frame * 1000d / fps;
                Step(example, ms);
                if (ms >= bodyMs && body.Contact == 0)
                    foreach (var joint in bones)
                    {
                        if (joint.Key.StartsWith("UpperLeg", StringComparison.Ordinal)) continue;
                        var target = root.rotation * example.Rotation(joint.Key, ms);
                        if (!(Quaternion.Angle(joint.Value.rotation, target) < .1f))
                            throw new Exception($"{example.Id} {joint.Key} differs from authored rotation at {ms} ms");
                    }
                if (ms < example.FingersMs) continue;
                foreach (var joint in bindings.Fingers)
                {
                    var basis = joint.Value == finger ? rest : Quaternion.identity;
                    var authored = example.Finger(joint.Key, ms) * basis;
                    if (!(Quaternion.Angle(joint.Value.localRotation, authored) < .1f))
                        throw new Exception($"{example.Id} {joint.Key} differs from authored rotation at {ms} ms");
                }
            }
            Change(null);
            for (int frame = 1; frame <= 2 * fps; ++frame) Step(null, 0);
        }
        // Each speech is both the source and destination of a mid-performance
        // cut. Keep the chain running so earlier hand and stance fades overlap.
        var speech = examples.Where(c => c.Kind == "speech").OrderBy(c => c.Id, StringComparer.Ordinal).ToArray();
        Change(speech[0], speech[0].CueMs);
        for (int i = 0; i < speech.Length; ++i)
        {
            var current = speech[i];
            double interval = Math.Min(3600, (current.DurationMs - current.CueMs) / 2);
            for (int frame = 1; frame * 1000d / fps < interval; ++frame)
                Step(current, current.CueMs + frame * 1000d / fps);
            Step(current, current.CueMs + interval);
            var next = speech[(i + 1) % speech.Length];
            Change(next, next.CueMs);
        }
        Console.WriteLine($"PASS {fps} fps, {speech.Length} speech cuts, {bindings.Fingers.Count} finger joints");
        Change(null);
        for (int frame = 1; frame <= 2 * fps; ++frame) Step(null, 0);
        // Reference times are on the 30 fps authoring timeline. Compare
        // the actual joint transforms on either side of the same instant.
        var ponder = examples.SingleOrDefault(c => c.Id == "wonder-ponder-v1");
        var laughter = examples.SingleOrDefault(c => c.Id == "shared-laughter-partner-v1");
        if (ponder != null && laughter != null)
        {
            foreach (int cut in new[] { 80, 166 })
            {
                Change(ponder);
                double cutMs = cut * 1000d / 30;
                for (int frame = 1; frame * 1000d / fps < cutMs; ++frame)
                    Step(ponder, frame * 1000d / fps);
                float before = body.Contact;
                Step(ponder, cutMs);
                Check(Math.Abs(body.Contact - .5f) < .05f, $"expected partial chin contact at {cut}/30 s");
                Check(cut == 80 ? body.Contact > before : body.Contact < before, $"wrong contact slope at {cut}/30 s");
                Change(laughter, laughter.CueMs);
                Console.WriteLine($"PASS {fps} fps, ponder to laughter at {cut}/30 s, contact {body.Contact:F7}");
                Change(null);
                for (int frame = 1; frame <= 2 * fps; ++frame) Step(null, 0);
            }
        }
        var watch = Clip(false, "sustained");
        var chin = Clip(true, "sustained");
        var gesture = Clip(false, "temporary");
        Change(watch);
        Step(watch, 6000);
        Step(watch, 7000, gesture: gesture, gestureMs: 1000);
        Check(Math.Abs(body.Contact - .2f) < .0001f, "additive contact");
        Step(watch, 8000, gesture: gesture, gestureMs: gesture.DurationMs);
        Check(body.Contact == 0, "gesture ended");
        Change(chin);
        Step(chin, 500);
        Check(Math.Abs(body.Contact - .5f) < .001f, "interrupted chin entry");
        Change(laughter ?? turn, laughter?.CueMs ?? 0);
        Step(laughter ?? turn, (laughter?.CueMs ?? 0) + 2800);
        Check(body.Contact == 0, "speech released hand");
        Change(chin, 6000);
        Step(chin, 9000);
        var baseHips = hips.position;
        var baseHead = head.rotation;
        var baseNeck = neck.rotation;
        var baseFinger = finger.localRotation;
        Check(body.Contact == 1, "resumed sustained contact");
        double poseMs = 9000;
        foreach (var example in gestures)
        {
            for (int frame = 0; frame * 1000d / fps < example.DurationMs; ++frame)
            {
                double elapsed = frame * 1000d / fps;
                Step(chin, poseMs + elapsed, gesture: example, gestureMs: elapsed);
            }
            poseMs += example.DurationMs;
            Step(chin, poseMs, gesture: example, gestureMs: example.DurationMs);
            Check(Vector3.Distance(baseHips, hips.position) < .0001f &&
                Quaternion.Angle(baseHead, head.rotation) < .1f && body.Contact == 1, "gesture endpoint " + example.Id);
        }
        void GesturePeak(double time)
        {
            Step(chin, time, gesture: gesture, gestureMs: 1000, pitch: -3, yaw: 7);
            var gaze = Quaternion.Euler(-3, 7, 0);
            var expected = root.rotation * gaze * gesture.Rotation("Head", 1000) * chin.Rotation("Head", time);
            Check(Quaternion.Angle(head.rotation, expected) < .1f, "additive gesture and gaze");
            Check(Quaternion.Angle(neck.rotation,
                root.rotation * Quaternion.Slerp(Quaternion.identity, gaze, .55f)) < .1f, "neck follows gaze");
            Check(Quaternion.Angle(finger.localRotation,
                gesture.Finger("Index3.R", 1000) * baseFinger) < .1f, "additive finger");
            var delta = root.rotation * (gesture.Hips(1000) * profile.heightM);
            Check(Vector3.Distance(hips.position, baseHips + delta) < .0001f, "additive weight shift");
            Check(body.Contact == 1, "gesture retains full contact");
        }
        GesturePeak(poseMs + 1000);
        Step(chin, poseMs + 2000, gesture: gesture, gestureMs: gesture.DurationMs);
        Step(chin, poseMs + 60000);
        Check(Vector3.Distance(baseHips, hips.position) < .0001f &&
            Quaternion.Angle(head.rotation, baseHead) < .1f && Quaternion.Angle(neck.rotation, baseNeck) < .1f &&
            Quaternion.Angle(finger.localRotation, baseFinger) < .1f, "no residual gesture, gaze or idle drift");
        GesturePeak(poseMs + 61000);
        Change(chin, poseMs + 61000); // cancel the gesture while the same sustained pose continues
        for (int frame = 1; frame <= 2 * fps; ++frame)
        {
            Step(chin, poseMs + 61000 + frame * 1000d / fps);
            Check(body.Contact == 1, "continuous contact across interrupted gesture");
        }
        Change(watch);
        Step(watch, 1050);
        Check(body.Contact > .45f && body.Contact < .55f, "neutral transition releases hand");
        Change(null);
        for (int i = 1; i <= 2 * fps; ++i) Step(null, 0);
        Check(body.Contact == 0 && Vector3.Distance(hips.position, anchor) < .0001f, "cancel to idle");
        var cinema = examples.SingleOrDefault(c => c.Id == "cinema-chin");
        var dip = gestures.SingleOrDefault(c => c.Id == "chin-dip");
        var follow = gestures.SingleOrDefault(c => c.Id == "follow-line");
        if (cinema != null && dip != null && follow != null)
        {
            Change(cinema);
            double now = cinema.DurationMs;
            Step(cinema, now);
            float expected = cinema.ChinRight(now);
            Check(expected > 0 && expected < 1, "expected partial contact at end of cinema-chin");
            var restingArm = bones["UpperArm.R"].rotation;
            Step(cinema, now + 800, gesture: dip, gestureMs: 800);
            Check(Math.Abs(body.Contact - expected) < .00001f, "first gesture disturbed contact");
            Change(cinema, now + 800, follow);
            float min = body.Contact, max = body.Contact;
            for (int frame = 1; frame <= 2 * fps; ++frame)
            {
                double elapsed = frame * 1000d / fps;
                Step(cinema, now + 800 + elapsed, gesture: follow, gestureMs: elapsed);
                min = Math.Min(min, body.Contact);
                max = Math.Max(max, body.Contact);
            }
            Console.WriteLine($"{fps} fps, {cinema.Id} {dip.Id} to {follow.Id}, contact {min:F6}..{max:F6}");
            Check(Math.Abs(min - expected) < .00001f && Math.Abs(max - expected) < .00001f,
                "gesture replacement changed the sustained contact weight");
            Check(Quaternion.Angle(bones["UpperArm.R"].rotation, restingArm) > .1f, "gesture did not move upper arm");
            var result = rig.Select(t => (t.position, t.rotation)).ToArray();
            Step(cinema, now + 5000);
            Step(cinema, now + 7000, gesture: follow, gestureMs: 2000);
            ExpectPose(result, "replacement gesture differs from normal playback");
            Change(null);
            for (int i = 1; i <= 2 * fps; ++i) Step(null, 0);
        }
        Console.WriteLine($"PASS {fps} fps, sustained poses, gesture, gaze, speech interruption, release and idle");
        // A rig with no supplementary calibration still supports idle head movement.
        var plain = new AutonomousBody(bindings, null, root);
        plain.Apply(null, 0, true, 0, 0, 0);
        plain.Apply(null, 0, false, 2, 0, 2);
        Check(Quaternion.Angle(head.rotation, root.rotation * Quaternion.Euler(0, 2, 0)) < .1f, "uncalibrated idle");
        Console.WriteLine($"PASS {fps} fps, scale {scale}, {examples.Length} clips, {gestures.Length} gestures, maximum feet {slip:F5} mm, wrist {error:F5} mm");
    }

    static void Main(string[] args)
    {
        TrackedFeet();
        StageClip[] Read(string dir, bool neutral) => Directory.GetFiles(dir, "*.json").Select(path =>
            new StageClip(JObject.Parse(File.ReadAllText(path)), Path.GetFileNameWithoutExtension(path),
                neutral, target => true)).ToArray();
        var speech = Read(args[0], false);
        Check(speech.Length > 0, "no representative clips");
        int expected = args.Length > 1 ? int.Parse(args[1]) : 0;
        Check(expected == 0 || speech.Length == expected, $"expected {expected} speech clips, found {speech.Length}");
        var dir = Path.Combine(args[0], "..", "neutral");
        var neutral = Directory.Exists(dir) ? Read(dir, true) : Array.Empty<StageClip>();
        var clips = speech.Concat(neutral.Where(c => c.Kind == "sustained")).ToArray();
        var gestures = neutral.Where(c => c.Kind == "temporary").ToArray();
        Run(.8f, 30, clips, gestures);
        Run(1.15f, 60, clips, gestures);
    }
}
