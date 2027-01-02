using RiggingLab.Stage3D.Format;
using UnityEngine;

namespace RiggingLab.Stage3D.Motion
{
    internal sealed class TrackedStance
    {
        readonly Transform hips, spine, chest, neck, head, leftArm, rightArm;
        readonly PlantedFeet feet;
        readonly (Transform bone, Quaternion rotation)[] lowerRest;
        internal readonly StanceSupport Support = new StanceSupport();
        float load, speed, settled;
        internal float ShiftM { get; private set; }
        internal float FootSlipMm { get; private set; }

        internal static TrackedStance Create(StageBindings bindings, Quaternion basis)
        {
            var feet = PlantedFeet.ForTracking(bindings, basis);
            return feet == null ? null : new TrackedStance(bindings, feet);
        }

        TrackedStance(StageBindings bindings, PlantedFeet feet)
        {
            this.feet = feet;
            var bones = bindings.Bones;
            (Transform, Quaternion) Rest(string role) => (bones[role], bones[role].localRotation);
            lowerRest = new[] { Rest("LowerLeg.L"), Rest("Foot.L"), Rest("LowerLeg.R"), Rest("Foot.R") };
            hips = bones["Hips"];
            spine = bones["Spine"];
            chest = bones["Chest"];
            neck = bones["Neck"];
            head = bones["Head"];
            leftArm = bones["UpperArm.L"];
            rightArm = bones["UpperArm.R"];
        }

        internal void Reset()
        {
            // OFF returns ownership of the thighs to BodyDriver. The legacy
            // pose never writes the shins or ankles, so undo those here.
            foreach (var joint in lowerRest) joint.bone.localRotation = joint.rotation;
            load = speed = settled = ShiftM = FootSlipMm = 0;
            Support.Reset();
        }

        internal void ReverseHorizontal()
        {
            load = -load;
            speed = -speed;
            settled = -settled;
            ShiftM = -ShiftM;
            Support.ReverseHorizontal();
        }

        // Follow measured translation, not head rotation. The last part of
        // the weight transfer settles more slowly than the initial lean.
        internal void Apply(BodyMotion pose, bool tracking, float dt)
        {
            var position = pose.FilteredPosition;
            if (tracking)
            {
                float target = Mathf.Clamp(.40f * position.X, -.045f, .045f);
                load = Mathf.SmoothDamp(load, target, ref speed, .56f, .14f, dt);
                settled = Mathf.Lerp(settled, load, 1 - Mathf.Exp(-dt / 1.3f));
                ShiftM = .74f * load + .26f * settled;
                Support.Step(position, pose.Head, dt);
                // Let the measured lean take over the available lateral range.
                // On return to centre, the new support remains under the torso.
                ShiftM += Support.PositionM * (1 - Mathf.Abs(ShiftM) / .045f);
            }
            else
            {
                speed = 0;
                Support.Hold();
            }

            // BodyDriver writes world-space deltas from rest each frame.
            // Keep its head target and arm swing before moving their parents.
            var goal = head.position;
            var headRotation = head.rotation;
            var lumbar = spine.rotation;
            var thorax = chest.rotation;
            var cervical = neck.rotation;
            var left = leftArm.rotation;
            var right = rightArm.rotation;
            hips.position += new Vector3(ShiftM, 0, -.085f * Mathf.Max(0, position.Z));
            hips.rotation = Quaternion.Euler(0, -29 * ShiftM, 58 * ShiftM) * hips.rotation;
            spine.rotation = lumbar;
            FootSlipMm = feet.Plant();

            // Distribute the positional correction down the spine. Leave
            // room for shoulder motion while preserving gaze exactly.
            var delta = goal - head.position;
            float bank = -137 * delta.x;
            spine.rotation = Quaternion.Euler(95 * delta.z, 18 * ShiftM, 1.24f * bank) * lumbar;
            chest.rotation = Quaternion.Euler(75 * delta.z, 36 * ShiftM, .74f * bank) * thorax;
            neck.rotation = Quaternion.Euler(40 * delta.z, 0, .37f * bank) * cervical;
            head.rotation = headRotation;
            var swing = Quaternion.Euler(0, 12 * ShiftM, .10f * bank);
            leftArm.rotation = swing * left;
            rightArm.rotation = swing * right;
        }
    }
}
