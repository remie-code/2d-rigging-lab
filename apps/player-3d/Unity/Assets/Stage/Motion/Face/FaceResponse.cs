using System;
using System.Collections.Generic;
using RiggingLab.Stage3D.Format;
using RiggingLab.Stage3D.Input;

namespace RiggingLab.Stage3D.Motion
{
    internal sealed class FaceResponse
    {
        internal const float HoldSec = .08f;
        const float ReleaseSec = .14f, RecoverySec = .12f;
        readonly StageFaceProfile profile;

        readonly float[] features = new float[8], target = new float[5];
        internal readonly float[] Vowels = new float[5];
        internal float Pitch { get; private set; }
        internal float Yaw { get; private set; }
        internal float Blink { get; private set; }
        internal float EyeSmile { get; private set; }
        internal void ReverseHorizontal() => Yaw = -Yaw;
        float lost, recovery;

        internal FaceResponse(StageFaceProfile profile)
        {
            this.profile = profile;
        }

        static float Ease(float value, float[] range)
        {
            float t = Math.Max(0, Math.Min(1, (value - range[0]) / (range[1] - range[0])));
            return t * t * (3 - 2 * t);
        }

        static float Rate(float dt, float tau) => 1 - (float)Math.Exp(-dt / tau);
        static float Read(IReadOnlyDictionary<string, float> values, string key) =>
            values.TryGetValue(key, out float value) ? value : 0;

        float Closure(float value, float min, float max)
        {
            float normalized = Math.Max(0, Math.Min(1, (value - min) / (max - min)));
            // Boost subtle narrowing before the model gain. The boost and its slope
            // vanish at 40% closure, keeping deliberate blinks on the original curve.
            const float weakGain = 2.5f / 1.15f;
            float remaining = Math.Max(0, 1 - normalized / .40f);
            float shaped = normalized * (1 + weakGain * remaining * remaining);
            return Math.Min(1, shaped * profile.blinkSensitivity);
        }

        float Distance(int row, bool ignoreSmile = false)
        {
            float sum = 0;
            for (int i = 0; i < features.Length; ++i)
            {
                if (ignoreSmile && i == 4) continue;
                float delta = features[i] - profile.vowelReferences[row * features.Length + i];
                sum += delta * delta;
            }
            return (float)Math.Sqrt(sum);
        }

        void Mouth(IReadOnlyDictionary<string, float> w, float smile)
        {
            features[0] = Read(w, "jawOpen");
            features[1] = Read(w, "mouthFunnel");
            features[2] = Read(w, "mouthPucker");
            features[3] = Read(w, "mouthClose");
            features[4] = smile;
            features[5] = .5f * (Read(w, "mouthStretch_L") + Read(w, "mouthStretch_R"));
            features[6] = .5f * (Read(w, "mouthLowerDown_L") + Read(w, "mouthLowerDown_R"));
            features[7] = .5f * (Read(w, "mouthUpperUp_L") + Read(w, "mouthUpperUp_R"));

            // Ignore the smile component when measuring departure from the resting mouth.
            float activity = Distance(5, true);
            float nearest = float.MaxValue;
            for (int i = 0; i < target.Length; i++)
            {
                target[i] = Distance(i);
                nearest = Math.Min(nearest, target[i]);
            }
            float strength = activity == 0 ? 0 : Ease(activity, profile.activityRange) * activity / (activity + nearest);
            float total = 0;
            for (int i = 0; i < target.Length; i++)
            {
                target[i] = (float)Math.Exp((nearest - target[i]) / profile.vowelSoftness);
                total += target[i];
            }
            // Blend towards the authored grin only as the lips part.
            float grin = Ease(smile, profile.grinRange) * Ease(features[6], profile.grinLowerDownRange);
            for (int i = 0; i < target.Length; i++)
            {
                target[i] = (1 - grin) * strength * target[i] / total + grin * profile.grinVowels[i];
            }
        }

        // Pitch/yaw inputs are mean binocular offsets from calibration, in degrees.
        internal void Advance(bool tracked, float dt, float pitch, float yaw,
            IReadOnlyDictionary<string, float> weights, StageBlinkCalibration eyes)
        {
            if (dt <= 0) return;
            float smile = 0, blink = 0;
            float eyeRate, lipRate, lidRate;
            if (tracked)
            {
                if (lost > HoldSec) recovery = RecoverySec;
                lost = 0;
                recovery = Math.Max(0, recovery - dt);
                eyeRate = Rate(dt, profile.eyeTauSec + .5f * recovery);
                lipRate = Rate(dt, profile.lipTauSec + .5f * recovery);
                float corners = .5f * (Read(weights, "mouthSmile_L") + Read(weights, "mouthSmile_R"));
                smile = Ease(corners, profile.smileRange);
                // Saturate each eye before coupling the lids. A wink can close them only halfway.
                float left = Closure(Read(weights, "eyeBlink_L"), eyes.LeftMin, eyes.LeftMax);
                float right = Closure(Read(weights, "eyeBlink_R"), eyes.RightMin, eyes.RightMax);
                blink = .5f * (left + right) * (1 - smile);
                lidRate = Rate(dt, (blink > Blink ? profile.closeTauSec : profile.openTauSec) + .5f * recovery);
                // Keep both lids on one convex blend even during a blink mid-laugh.
                if (smile > 0 || EyeSmile > profile.smileRelease) lidRate = lipRate;
                Mouth(weights, corners);
                float visible = 1 - Ease(blink + smile, profile.gazeFadeRange);
                pitch = profile.pitchLimitDeg * (float)Math.Tanh(pitch / profile.pitchScaleDeg) * visible;
                yaw = profile.yawLimitDeg * (float)Math.Tanh(yaw / profile.yawScaleDeg) * visible;
            }
            else
            {
                // trackingStatus=0 can repeat stale facial values for many seconds.
                lost += dt;
                if (lost <= HoldSec) return;
                eyeRate = lipRate = lidRate = Rate(Math.Min(dt, lost - HoldSec), ReleaseSec);
                Array.Clear(target, 0, target.Length);
                pitch = yaw = 0;
            }
            Blink += lidRate * (blink - Blink);
            EyeSmile += lidRate * (smile - EyeSmile);
            Pitch += eyeRate * (pitch - Pitch);
            Yaw += eyeRate * (yaw - Yaw);
            for (int i = 0; i < Vowels.Length; i++) Vowels[i] += lipRate * (target[i] - Vowels[i]);
        }
    }
}
