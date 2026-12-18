#if STAGE_MOTION_REPLAY
using System;
#endif
using RiggingLab.Stage3D.Format;
using RiggingLab.Stage3D.Input;
using UnityEngine;

namespace RiggingLab.Stage3D.Motion
{
    internal sealed class FaceDriver
    {
        readonly FaceResponse face;
        readonly SkinnedMeshRenderer portrait;
        readonly Transform left, right;
        readonly Quaternion leftRest, rightRest, headToModel;
        readonly Vector3 center;
        readonly int blink, smile;
        readonly int[] vowels;

        internal FaceDriver(Transform root, StageBindings bindings, StageFaceProfile profile, StageInputCalibration neutral)
        {
            face = new FaceResponse(profile);
            portrait = bindings.Renderers["Portrait"];
            var shapes = bindings.Shapes;
            blink = shapes["Blink"];
            smile = shapes["EyeSmile"];
            vowels = new[] { shapes["Mouth_A"], shapes["Mouth_I"], shapes["Mouth_U"], shapes["Mouth_E"], shapes["Mouth_O"] };
            left = bindings.Bones["Eye.L"];
            right = bindings.Bones["Eye.R"];
            leftRest = left.localRotation;
            rightRest = right.localRotation;
            headToModel = Quaternion.Inverse(root.rotation) * left.parent.rotation;
            center = (neutral.LeftEyeDeg + neutral.RightEyeDeg) * .5f;
        }

        internal void ReverseHorizontal() => face.ReverseHorizontal();

        internal void Apply(StageInputSample sample, bool tracked, float dt, float carry = 0)
        {
            if (tracked)
            {
                var offset = (sample.LeftEyeDeg + sample.RightEyeDeg) * .5f - center;
                face.Advance(true, dt + carry, offset.x, sample.MotionMirror ? -offset.y : offset.y, sample.Weights);
            }
            else face.Advance(false, dt + carry, 0, 0, null);
            portrait.SetBlendShapeWeight(blink, 100 * face.Blink);
            portrait.SetBlendShapeWeight(smile, 100 * face.EyeSmile);
            for (int i = 0; i < vowels.Length; i++) portrait.SetBlendShapeWeight(vowels[i], 100 * face.Vowels[i]);

            // Convert the rest-model gaze axes to the eyes' shared parent frame.
            var gaze = Quaternion.Inverse(headToModel) * Quaternion.Euler(face.Pitch, face.Yaw, 0) * headToModel;
            left.localRotation = gaze * leftRest;
            right.localRotation = gaze * rightRest;
        }

#if STAGE_MOTION_REPLAY
        internal string CsvHeader => "face_pitch_deg,face_yaw_deg,face_blink,face_eye_smile,face_a,face_i,face_u,face_e,face_o";
        internal string CsvRow => FormattableString.Invariant(
            $"{face.Pitch:F5},{face.Yaw:F5},{face.Blink:F6},{face.EyeSmile:F6},{face.Vowels[0]:F6},{face.Vowels[1]:F6},{face.Vowels[2]:F6},{face.Vowels[3]:F6},{face.Vowels[4]:F6}");
#endif
    }
}
