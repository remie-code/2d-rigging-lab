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
        Quaternion upperGoal, lowerGoal, handGoal, blendedWrist, previousWristGoal;
        bool initialized, continuingTurn;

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
            initialized = false;
        }

        void BlendWrist(float previousBlend)
        {
            if (handBlend >= 1)
            {
                hand.rotation = handGoal;
                return;
            }

            // The shortest arc from rest changes sides at 180 degrees. Compare
            // its end points in the forearm frame, with rest in the +w hemisphere.
            var relative = Quaternion.Inverse(hand.rotation) * handGoal;
            if (relative.w < 0) relative = new Quaternion(-relative.x, -relative.y, -relative.z, -relative.w);
            if (previousBlend <= 0 || previousBlend >= 1) continuingTurn = false;
            else if (Quaternion.Dot(previousWristGoal, relative) < 0) continuingTurn = true;
            previousWristGoal = relative;

            // Once the arc flips, finish this fade from the last local pose.
            // Using the remaining fraction also allows a reversal mid-fade.
            if (!continuingTurn)
                hand.rotation = Quaternion.Slerp(hand.rotation, handGoal, handBlend);
            else if (handBlend > previousBlend)
                hand.localRotation = Quaternion.Slerp(blendedWrist, handRest * relative,
                    (handBlend - previousBlend) / (1 - previousBlend));
            else
                hand.localRotation = Quaternion.Slerp(blendedWrist, handRest, 1 - handBlend / previousBlend);
            blendedWrist = hand.localRotation;
        }

        void FollowFingers(HandPose pose, float smooth, float dt, bool first)
        {
            for (int i = 0; i < fingers.Length / 3; i++)
            {
                float spread = pose.Spread(i, restSpread[i]);
                if (first) spreads[i] = spread;
                else if (i == 0) spreads[i] = Mathf.MoveTowards(spreads[i], spread, 260 * dt);
                else if (Mathf.Abs(spread - spreads[i]) > 1.6f)
                    spreads[i] = Mathf.MoveTowards(spreads[i],
                        Mathf.Lerp(spreads[i], spread, 1 - Mathf.Exp(-dt / .071f)), 115 * dt);
                for (int j = 0; j < 3; j++)
                {
                    int n = 3 * i + j;
                    float goal = pose.Curls[n];
                    float error = Mathf.Abs(goal - curls[n]);
                    if (first) curls[n] = goal;
                    else if (i == 0)
                        curls[n] = Mathf.MoveTowards(curls[n], Mathf.Lerp(curls[n], goal, smooth), 620 * dt);
                    else if (error > 2.5f)
                    {
                        float tau = Mathf.Lerp(.086f, .031f, Mathf.InverseLerp(4, 36, error));
                        curls[n] = Mathf.MoveTowards(curls[n],
                            Mathf.Lerp(curls[n], goal, 1 - Mathf.Exp(-dt / tau)), 650 * dt);
                    }
                }
            }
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

            var pose = arm.pose;
            bool palm = active && pose != null;
            // Hand tracking can restart its estimate while the previous pose
            // is still visible. Seed only from rest or after a stream reset.
            float previousBlend = handBlend;
            bool first = previousBlend <= 0;
            handBlend = Mathf.MoveTowards(handBlend, palm ? 1 : 0, dt / (palm ? .10f : .18f));
            if (palm)
            {
                var orientation = fingers.Length == 0
                    ? Quaternion.FromToRotation(hand.TransformDirection(restForward), pose.Forward) * hand.rotation
                    : pose.Orientation * palmOffset;
                handGoal = first ? orientation : Follow(handGoal, orientation, smooth, dt, 630);
                FollowFingers(pose, smooth, dt, first);
            }
            if (handBlend <= 0) return;
            BlendWrist(previousBlend);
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
