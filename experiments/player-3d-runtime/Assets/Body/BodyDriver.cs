using System.Globalization;
using System.Linq;
using UnityEngine;
using Vec = System.Numerics.Vector3;

// Remie17Knot, relaxed Wave 1 pose, model facing world +Z. L/R refer to
// bone names (UpperArm.L at world -X), regardless of camera projection.
public sealed class BodyDriver
{
    readonly struct Joint
    {
        readonly Transform bone;
        readonly Quaternion rest;
        public Vector3 Position => bone.position;
        public Joint(Transform bone)
        {
            this.bone = bone;
            rest = bone.rotation;
        }
        public void Rotate(Vec delta) =>
            bone.rotation = Quaternion.Euler(delta.X, delta.Y, delta.Z) * rest;
    }

    readonly BodyMotion pose = new BodyMotion();
    readonly Vector3 front, origin, hipsRest;
    readonly Transform pelvis;
    readonly Joint hips, leftLeg, rightLeg, spine, chest, neck, head;
    readonly Joint leftShoulder, rightShoulder, leftArm, rightArm, leftElbow, rightElbow;
    readonly Transform leftHand, rightHand;

    public BodyDriver(Transform root, MotionSample neutral)
    {
        front = neutral.head;
        origin = neutral.position;
        var bones = root.GetComponentsInChildren<Transform>().ToDictionary(bone => bone.name);
        Joint Bind(string name) => new Joint(bones[name]);
        pelvis = bones["Hips"];
        hipsRest = pelvis.position;
        hips = Bind("Hips");
        leftLeg = Bind("UpperLeg.L");
        rightLeg = Bind("UpperLeg.R");
        spine = Bind("Spine");
        chest = Bind("Chest");
        neck = Bind("Neck");
        head = Bind("Head");
        leftShoulder = Bind("Shoulder.L");
        rightShoulder = Bind("Shoulder.R");
        leftArm = Bind("UpperArm.L");
        rightArm = Bind("UpperArm.R");
        leftElbow = Bind("LowerArm.L");
        rightElbow = Bind("LowerArm.R");
        leftHand = bones["Hand.L"];
        rightHand = bones["Hand.R"];
    }

    public void Apply(MotionSample sample, float dt)
    {
        var h = sample.head;
        var p = sample.position - origin;
        var angles = new Vec(Mathf.DeltaAngle(front.x, h.x), Mathf.DeltaAngle(front.y, h.y),
                             Mathf.DeltaAngle(front.z, h.z));
        pose.Step(sample.tracked, angles, new Vec(p.x, p.y, p.z), dt);
        pelvis.position = hipsRest + new Vector3(pose.Shift.X, pose.Shift.Y, pose.Shift.Z);
        hips.Rotate(pose.Hips);
        leftLeg.Rotate(Vec.Zero);
        rightLeg.Rotate(Vec.Zero);
        spine.Rotate(pose.Spine);
        chest.Rotate(pose.Chest);
        neck.Rotate(pose.Neck);
        head.Rotate(pose.Head);
        leftShoulder.Rotate(pose.Left.Shoulder);
        rightShoulder.Rotate(pose.Right.Shoulder);
        leftArm.Rotate(pose.Left.Upper);
        rightArm.Rotate(pose.Right.Upper);
        leftElbow.Rotate(pose.Left.Lower);
        rightElbow.Rotate(pose.Right.Lower);
    }

    public string CsvHeader =>
        "body_missing_s,body_breath,body_tuck_deg,body_hips_pitch,body_spine_pitch," +
        "body_chest_pitch,body_chest_yaw,body_chest_roll,body_neck_pitch,body_neck_yaw,body_neck_roll," +
        "body_head_pitch,body_head_yaw,body_head_roll,body_head_x,body_head_y,body_head_z," +
        "body_shoulder_l_y,body_shoulder_r_y,body_elbow_l_x,body_elbow_l_y,body_elbow_l_z," +
        "body_elbow_r_x,body_elbow_r_y,body_elbow_r_z,body_wrist_l_z,body_wrist_r_z";

    public string CsvRow => string.Join(",", new[] {
        pose.MissingSeconds, pose.Breath, pose.Tuck, pose.Hips.X, pose.Spine.X,
        pose.Chest.X, pose.Chest.Y, pose.Chest.Z, pose.Neck.X, pose.Neck.Y, pose.Neck.Z,
        pose.Head.X, pose.Head.Y, pose.Head.Z, head.Position.x, head.Position.y, head.Position.z,
        leftArm.Position.y, rightArm.Position.y, leftElbow.Position.x, leftElbow.Position.y,
        leftElbow.Position.z, rightElbow.Position.x, rightElbow.Position.y, rightElbow.Position.z,
        leftHand.position.z, rightHand.position.z
    }.Select(value => value.ToString("F6", CultureInfo.InvariantCulture)));
}
