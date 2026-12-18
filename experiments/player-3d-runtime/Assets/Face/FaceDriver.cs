using System;
using System.Linq;
using UnityEngine;

public sealed class FaceDriver
{
    readonly FaceResponse face = new FaceResponse();
    readonly SkinnedMeshRenderer portrait;
    readonly Transform left, right;
    readonly Quaternion leftRest, rightRest, headToModel;
    readonly Vector3 center;
    readonly int blink, smile;
    readonly int[] vowels;

    public FaceDriver(Transform root, MotionSample neutral)
    {
        portrait = root.GetComponentsInChildren<SkinnedMeshRenderer>(true).Single(r => r.name == "R30_Portrait");
        int Shape(string name)
        {
            int index = portrait.sharedMesh.GetBlendShapeIndex(name);
            if (index < 0) throw new InvalidOperationException("Missing R30_Portrait shape " + name);
            return index;
        }
        blink = Shape("Blink");
        smile = Shape("EyeSmile");
        vowels = new[] { Shape("Mouth_A"), Shape("Mouth_I"), Shape("Mouth_U"), Shape("Mouth_E"), Shape("Mouth_O") };
        left = portrait.bones.Single(t => t.name == "Eye.L");
        right = portrait.bones.Single(t => t.name == "Eye.R");
        if (left.parent != right.parent) throw new InvalidOperationException("Expected shared eye parent");
        leftRest = left.localRotation;
        rightRest = right.localRotation;
        headToModel = Quaternion.Inverse(root.rotation) * left.parent.rotation;
        center = (neutral.leftEye + neutral.rightEye) * .5f;
    }

    public void Apply(MotionSample sample, float dt)
    {
        var offset = (sample.leftEye + sample.rightEye) * .5f - center;
        face.Advance(sample.tracked, dt, offset.x, offset.y, sample.weights);
        portrait.SetBlendShapeWeight(blink, 100 * face.Blink);
        portrait.SetBlendShapeWeight(smile, 100 * face.EyeSmile);
        for (int i = 0; i < vowels.Length; i++) portrait.SetBlendShapeWeight(vowels[i], 100 * face.Vowels[i]);

        // v31's authored gaze axes are model X/Y at rest, not the rotated
        // axes of Eye.L/R. Apply in the parent frame so the head carries both.
        var gaze = Quaternion.Inverse(headToModel) * Quaternion.Euler(face.Pitch, face.Yaw, 0) * headToModel;
        left.localRotation = gaze * leftRest;
        right.localRotation = gaze * rightRest;
    }

    public string CsvHeader => "face_pitch_deg,face_yaw_deg,face_blink,face_eye_smile,face_a,face_i,face_u,face_e,face_o";
    public string CsvRow => FormattableString.Invariant(
        $"{face.Pitch:F5},{face.Yaw:F5},{face.Blink:F6},{face.EyeSmile:F6},{face.Vowels[0]:F6},{face.Vowels[1]:F6},{face.Vowels[2]:F6},{face.Vowels[3]:F6},{face.Vowels[4]:F6}");
}
