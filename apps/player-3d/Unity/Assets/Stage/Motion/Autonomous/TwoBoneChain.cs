using System.Collections.Generic;
using RiggingLab.Stage3D.Format;
using UnityEngine;

namespace RiggingLab.Stage3D.Motion
{
    // The direction hint fixes the plane. Re-aim a known orientation for
    // each segment to retain its axial twist without accumulating IK drift.
    internal sealed class TwoBoneChain
    {
        readonly Transform upper, lower;
        readonly Vector3 first, second;
        readonly float a, b;
        internal float Reach => a + b;

        internal TwoBoneChain(Transform upper, Transform lower, Transform end)
        {
            this.upper = upper;
            this.lower = lower;
            first = Quaternion.Inverse(upper.rotation) * (lower.position - upper.position);
            second = Quaternion.Inverse(lower.rotation) * (end.position - lower.position);
            a = first.magnitude;
            b = second.magnitude;
        }

        internal void Solve(Vector3 target, Vector3 hint, Quaternion top, Quaternion bottom)
        {
            Vector3 line = target - upper.position;
            var axis = line.sqrMagnitude < 1e-10f ? (top * first).normalized : line.normalized;
            float length = Mathf.Clamp(line.magnitude, Mathf.Max(.00001f, Mathf.Abs(a - b)), Reach);
            float projection = (length * length + a * a - b * b) / (2 * length);
            var pole = Vector3.ProjectOnPlane(hint, axis);
            if (pole.sqrMagnitude < 1e-10f)
                pole = Vector3.ProjectOnPlane(Mathf.Abs(axis.y) < .9f ? Vector3.up : Vector3.forward, axis);
            var bend = axis * projection + pole.normalized * Mathf.Sqrt(Mathf.Max(0, a * a - projection * projection));
            upper.rotation = Quaternion.FromToRotation(top * first, bend) * top;
            lower.rotation = Quaternion.FromToRotation(bottom * second, axis * length - bend) * bottom;
        }
    }

    internal sealed class PlantedLeg
    {
        readonly Transform hip, ankle;
        readonly Vector3 anchor, knee;
        readonly Quaternion thigh, shin, foot;
        readonly TwoBoneChain chain;

        internal PlantedLeg(Transform hip, Transform joint, Transform ankle, Quaternion basis)
        {
            this.hip = hip;
            this.ankle = ankle;
            chain = new TwoBoneChain(hip, joint, ankle);
            anchor = ankle.position;
            thigh = hip.rotation;
            shin = joint.rotation;
            foot = ankle.rotation;
            knee = Vector3.ProjectOnPlane(joint.position - hip.position, anchor - hip.position).normalized;
            if (Vector3.Dot(knee, basis * Vector3.forward) < .1f) knee = basis * Vector3.forward;
        }

        // Lower the common pelvis only if the weight shift would otherwise
        // pull a fully extended leg off its anchor.
        internal float Dip(Vector3 up)
        {
            var span = hip.position - anchor;
            float horizontal = Vector3.ProjectOnPlane(span, up).sqrMagnitude;
            float limit = Mathf.Sqrt(Mathf.Max(0, chain.Reach * chain.Reach - horizontal));
            return Mathf.Max(0, Vector3.Dot(span, up) - limit);
        }

        internal float Plant(Quaternion turn)
        {
            chain.Solve(anchor, turn * knee, thigh, shin);
            ankle.rotation = foot;
            return Vector3.Distance(anchor, ankle.position);
        }
    }

    // Capture both anchors in the same resting pose, after any authored
    // calibration corrections and before applying the first pelvis delta.
    internal sealed class PlantedFeet
    {
        readonly Transform hips;
        readonly Quaternion rest;
        readonly Vector3 up;
        readonly PlantedLeg left, right;

        internal static PlantedFeet ForTracking(StageBindings bindings, Quaternion basis)
        {
            var bones = bindings.Bones;
            if (!bones.ContainsKey("LowerLeg.L") || !bones.ContainsKey("Foot.L") ||
                !bones.ContainsKey("LowerLeg.R") || !bones.ContainsKey("Foot.R")) return null;
            return new PlantedFeet(bindings, bones, basis);
        }

        internal PlantedFeet(StageBindings bindings, IReadOnlyDictionary<string, Transform> legs, Quaternion basis)
        {
            var bones = bindings.Bones;
            hips = bones["Hips"];
            rest = hips.rotation;
            up = basis * Vector3.up;
            left = new PlantedLeg(bones["UpperLeg.L"], legs["LowerLeg.L"], legs["Foot.L"], basis);
            right = new PlantedLeg(bones["UpperLeg.R"], legs["LowerLeg.R"], legs["Foot.R"], basis);
        }

        // Returns the larger of the two anchor errors in millimetres.
        internal float Plant()
        {
            hips.position -= up * Mathf.Max(left.Dip(up), right.Dip(up));
            var turn = hips.rotation * Quaternion.Inverse(rest);
            return 1000 * Mathf.Max(left.Plant(turn), right.Plant(turn));
        }
    }
}
