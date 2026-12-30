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

internal static class HandTests
{
    internal static Action RestorePoint(StageAvatar avatar) => RestorePoint(avatar.Actor.transform, avatar.Bindings);

    static Action RestorePoint(Transform root, StageBindings bindings)
    {
        var rest = root.GetComponentsInChildren<Transform>()
            .Select(t => (t, t.localPosition, t.localRotation)).ToArray();
        var shapes = bindings.Shapes.Select(p => (bindings.ShapeRenderers[p.Key], p.Value,
            bindings.ShapeRenderers[p.Key].GetBlendShapeWeight(p.Value))).ToArray();
        return () => {
            foreach (var (t, p, q) in rest) { t.localPosition = p; t.localRotation = q; }
            foreach (var (skin, i, weight) in shapes) skin.SetBlendShapeWeight(i, weight);
        };
    }

    static JObject Point(Vector3 v) => new JObject { ["x"] = v.x, ["y"] = v.y, ["z"] = v.z };

    internal static int Run(string path, StageAvatar avatar)
    {
        var root = avatar.Actor.transform;
        var legacy = StageFormat.Bind(StageFormat.Parse(File.ReadAllText(Path.Combine(path, "legacy", "model.stage3d.json"))), root);
        return Run(path, root, avatar.Bindings, legacy, avatar.Model.motion);
    }

    internal static int Run(string path, Transform root, StageBindings bindings, StageBindings legacy, StageMotionProfile motionProfile)
    {
        int checks = 0;
        void Check(bool ok, string label)
        {
            if (!ok) throw new InvalidDataException("Motion test: " + label);
            checks++;
        }
        var restore = RestorePoint(root, bindings);
        var source = StageJson.ReadObject(File.ReadAllText(Path.Combine(path, "sample.json")));
        var bone = bindings.Bones;
        var left = bone["UpperArm.L"];
        var right = bone["UpperArm.R"];
        var finger = bindings.Fingers["Index1.L"];
        var l0 = left.localRotation; var r0 = right.localRotation; var f0 = finger.localRotation;
        var payload = new JObject { ["observation"] = source, ["motionMirror"] = false };
        foreach (var variant in new[] { bindings, legacy })
        foreach (bool mirror in new[] { false, true })
        {
            restore();
            var motion = new StageMotion(root, variant, motionProfile);
            var inbox = new StageHandInbox();
            payload["motionMirror"] = mirror;
            for (int i = 0; i < 12; i++)
            {
                if (i % 2 == 0)
                {
                    source["seq"] = i + 1;
                    source["captureUs"] = source["left"]["lastDetectedUs"] = 1000000 + i * 16667;
                    Check(inbox.Accept(payload, i * 1000d / 60), "order");
                }
                motion.Tick(default, inbox.Read(i * 1000d / 60), 1f / 60);
            }
            Check((Quaternion.Angle(l0, left.localRotation) > 2) == !mirror, "left raise");
            Check((Quaternion.Angle(r0, right.localRotation) > 2) == mirror, "right raise");
            Check((Quaternion.Angle(f0, finger.localRotation) > .5f) == (!mirror && variant == bindings), "optional fingers");
            string side = mirror ? ".R" : ".L";
            var wrist = bone["Hand" + side];
            var direction = bindings.Fingers["Middle1" + side].position - wrist.position;
            if (variant == bindings) Check(Vector3.Angle(wrist.position - wrist.parent.position, direction) < 68.1f, "wrist cone");
            for (int i = 0; i < 60; i++) motion.Tick(default, inbox.Read(400 + i * 1000d / 60), 1f / 60);
            Check(Quaternion.Angle(l0, left.localRotation) < .1f && Quaternion.Angle(r0, right.localRotation) < .1f &&
                Quaternion.Angle(f0, finger.localRotation) < .1f, "release");
        }
        restore();
        var neutral = new StageInputCalibration(1, true, default, default, default, default);
        var face = new StageInputSample(1, 0, true, new Vector3(10, 20, 5), default, default, default,
            new Dictionary<string, float> { ["jawOpen"] = .8f }, neutral);
        var frame = new StageInputFrame(StageInputState.Tracking, true, 0, face);
        var faceOnly = new StageMotion(root, legacy, motionProfile);
        for (int i = 0; i < 30; i++) faceOnly.Tick(frame, 1f / 60);
        var expected = bone.ToDictionary(p => p.Key, p => p.Value.localRotation);
        restore();
        var combined = new StageMotion(root, bindings, motionProfile);
        for (int i = 0; i < 30; i++) combined.Tick(frame, default, 1f / 60);
        Check(expected.All(p => Quaternion.Angle(p.Value, bone[p.Key].localRotation) < .1f), "face only");
        restore();

        // First face calibration must not capture a raised arm as the rest pose.
        combined = new StageMotion(root, bindings, motionProfile);
        var stream = new StageHandInbox();
        payload["motionMirror"] = false;
        for (int i = 0; i < 10; i++)
        {
            source["seq"] = i + 1;
            source["captureUs"] = source["left"]["lastDetectedUs"] = 1000000 + i * 16667;
            Check(stream.Accept(payload, i * 1000d / 60), "pre-calibration");
            combined.Tick(default, stream.Read(i * 1000d / 60), 1f / 60);
        }
        Check(Quaternion.Angle(l0, left.localRotation) > 2, "raised before calibration");
        combined.Tick(frame, stream.Read(170), 1f / 60);
        Check(Quaternion.Angle(l0, left.localRotation) > 2, "raised during calibration");
        stream.Stop(new JObject { ["generation"] = 1 });
        for (int i = 1; i < 30; i++) combined.Tick(frame, stream.Read(170 + i * 1000d / 60), 1f / 60);
        Check(expected.All(p => Quaternion.Angle(p.Value, bone[p.Key].localRotation) < .1f), "face after hand stop");
        Check(Quaternion.Angle(finger.localRotation, f0) < .1f, "finger release after stop");
        restore();

        // A new mirrored generation must not start from either side's held targets.
        combined = new StageMotion(root, bindings, motionProfile);
        stream = new StageHandInbox();
        Check(stream.Accept(payload, 0), "initial generation");
        combined.Tick(default, stream.Read(0), 1f / 60);
        var next = (JObject)payload.DeepClone();
        next["motionMirror"] = true;
        next["observation"]["generation"] = 2;
        next["observation"]["left"]["held"] = true;
        next["observation"]["left"]["lastDetectedUs"] = 1000000;
        Check(stream.Accept(next, 10), "mirrored generation");
        combined.Tick(default, stream.Read(10), 1f / 60);
        Check(Quaternion.Angle(l0, left.localRotation) < .1f && Quaternion.Angle(r0, right.localRotation) < .1f,
            "discard former generation");
        restore();

        if (bindings.Sleeves.Count != 0)
        {
            // Tilt the starting sleeves deliberately so an unconditional correction is observable.
            Transform Sleeve(string suffix) => bindings.Sleeves["Sleeve" + suffix];
            float Tilt(string suffix) => Vector3.Angle(bindings.Sleeves["SleeveEnd" + suffix].position -
                Sleeve(suffix).position, Vector3.down);
            foreach (var suffix in new[] { ".L", ".R" })
            {
                Sleeve(suffix).rotation = Quaternion.AngleAxis(35, Vector3.forward) * Sleeve(suffix).rotation;
                Check(Tilt(suffix) > 15, "inclined sleeve fixture");
            }
            var leftRest = Sleeve(".L").localRotation;
            var rightRest = Sleeve(".R").localRotation;
            combined = new StageMotion(root, bindings, motionProfile);
            stream = new StageHandInbox();
            for (int i = 0; i < 12; i++)
            {
                source["seq"] = i + 1;
                source["captureUs"] = source["left"]["lastDetectedUs"] = 1000000 + i * 16667;
                Check(stream.Accept(payload, i * 1000d / 60), "sleeve input");
                combined.Tick(default, stream.Read(i * 1000d / 60), 1f / 60);
                Check(Quaternion.Angle(rightRest, Sleeve(".R").localRotation) < .1f, "inactive sleeve changed");
            }
            Check(Tilt(".L") < 45, "raised sleeve direction");
            stream.Stop(new JObject { ["generation"] = 1 });
            for (int i = 0; i < 30; i++) combined.Tick(default, stream.Read(220 + i * 1000d / 60), 1f / 60);
            Check(Quaternion.Angle(leftRest, Sleeve(".L").localRotation) < .1f && Tilt(".L") > 15,
                "restore inclined sleeve after stop");
            restore();
        }

        // Compare a shared synthetic sequence against the pinned liveInput implementation in Node.
        var joints = new JArray(bone.Select(p => new JObject { ["name"] = p.Key, ["position"] = Point(p.Value.position) }));
        var tracking = new ArmTracking(bindings, ".L");
        float scale = Vector3.Distance(left.position, right.position) / 220;
        var rows = new JArray();
        for (int i = 0; i < 36; i++)
        {
            var row = (JObject)source.DeepClone();
            row["seq"] = i + 1;
            long stamp = 1000000 + i * 33333;
            row["captureUs"] = stamp;
            var side = row["left"];
            side["lastDetectedUs"] = stamp;
            side["arm"][2]["x"] = 430 + 20 * Math.Sin(i * .18);
            if (i == 3 || i == 4)
            {
                side["held"] = true;
                side["lastDetectedUs"] = 1066666;
            }
            if (i >= 6 && i <= 16)
            {
                side["hand"] = new JArray(Enumerable.Repeat(JValue.CreateNull(), 21));
                side["lastDetectedUs"] = null;
            }
            if (i >= 19 && i <= 23) side["arm"][2] = null;
            if (i >= 26 && i <= 28)
            {
                foreach (var p in side["hand"]) p["x"] = 860 - (double)p["x"];
            }
            if (i >= 32) side["arm"][2]["y"] = 360;
            var sample = new StageHandObservation(row);
            tracking.Observe(sample, sample.Left, scale, 1);
            var target = tracking.Target;
            rows.Add(new JObject { ["input"] = row, ["raised"] = target.raised, ["hand"] = target.hand != null,
                ["sign"] = target.palmSign, ["wrist"] = Point(target.wrist), ["elbow"] = Point(target.elbow) });
        }
        File.WriteAllText(Path.Combine(path, "targets.json"), new JObject { ["joints"] = joints, ["rows"] = rows }.ToString());
        return checks;
    }
}
