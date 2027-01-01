#if STAGE_HOST
using System;
using System.Linq;
using RiggingLab.Stage3D.Format;
using UnityEngine;

namespace RiggingLab.Stage3D.Motion
{
    internal sealed class AutonomousBody
    {
        // The unassigned idle state has no clip entry of its own.
        internal const double IdleSettleMs = 1200;
        internal float FootSlipMm { get; private set; }
        internal float Contact => chin?.Weight ?? 0;
        internal float WristErrorMm => chin?.ErrorMm ?? 0;

        sealed class Joint
        {
            internal readonly Transform Bone;
            internal readonly string Role;
            internal readonly Quaternion Rest;
            internal Quaternion Target;
            Quaternion origin, offset;
            internal readonly bool Right;
            readonly bool local;
            readonly Joint parent;

            // Lower arms and wrists unwind in the parent's frame. A shortest
            // world arc from a raised forearm can pass through the chest.
            internal Joint(string role, Transform bone, Joint parent = null, bool finger = false)
            {
                Role = role;
                Bone = bone;
                local = finger || parent != null;
                Right = role.EndsWith(".R", StringComparison.Ordinal);
                Rest = finger ? bone.localRotation : bone.rotation;
                this.parent = parent;
            }

            internal void Capture() => origin = local ? Bone.localRotation : Bone.rotation;

            internal void Apply(float keep, bool capture, bool carry = false)
            {
                var target = parent == null ? Target : Quaternion.Inverse(parent.Target) * Target;
                if (capture) offset = origin * Quaternion.Inverse(target);
                var value = carry ? Quaternion.Slerp(target, origin, keep)
                    : Quaternion.Slerp(Quaternion.identity, offset, keep) * target;
                if (local) Bone.localRotation = value;
                else Bone.rotation = value;
            }
        }

        readonly Quaternion basis, inverseBasis;
        readonly float height;
        readonly Joint hips, spine, chest, neck, head;
        readonly Joint[] arms, fingers;
        readonly Vector3 restPosition;
        readonly PlantedLeg left, right;
        readonly ChinContact chin;
        Vector3 offset;
        bool initialized;
        StageClip previous;
        double entryMs, idleMs;

        internal AutonomousBody(StageBindings bindings, StageCalibrationBindings calibration, Transform root)
        {
            var bones = bindings.Bones;
            if (calibration != null)
            {
                height = calibration.Calibration.heightM;
                foreach (var correction in calibration.Calibration.rest)
                {
                    if (!bones.TryGetValue(correction.role, out var bone) &&
                        !bindings.Fingers.TryGetValue(correction.role, out bone))
                        bone = calibration.Legs[correction.role];
                    bone.localRotation = Rotation(correction.rotation) * bone.localRotation;
                }
            }
            basis = root.rotation;
            inverseBasis = Quaternion.Inverse(basis);
            Joint Bind(string role, Joint parent = null) => new Joint(role, bones[role], parent);
            hips = Bind("Hips");
            spine = Bind("Spine");
            chest = Bind("Chest");
            neck = Bind("Neck");
            head = Bind("Head");
            restPosition = hips.Bone.position;
            var upperL = Bind("UpperArm.L");
            var lowerL = Bind("LowerArm.L", upperL);
            var upperR = Bind("UpperArm.R");
            var lowerR = Bind("LowerArm.R", upperR);
            arms = new[] { Bind("Shoulder.L"), upperL, lowerL, Bind("Hand.L", lowerL),
                Bind("Shoulder.R"), upperR, lowerR, Bind("Hand.R", lowerR) };
            fingers = bindings.Fingers.Select(p => new Joint(p.Key, p.Value, finger: true)).ToArray();
            if (calibration?.HasPlantedFeet == true)
            {
                left = new PlantedLeg(bones["UpperLeg.L"], calibration.Legs["LowerLeg.L"],
                    calibration.Legs["Foot.L"], basis);
                right = new PlantedLeg(bones["UpperLeg.R"], calibration.Legs["LowerLeg.R"],
                    calibration.Legs["Foot.R"], basis);
            }
            if (calibration?.HasChinRight == true)
                chin = new ChinContact(bones, calibration.Calibration.contacts.chinRight, basis);
        }

        internal static Quaternion Rotation(float[] q) => new Quaternion(q[0], q[1], q[2], q[3]);

        internal static float Ease(double phase)
        {
            float t = Mathf.Clamp01((float)phase);
            return t * t * (3 - 2 * t);
        }

        internal void Apply(StageClip clip, double timeMs, bool changed, float dt, float idlePitch, float idleYaw,
            StageClip gesture = null, double gestureMs = 0, float gazePitch = 0, float gazeYaw = 0)
        {
            // A temporary gesture is an additive layer on the live sustained
            // pose. Its identity endpoints leave that pose's clock untouched.
            if (clip?.Kind == "speech") gesture = null;
            float contact = Mathf.Clamp01((clip?.ChinRight(timeMs) ?? 0) + (gesture?.ChinRight(gestureMs) ?? 0));
            bool capture = changed || !initialized;
            initialized = true;
            if (capture)
            {
                entryMs = timeMs;
                idleMs = 0;
                chin?.Capture(contact, clip == previous && clip?.Kind == "sustained");
                previous = clip;
                hips.Capture();
                spine.Capture();
                chest.Capture();
                neck.Capture();
                head.Capture();
                foreach (var joint in arms) joint.Capture();
                foreach (var joint in fingers) joint.Capture();
            }
            else if (clip == null) idleMs += dt * 1000;
            double age = clip == null ? idleMs : timeMs - entryMs;
            double stance = age / (clip?.HipsMs ?? IdleSettleMs);
            float pelvis = 1 - .48f * Ease(stance / .42) - .52f * Ease((stance - .42) / .58);
            float trunk = 1 - Ease(age / (clip?.TrunkMs ?? 900));
            float curl = 1 - Ease(age / (clip?.FingersMs ?? 450));
            float hold = chin?.Retention(age, clip?.HoldMs ?? 0, clip?.ReleaseMs ?? 700) ?? 0;
            bool carrying = chin?.Carrying == true;
            // Input is already time-filtered and attenuated by authored gaze.
            // Apply it before the wrist solve, in the same basis as the pose.
            var gaze = Quaternion.Euler(gazePitch, gazeYaw, 0);

            void Pose(Joint joint, float keep, bool carry = false)
            {
                var delta = clip?.Rotation(joint.Role, timeMs) ?? Quaternion.identity;
                if (joint == head && (clip == null || !clip.HasTarget("rotation.Head")))
                    delta = Quaternion.Euler(idlePitch, idleYaw, 0);
                if (gesture != null) delta = gesture.Rotation(joint.Role, gestureMs) * delta;
                if (joint == head) delta = gaze * delta;
                if (joint == neck) delta = Quaternion.Slerp(Quaternion.identity, gaze, .55f) * delta;
                joint.Target = basis * delta * inverseBasis * joint.Rest;
                joint.Apply(carry ? hold : keep, capture, carry);
            }
            var shift = (clip?.Hips(timeMs) ?? default) + (gesture?.Hips(gestureMs) ?? default);
            var position = restPosition + basis * (shift * height);
            if (capture) offset = hips.Bone.position - position;
            hips.Bone.position = position + offset * pelvis;
            Pose(hips, pelvis);
            Pose(spine, .57f * pelvis + .43f * trunk);
            Pose(chest, trunk);
            Pose(neck, 1 - Ease(age / (clip?.NeckMs ?? 600)));
            Pose(head, 1 - Ease(age / (clip?.HeadMs ?? 450)));
            foreach (var joint in arms)
                Pose(joint, trunk, carrying && joint.Right);
            foreach (var finger in fingers)
            {
                finger.Target = (clip?.Finger(finger.Role, timeMs) ?? Quaternion.identity) * finger.Rest;
                if (gesture != null) finger.Target = gesture.Finger(finger.Role, gestureMs) * finger.Target;
                bool carry = carrying && finger.Right;
                finger.Apply(carry ? hold : curl, capture, carry);
            }
            if (left != null)
            {
                var up = basis * Vector3.up;
                hips.Bone.position -= up * Mathf.Max(left.Dip(up), right.Dip(up));
                var turn = hips.Bone.rotation * Quaternion.Inverse(hips.Rest);
                FootSlipMm = 1000 * Mathf.Max(left.Plant(turn), right.Plant(turn));
            }
            chin?.Apply(contact, hold, curl);
            // Release from the last constrained solution, keeping elbow and
            // wrist rotations local while the upper arm comes away.
            if (hold == 1)
                foreach (var joint in arms)
                    if (joint.Right) joint.Capture();
        }
    }
}
#endif
