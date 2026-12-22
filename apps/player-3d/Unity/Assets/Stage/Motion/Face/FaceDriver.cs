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
        readonly SkinnedMeshRenderer ink;
        readonly int[] outline, gazeShapes;
        readonly float pitchLimit, yawLimit;
        readonly int mouthSmile;

        internal FaceDriver(Transform root, StageBindings bindings, StageFaceProfile profile, StageInputCalibration neutral)
        {
            face = new FaceResponse(profile);
            portrait = bindings.Renderers["Portrait"];
            var shapes = bindings.Shapes;
            blink = shapes["Blink"];
            smile = shapes["EyeSmile"];
            vowels = new[] { shapes["Mouth_A"], shapes["Mouth_I"], shapes["Mouth_U"], shapes["Mouth_E"], shapes["Mouth_O"] };
            center = (neutral.LeftEyeDeg + neutral.RightEyeDeg) * .5f;
            if (bindings.Renderers.TryGetValue("Ink", out ink))
            {
                outline = new[] { shapes["Ink_A"], shapes["Ink_I"], shapes["Ink_U"], shapes["Ink_E"], shapes["Ink_O"] };
                gazeShapes = new[] { shapes["GazeLeft"], shapes["GazeRight"], shapes["GazeUp"], shapes["GazeDown"] };
                mouthSmile = shapes["MouthSmile"];
                pitchLimit = profile.pitchLimitDeg;
                yawLimit = profile.yawLimitDeg;
                return;
            }
            left = bindings.Bones["Eye.L"];
            right = bindings.Bones["Eye.R"];
            leftRest = left.localRotation;
            rightRest = right.localRotation;
            headToModel = Quaternion.Inverse(root.rotation) * left.parent.rotation;
        }

        internal void ReverseHorizontal() => face.ReverseHorizontal();

        internal void Apply(StageInputSample sample, bool tracked, float dt, float carry = 0)
        {
            if (tracked)
            {
                var offset = (sample.LeftEyeDeg + sample.RightEyeDeg) * .5f - center;
                face.Advance(true, dt + carry, offset.x, sample.MotionMirror ? -offset.y : offset.y,
                    sample.Weights, sample.BlinkCalibration);
            }
            else face.Advance(false, dt + carry, 0, 0, null, null);
            portrait.SetBlendShapeWeight(blink, 100 * face.Blink);
            portrait.SetBlendShapeWeight(smile, 100 * face.EyeSmile);
            for (int i = 0; i < vowels.Length; i++) portrait.SetBlendShapeWeight(vowels[i], 100 * face.Vowels[i]);

            if (ink != null)
            {
                for (int i = 0; i < outline.Length; i++) ink.SetBlendShapeWeight(outline[i], 100 * face.Vowels[i]);
                // +Y rotation looks toward model +X (its right). Fade filtered
                // gaze as the lids close so the iris stays inside the eyelid.
                float visible = 100 * Mathf.Clamp01(1 - face.Blink - face.EyeSmile);
                float x = visible * face.Yaw / yawLimit, y = visible * face.Pitch / pitchLimit;
                portrait.SetBlendShapeWeight(gazeShapes[0], Mathf.Max(0, -x));
                portrait.SetBlendShapeWeight(gazeShapes[1], Mathf.Max(0, x));
                portrait.SetBlendShapeWeight(gazeShapes[2], Mathf.Max(0, -y));
                portrait.SetBlendShapeWeight(gazeShapes[3], Mathf.Max(0, y));
                portrait.SetBlendShapeWeight(mouthSmile, 100 * face.EyeSmile);
                return;
            }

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
