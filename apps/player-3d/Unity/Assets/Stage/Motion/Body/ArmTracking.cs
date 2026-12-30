using System;
using RiggingLab.Stage3D.Format;
using RiggingLab.Stage3D.Input;
using UnityEngine;

namespace RiggingLab.Stage3D.Motion
{
    internal struct ArmTarget
    {
        public bool raised;
        public int palmSign;
        public Vector3 shoulder, elbow, wrist;
        public Vector3[] hand;
        public HandPose pose;
    }

    // Observation-rate state. Only complete, freshly detected hands may start a raise.
    internal sealed class ArmTracking
    {
        readonly Vector3 shoulder, restElbow;
        readonly float upper, lower;
        readonly float sideSign;
        readonly bool hasFingers;
        readonly Vector3[] points = new Vector3[21];
        Vector3 lastRaw;
        ArmTarget prior;
        long lastArm, lastHand;
        int sign, pending;

        internal Vector3 Shoulder => shoulder;
        internal ArmTarget Target { get; private set; }

        internal ArmTracking(StageBindings bindings, string side)
        {
            sideSign = side == ".L" ? 1 : -1;
            hasFingers = bindings.Fingers.Count != 0;
            shoulder = bindings.Bones["UpperArm" + side].position;
            restElbow = bindings.Bones["LowerArm" + side].position;
            upper = Vector3.Distance(shoulder, restElbow);
            lower = Vector3.Distance(restElbow, bindings.Bones["Hand" + side].position);
            Reset();
        }

        internal void Reset()
        {
            lastArm = lastHand = -1000000;
            sign = pending = 0;
            prior = Target = default;
        }

        // Intersect the two bone-length spheres. The elbow pole selects a point on the circle.
        ArmTarget Solve(Vector3 target, Vector3 pole)
        {
            var delta = target - shoulder;
            float distance = delta.magnitude;
            var axis = distance > 1e-7f ? delta / distance : (restElbow - shoulder).normalized;
            float reach = Mathf.Clamp(distance, Mathf.Abs(upper - lower), upper + lower);
            float along = reach == 0 ? 0 : (upper * upper - lower * lower + reach * reach) / (2 * reach);
            float radius = Mathf.Sqrt(Mathf.Max(0, upper * upper - along * along));
            var bend = Vector3.ProjectOnPlane(pole - shoulder, axis);
            if (bend.sqrMagnitude < 1e-14f) bend = Vector3.ProjectOnPlane(restElbow - shoulder, axis);
            if (bend.sqrMagnitude < 1e-14f) bend = Vector3.ProjectOnPlane(Vector3.back, axis);
            if (bend.sqrMagnitude < 1e-14f) bend = Vector3.ProjectOnPlane(Vector3.down, axis);
            return new ArmTarget {
                shoulder = shoulder, wrist = shoulder + axis * reach,
                elbow = shoulder + axis * along + bend * (radius / bend.magnitude)
            };
        }

        ArmTarget Stabilize(ArmTarget current, float dt)
        {
            float rawStep = Vector3.Distance(lastRaw, current.wrist);
            lastRaw = current.wrist;
            if (lastArm < 0) return current;
            // Small movements accumulate relative to the held anchor. A quick motion releases it.
            float change = Vector3.Distance(prior.wrist, current.wrist);
            float response = Mathf.Max(Mathf.Clamp01((change - .003f) / .013f),
                Mathf.Clamp01((rawStep - .005f) / .007f));
            float moving = Mathf.Min(response, (rawStep + .0015f) / Mathf.Max(change, .0001f));
            float bend = Vector3.Distance(prior.elbow, current.elbow);
            float elbowMix = Mathf.Max(moving * moving,
                Mathf.Clamp01((bend - .022f) / .06f) * (1 - Mathf.Exp(-dt / .22f)));
            if (moving == 0 && elbowMix == 0) return prior;
            var wrist = Vector3.Lerp(prior.wrist, current.wrist, moving);
            var pole = Vector3.Lerp(prior.elbow, current.elbow,
                Mathf.Min(elbowMix, (rawStep + .004f) / Mathf.Max(bend, .0001f)));
            return Solve(wrist, pole);
        }

        bool ReadHand(HandSide side, float scale, float direction)
        {
            if (side.Held) return false;
            for (int i = 0; i < points.Length; i++)
                if (!side.Hand[i].HasValue) return false;
            var origin = side.Hand[0].Value;
            for (int i = 0; i < points.Length; i++)
            {
                var p = side.Hand[i].Value;
                points[i] = new Vector3((float)(origin.X - p.X) * direction, (float)(origin.Y - p.Y), 0) * scale;
            }
            var f = points[9];
            var across = points[5] - points[17];
            float area = (f.x * across.y - f.y * across.x) / Mathf.Max(.0001f, f.sqrMagnitude);
            int next = Math.Sign(area);
            if (sign == 0) sign = next;
            if (next != sign && Mathf.Abs(area) >= .22f)
            {
                if (pending == next) sign = next;
                pending = next;
            }
            else pending = 0;
            return true;
        }

        internal void Observe(StageHandObservation sample, HandSide side, float scale, float direction)
        {
            long stamp = sample.CaptureUs;
            if (stamp - lastArm > 120000) Reset();
            if (stamp - lastHand > 220000)
            {
                prior.hand = null;
                prior.pose = null;
                sign = pending = 0;
            }
            var a = side.Arm;
            if (!(scale > 0) || !a[0].HasValue || !a[1].HasValue || !a[2].HasValue)
            {
                pending = 0;
                var held = prior;
                if (stamp - lastHand > 320000) held.raised = false;
                Target = held;
                return;
            }

            var s = a[0].Value;
            var e = a[1].Value;
            var w = a[2].Value;
            float gap = (float)(e.Y - w.Y) * scale;
            float up = Mathf.Clamp01((gap + .025f) / .085f);
            // Depth is a pose prior for the front-high camera, never a measured z value.
            var target = shoulder + new Vector3((float)(s.X - w.X) * direction * scale * 1.05f,
                (float)(s.Y - w.Y) * scale * (1.35f - .35f * up) + .078f * up,
                .06f + .12f * Mathf.Clamp01(gap / .12f));
            var pole = shoulder + new Vector3((float)(s.X - e.X) * direction * scale * 1.3f,
                (float)(s.Y - e.Y) * scale, -.025f);
            var arm = Stabilize(Solve(target, pole), (stamp - lastArm) / 1e6f);
            lastArm = stamp;
            bool detected = ReadHand(side, scale, direction);
            if (detected) lastHand = stamp;
            else pending = 0;
            arm.hand = stamp - lastHand <= 220000 ? points : null;
            arm.palmSign = sign;
            arm.raised = prior.raised ? gap > -.012f && stamp - lastHand <= 320000 : gap > .012f && detected;
            arm.pose = arm.raised ? prior.pose : null;
            if (detected && arm.raised)
            {
                bool valid = sign != 0 ? points[9].sqrMagnitude > 1e-6f :
                    Vector3.Cross(points[9], points[5] - points[17]).sqrMagnitude > 1e-10f;
                if (!valid) arm.pose = null;
                else
                {
                    var middle = side.Hand[9].Value;
                    var position = new Vector2((float)(middle.X * 1280 / sample.Width), (float)(middle.Y * 720 / sample.Height));
                    arm.pose ??= new HandPose();
                    arm.pose.Observe(points, sign, sideSign, hasFingers, stamp, position);
                }
            }
            prior = Target = arm;
        }
    }
}
