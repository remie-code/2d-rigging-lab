using System;
using System.Linq;
using RiggingLab.Stage3D.Format;
using RiggingLab.Stage3D.Input;
using UnityEngine;

namespace RiggingLab.Stage3D.Motion
{
    // Main-thread retargeting. Camera observations and render ticks run at different rates.
    internal sealed class HandMotion
    {
        // Optional sleeve anchors use the authored rest orientation to keep the twist
        // continuous even as a forearm turns through the vertical.
        readonly struct Sleeve
        {
            readonly Transform root, end;
            readonly Quaternion hanging;

            internal Sleeve(StageBindings bindings, string side)
            {
                root = bindings.Sleeves["Sleeve" + side];
                end = bindings.Sleeves["SleeveEnd" + side];
                hanging = Quaternion.FromToRotation(end.position - root.position, Vector3.down) * root.rotation;
            }

            internal void Apply(float armBlend)
            {
                if (armBlend <= 0) return;
                float tilt = Vector3.Angle(end.position - root.position, Vector3.down);
                if (tilt <= 15) return;
                float blend = Mathf.SmoothStep(0, 1, Mathf.InverseLerp(15, 80, tilt));
                root.rotation = Quaternion.Slerp(root.rotation, hanging, blend * armBlend);
            }
        }

        readonly Sleeve[] sleeves;
        readonly ArmTracking left, right;
        readonly ArmDriver leftDriver, rightDriver;
        readonly Transform chest;
        readonly Transform[] joints;
        readonly Quaternion[] baseline;
        readonly float spanM;
        float spanPx, roll, goalRoll;
        long generation, sequence, lastStamp;
        int width, height;
        bool applied, interrupted;

        internal HandMotion(StageBindings bindings)
        {
            chest = bindings.Bones["Chest"];
            left = new ArmTracking(bindings, ".L");
            right = new ArmTracking(bindings, ".R");
            leftDriver = new ArmDriver(bindings, ".L");
            rightDriver = new ArmDriver(bindings, ".R");
            spanM = Vector3.Distance(left.Shoulder, right.Shoulder);
            sleeves = bindings.Sleeves.Count == 0 ? Array.Empty<Sleeve>() :
                new[] { new Sleeve(bindings, ".L"), new Sleeve(bindings, ".R") };
            joints = new[] { chest }.Concat(new[] { ".L", ".R" }.SelectMany(side =>
                new[] { "Shoulder", "UpperArm", "LowerArm", "Hand" }.Select(role => bindings.Bones[role + side])))
                .Concat(bindings.Fingers.Values)
                .Concat(bindings.Sleeves.Where(p => p.Key.StartsWith("Sleeve.", StringComparison.Ordinal)).Select(p => p.Value))
                .ToArray();
            baseline = new Quaternion[joints.Length];
        }

        // Remove only the previous hand contribution before face calibration or body dynamics.
        internal void RestoreBase()
        {
            if (!applied) return;
            for (int i = 0; i < joints.Length; i++) joints[i].localRotation = baseline[i];
            applied = false;
        }

        internal void Observe(StageHandFrame frame)
        {
            var sample = frame.Observation;
            if (frame.State != HandInputState.Fresh)
            {
                // Let the driver fade out, but never seed a recovery from an expired stream.
                interrupted = true;
                return;
            }
            if (!frame.IsNewSample || sample == null) return;
            if (sample.Generation < generation || sample.Generation == generation && sample.Seq <= sequence) return;
            if (interrupted || sample.Generation != generation || width != sample.Width || height != sample.Height ||
                sample.CaptureUs - lastStamp > 120000)
            {
                interrupted = false;
                lastStamp = sample.CaptureUs;
                generation = sample.Generation;
                width = sample.Width;
                height = sample.Height;
                spanPx = roll = 0;
                left.Reset();
                right.Reset();
                leftDriver.Reset();
                rightDriver.Reset();
            }
            sequence = sample.Seq;
            float dt = (sample.CaptureUs - lastStamp) / 1e6f;
            lastStamp = sample.CaptureUs;
            var l = frame.MotionMirror ? sample.Right : sample.Left;
            var r = frame.MotionMirror ? sample.Left : sample.Right;
            float direction = frame.MotionMirror ? -1 : 1;
            goalRoll = 0;
            if (l.Arm[0] is HandPoint a && r.Arm[0] is HandPoint b)
            {
                var delta = new Vector2((float)(a.X - b.X) * direction, (float)(a.Y - b.Y));
                float span = delta.magnitude;
                if (span > 1e-7f)
                {
                    if (spanPx == 0) spanPx = span;
                    else spanPx += Mathf.Clamp(span - spanPx, -.15f * spanPx, .15f * spanPx) *
                        (1 - Mathf.Exp(-dt / .75f));
                    goalRoll = Mathf.Clamp(Mathf.Atan2(delta.y, delta.x) * Mathf.Rad2Deg, -15, 15);
                }
            }
            float scale = spanPx > 0 ? spanM / spanPx : 0;
            left.Observe(sample, l, scale, direction);
            right.Observe(sample, r, scale, direction);
        }

        internal void Apply(StageHandFrame frame, float dt)
        {
            if (generation == 0) return;
            dt = Mathf.Min(dt, .1f);
            bool fresh = !interrupted && frame.State == HandInputState.Fresh && frame.Observation.Generation == generation;
            var l = fresh ? left.Target : default;
            var r = fresh ? right.Target : default;
            for (int i = 0; i < joints.Length; i++) baseline[i] = joints[i].localRotation;
            applied = true;
            roll = Mathf.Lerp(roll, l.raised || r.raised ? goalRoll * .35f : 0, 1 - Mathf.Exp(-dt / .14f));
            chest.rotation = Quaternion.AngleAxis(roll, Vector3.forward) * chest.rotation;
            leftDriver.Apply(l, dt);
            rightDriver.Apply(r, dt);
            if (sleeves.Length != 0)
            {
                sleeves[0].Apply(leftDriver.Blend);
                sleeves[1].Apply(rightDriver.Blend);
            }
        }
    }
}
