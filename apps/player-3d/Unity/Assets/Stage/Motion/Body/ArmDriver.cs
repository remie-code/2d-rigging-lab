using System;
using System.Linq;
using RiggingLab.Stage3D.Format;
using UnityEngine;

namespace RiggingLab.Stage3D.Motion
{
    internal sealed class ArmDriver
    {
        readonly Transform clavicle, upper, lower, hand;
        readonly Transform[] fingers;
        readonly Quaternion[] rest;
        readonly Quaternion handRest, palmOffset;
        readonly Vector3 curlAxis;
        readonly float sign;
        readonly float[] curls = new float[15];
        readonly float[] spreads = new float[5];
        readonly float[] restSpread = new float[5];
        readonly Vector3 palmNormal;
        readonly Vector3 restForward;
        float blend, handBlend;
        internal float Blend => blend;
        Quaternion upperGoal, lowerGoal, handGoal;
        bool initialized, palmInitialized;

        internal ArmDriver(StageBindings bindings, string side)
        {
            var bones = bindings.Bones;
            sign = side == ".L" ? 1 : -1;
            clavicle = bones["Shoulder" + side];
            upper = bones["UpperArm" + side];
            lower = bones["LowerArm" + side];
            hand = bones["Hand" + side];
            handRest = hand.localRotation;
            fingers = bindings.Fingers.Count == 0 ? Array.Empty<Transform>() :
                new[] { "Thumb", "Index", "Middle", "Ring", "Little" }
                .SelectMany(name => Enumerable.Range(1, 3).Select(i => bindings.Fingers[name + i + side])).ToArray();
            rest = fingers.Select(t => t.localRotation).ToArray();
            // Old manifests supply only the wrist. Use the forearm as its neutral direction.
            restForward = hand.InverseTransformDirection((hand.position - lower.position).normalized);
            if (fingers.Length == 0) return;
            var across = fingers[3].position - fingers[12].position;
            var forward = fingers[6].position - hand.position;
            if (Vector3.Cross(forward, across).sqrMagnitude < 1e-12f)
            {
                fingers = Array.Empty<Transform>();
                return;
            }
            curlAxis = hand.InverseTransformDirection(across.normalized) * sign;
            palmOffset = Quaternion.Inverse(Quaternion.LookRotation(forward, across)) * hand.rotation;
            var normal = Vector3.Cross(forward, across).normalized;
            palmNormal = hand.InverseTransformDirection(normal);
            for (int i = 0; i < 5; i++)
            {
                var delta = fingers[3*i+1].position - fingers[3*i].position;
                restSpread[i] = Vector3.SignedAngle(forward, Vector3.ProjectOnPlane(delta, normal), normal);
            }
        }

        Quaternion Follow(Quaternion from, Quaternion to, float smooth, float dt, float speed)
        {
            var filtered = Quaternion.Slerp(from, to, smooth);
            return Quaternion.RotateTowards(from, filtered, speed * dt);
        }

        // Keep the direction from wrist to middle MCP inside a cone around the
        // actual forearm after blending. Left multiplication preserves palm twist.
        public static Quaternion WristCorrection(Vector3 forearm, Vector3 direction)
        {
            var allowed = Vector3.RotateTowards(forearm.normalized, direction.normalized, 68 * Mathf.Deg2Rad, 0);
            return Quaternion.FromToRotation(direction, allowed);
        }

        internal void Reset()
        {
            blend = handBlend = 0;
            initialized = palmInitialized = false;
        }

        internal void Apply(ArmTarget arm, float dt)
        {
            bool active = arm.raised;
            float smooth = 1 - Mathf.Exp(-dt / .026f);
            blend = Mathf.MoveTowards(blend, active ? 1 : 0, dt / (active ? .12f : .22f));
            hand.localRotation = handRest;
            for (int i = 0; i < fingers.Length; i++) fingers[i].localRotation = rest[i];
            if (active)
            {
                var from = lower.position - upper.position;
                var to = arm.elbow - arm.shoulder;
                var upperRotation = Quaternion.FromToRotation(from, to) * upper.rotation;
                var lowerRotation = Quaternion.FromToRotation(hand.position - lower.position, arm.wrist - arm.elbow) * lower.rotation;
                upperGoal = initialized ? Follow(upperGoal, upperRotation, smooth, dt, 440) : upperRotation;
                lowerGoal = initialized ? Follow(lowerGoal, lowerRotation, smooth, dt, 540) : lowerRotation;
                initialized = true;
            }
            if (blend > 0)
            {
                var baseUpper = upper.rotation;
                var baseLower = lower.rotation;
                float lift = Mathf.Clamp01((upperGoal * upper.InverseTransformDirection((lower.position - upper.position).normalized)).y + 1);
                clavicle.rotation = Quaternion.AngleAxis(-sign * lift * blend * 12, Vector3.forward) * clavicle.rotation;
                upper.rotation = Quaternion.Slerp(baseUpper, upperGoal, blend);
                lower.rotation = Quaternion.Slerp(baseLower, lowerGoal, blend);
            }
            else initialized = false;

            var h = arm.hand;
            bool palm = active && h != null && h.Length == 21 &&
                (arm.palmSign != 0 ? h[9].sqrMagnitude > 1e-6f :
                 Vector3.Cross(h[9], h[5] - h[17]).sqrMagnitude > 1e-10f);
            handBlend = Mathf.MoveTowards(handBlend, palm ? 1 : 0, dt / (palm ? .10f : .18f));
            if (palm)
            {
                var across = arm.palmSign == 0 ? h[5] - h[17] :
                    Vector3.Cross(Vector3.forward * arm.palmSign, h[9]);
                var orientation = fingers.Length == 0
                    ? Quaternion.FromToRotation(hand.TransformDirection(restForward), h[9]) * hand.rotation
                    : Quaternion.LookRotation(h[9], across) * palmOffset;
                handGoal = palmInitialized ? Follow(handGoal, orientation, smooth, dt, 630) : orientation;
                var normal = Vector3.Cross(h[9], across).normalized;
                for (int i = 0; i < fingers.Length / 3; i++)
                {
                    int k = 1 + 4 * i;
                    var p = h[k + 1] - h[k];
                    var q = h[k + 2] - h[k + 1];
                    var r = h[k + 3] - h[k + 2];
                    float bend = Mathf.Clamp01(1 - (h[k + 3] - h[k]).magnitude /
                        Mathf.Max(.0001f, p.magnitude + q.magnitude + r.magnitude));
                    {
                        // Splay the proximal bone in the palm plane. A closed or
                        // foreshortened finger does not supply a stable direction.
                        var projected = Vector3.ProjectOnPlane(p, normal);
                        float angle = Vector3.SignedAngle(h[9], projected, normal);
                        float limit = i == 0 ? 28 : 21;
                        float spread = Mathf.Clamp(Mathf.DeltaAngle(restSpread[i], angle), -limit, limit);
                        spread *= Mathf.Clamp01(1 - 2 * bend) * Mathf.Clamp01(projected.magnitude / .012f);
                        spreads[i] = palmInitialized ? Mathf.MoveTowards(spreads[i], spread, 260 * dt) : spread;
                    }
                    for (int j = 0; j < 3; j++)
                    {
                        float angle = j == 0 ? Vector3.Angle(h[k], p) : j == 1 ? Vector3.Angle(p, q) : Vector3.Angle(q, r);
                        float goal = Mathf.Clamp(Mathf.Max(angle - 6, bend * (j == 1 ? 150 : 90)), 0, j == 1 ? 90 : 70);
                        if (i == 0) goal *= .55f;
                        int n = i * 3 + j;
                        var next = Mathf.Lerp(curls[n], goal, palmInitialized ? smooth : 1);
                        curls[n] = palmInitialized ? Mathf.MoveTowards(curls[n], next, 620 * dt) : next;
                    }
                }
                palmInitialized = true;
            }
            if (handBlend <= 0) { palmInitialized = false; return; }
            hand.rotation = Quaternion.Slerp(hand.rotation, handGoal, handBlend);
            var forearm = hand.position - lower.position;
            var direction = fingers.Length == 0 ? hand.TransformDirection(restForward) : fingers[6].position - hand.position;
            if (Vector3.Angle(forearm, direction) > 68)
                hand.rotation = WristCorrection(forearm, direction) * hand.rotation;
            if (fingers.Length == 0) return;
            var spreadNormal = hand.TransformDirection(palmNormal);
            for (int i = 0; i < 5; i++)
                fingers[3*i].rotation = Quaternion.AngleAxis(spreads[i] * handBlend, spreadNormal) * fingers[3*i].rotation;
            var axis = hand.TransformDirection(curlAxis);
            for (int k = 0; k < fingers.Length; k++)
                fingers[k].rotation = Quaternion.AngleAxis(curls[k] * handBlend, axis) * fingers[k].rotation;
        }
    }
}
