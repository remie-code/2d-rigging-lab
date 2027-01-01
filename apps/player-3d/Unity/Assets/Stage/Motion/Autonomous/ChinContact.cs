#if STAGE_HOST
using System.Collections.Generic;
using RiggingLab.Stage3D.Format;
using UnityEngine;

namespace RiggingLab.Stage3D.Motion
{
    internal sealed class ChinContact
    {
        readonly Transform chest, head, shoulder, upper, lower, hand;
        readonly TwoBoneChain arm;
        readonly Vector3 headPoint, handPoint, elbow;
        readonly Quaternion basis, grip;
        Quaternion initialHead, initialChest, initialShoulder, initialUpper, initialLower, initialHand;
        Quaternion freeUpper, freeLower, freeHand;
        Vector3 heldPoint, heldElbow;
        float heldWeight, entryWeight;
        bool uninterrupted, hasPartialPose;
        internal float Weight { get; private set; }
        internal float ErrorMm { get; private set; }
        internal bool Carrying => heldWeight > 0;

        internal ChinContact(Dictionary<string, Transform> bones, StageChinContact contact, Quaternion basis)
        {
            chest = bones["Chest"];
            head = bones["Head"];
            shoulder = bones["Shoulder.R"];
            upper = bones["UpperArm.R"];
            lower = bones["LowerArm.R"];
            hand = bones["Hand.R"];
            arm = new TwoBoneChain(upper, lower, hand);
            this.basis = basis;
            Vector3 Point(float[] v) => new Vector3(v[0], v[1], v[2]);
            headPoint = Point(contact.headPointM);
            handPoint = Point(contact.handPointM);
            grip = AutonomousBody.Rotation(contact.wristRotation);
            elbow = basis * Point(contact.elbowDirection).normalized;
        }

        // Take a fresh head-relative frame even when interrupted partway
        // through another release. Pulling back to the calibrated chin would
        // snap a hand that is already some distance away.
        internal void Capture(float incoming, bool samePose)
        {
            entryWeight = incoming;
            heldWeight = Weight;
            uninterrupted = heldWeight == 1 && entryWeight == 1;
            if (!Carrying) return;
            // A gesture replacement on the same partial grip changes the FK
            // pose under the constraint. Capture that pose before applying IK
            // once at the unchanged weight, without releasing and re-gripping.
            if (samePose && hasPartialPose && incoming == Weight)
            {
                upper.rotation = freeUpper;
                lower.rotation = freeLower;
                hand.rotation = freeHand;
                heldWeight = entryWeight = 0;
                return;
            }
            initialHead = head.rotation;
            initialChest = chest.rotation;
            initialShoulder = shoulder.rotation;
            initialUpper = upper.rotation;
            initialLower = lower.rotation;
            initialHand = hand.rotation;
            heldPoint = Quaternion.Inverse(initialHead) * (hand.position + initialHand * handPoint - head.position);
            heldElbow = lower.position - upper.position;
            // Replacing a gesture on a sustained grip must not run a release
            // and a new reach against one another. Only the grip frame changes.
            if (uninterrupted) heldWeight = entryWeight = 0;
        }

        internal float Retention(double age, double hold, double release) =>
            Carrying ? 1 - AutonomousBody.Ease((age - hold * heldWeight) / release) : 0;

        void Follow()
        {
            float angle = Quaternion.Angle(initialHead, head.rotation);
            float reach = AutonomousBody.Ease((angle - 16) / 34) * heldWeight;
            Quaternion InBasis(Quaternion q) => basis * q * Quaternion.Inverse(basis);
            shoulder.rotation = InBasis(Quaternion.Euler(0, 33 * reach, 7 * reach)) * initialShoulder;
            var turn = head.rotation * Quaternion.Inverse(initialHead);
            var wrist = InBasis(Quaternion.Euler(-24 * reach, 0, 0))
                * Quaternion.Slerp(initialHand, turn * initialHand, 1 - .32f * reach);
            var target = head.position + head.rotation * heldPoint - wrist * handPoint;
            var pivot = Quaternion.Slerp(Quaternion.identity, chest.rotation * Quaternion.Inverse(initialChest), .7f);
            var guide = Vector3.Lerp((pivot * heldElbow).normalized, basis * new Vector3(-.35f, -1, 1.1f).normalized,
                AutonomousBody.Ease((angle - 14) / 36));
            arm.Solve(target, guide, pivot * initialUpper, pivot * initialLower);
            hand.rotation = wrist;
            ErrorMm = 1000 * Vector3.Distance(target, hand.position);
        }

        internal void Apply(float incoming, float keep, float fingersKeep)
        {
            ErrorMm = 0;
            if (keep == 1) Follow();
            // Blend to the authored IK goal from the current FK hand. On a
            // nonzero first key, the incoming constraint also needs an entry.
            float weight = Mathf.Clamp01(incoming - entryWeight * fingersKeep) * (1 - keep);
            Weight = Mathf.Lerp(keep * heldWeight, 1, weight);
            hasPartialPose = keep == 0 && weight > 0 && weight < 1;
            if (hasPartialPose)
            {
                freeUpper = upper.rotation;
                freeLower = lower.rotation;
                freeHand = hand.rotation;
            }
            if (weight <= 0) return;
            var wrist = head.rotation * grip;
            var point = headPoint;
            var hint = elbow;
            if (uninterrupted && fingersKeep > 0)
            {
                wrist = Quaternion.Slerp(wrist, head.rotation * Quaternion.Inverse(initialHead) * initialHand, fingersKeep);
                point = Vector3.Lerp(point, heldPoint, fingersKeep);
                hint = Vector3.Lerp(hint, heldElbow.normalized, fingersKeep);
            }
            var target = Vector3.Lerp(hand.position, head.position + head.rotation * point - wrist * handPoint, weight);
            var direction = Vector3.Lerp((lower.position - upper.position).normalized, hint, weight);
            var rotation = Quaternion.Slerp(hand.rotation, wrist, weight);
            arm.Solve(target, direction, upper.rotation, lower.rotation);
            hand.rotation = rotation;
            ErrorMm = 1000 * Vector3.Distance(target, hand.position);
        }
    }
}
#endif
