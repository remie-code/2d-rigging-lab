using System;
using System.Collections.Generic;

// Remie v1.7. Keep the signal processing independent of Unity for offline replay.
public sealed class FaceResponse
{
    // Same feature order and vowel means as the 2D Player's vowel-lipsync-estimator.ts
    // (test_data/iFaceMocap/vowels). The last row is the resting mouth.
    static readonly float[,] References = {
        { .6068f, .1400f, .0622f, .1292f, .0044f, .2943f, .6024f, .1000f },
        { .1102f, .0900f, .0300f, .0700f, .1232f, .1426f, .3339f, .1078f },
        { .1501f, .4659f, .3961f, .1483f, .0023f, .1238f, .1624f, .0466f },
        { .2356f, .1163f, .0565f, .1164f, .0496f, .1571f, .3015f, .0642f },
        { .2704f, .1918f, .1888f, .2260f, .0000f, .1279f, .1766f, .0380f },
        { .0448f, .0200f, .0400f, .0588f, .0360f, .0794f, .0650f, .0200f }
    };
    readonly float[] features = new float[8], target = new float[5];
    public readonly float[] Vowels = new float[5];
    public float Pitch { get; private set; }
    public float Yaw { get; private set; }
    public float Blink { get; private set; }
    public float EyeSmile { get; private set; }
    float lost, recovery;

    static float Ease(float value, float low, float high)
    {
        float t = Math.Max(0, Math.Min(1, (value - low) / (high - low)));
        return t * t * (3 - 2 * t);
    }

    static float Rate(float dt, float tau) => 1 - (float)Math.Exp(-dt / tau);
    static float Read(Dictionary<string, float> values, string key) =>
        values.TryGetValue(key, out float value) ? value : 0;

    float Distance(int row, bool ignoreSmile = false)
    {
        float sum = 0;
        for (int i = 0; i < features.Length; ++i)
        {
            if (ignoreSmile && i == 4) continue;
            float delta = features[i] - References[row, i];
            sum += delta * delta;
        }
        return (float)Math.Sqrt(sum);
    }

    void Mouth(Dictionary<string, float> w, float smile)
    {
        features[0] = Read(w, "jawOpen");
        features[1] = Read(w, "mouthFunnel");
        features[2] = Read(w, "mouthPucker");
        features[3] = Read(w, "mouthClose");
        features[4] = smile;
        features[5] = .5f * (Read(w, "mouthStretch_L") + Read(w, "mouthStretch_R"));
        features[6] = .5f * (Read(w, "mouthLowerDown_L") + Read(w, "mouthLowerDown_R"));
        features[7] = .5f * (Read(w, "mouthUpperUp_L") + Read(w, "mouthUpperUp_R"));

        // Smile alone should not open the mouth. Ease into quiet conversational
        // movements instead of switching at the 2D Player's activity gate.
        float activity = Distance(5, true);
        float nearest = float.MaxValue;
        for (int i = 0; i < target.Length; i++)
        {
            target[i] = Distance(i);
            nearest = Math.Min(nearest, target[i]);
        }
        float strength = Ease(activity, .055f, .175f) * activity / (activity + nearest);
        float total = 0;
        for (int i = 0; i < target.Length; i++)
        {
            target[i] = (float)Math.Exp((nearest - target[i]) / .085f);
            total += target[i];
        }
        // No mouth-corner shape on this mesh. In the wide grin in segment 6
        // lower lip motion reaches .81 while jawOpen stays near .10. Keep the
        // spread I and add some A only when the lips actually part.
        float grin = Ease(smile, .25f, .65f) * Ease(features[6], .18f, .7f);
        for (int i = 0; i < target.Length; i++)
        {
            float wide = i == 0 ? .35f : i == 1 ? .55f : 0;
            target[i] = (1 - grin) * strength * target[i] / total + grin * wide;
        }
    }

    // Pitch/yaw inputs are mean binocular offsets from calibration, in degrees.
    public void Advance(bool tracked, float dt, float pitch, float yaw, Dictionary<string, float> weights)
    {
        if (dt <= 0) return;
        float smile = 0, blink = 0;
        float eyeRate, lipRate, lidRate;
        if (tracked)
        {
            if (lost > .08f) recovery = .12f;
            lost = 0;
            recovery = Math.Max(0, recovery - dt);
            eyeRate = Rate(dt, .037f + .5f * recovery);
            lipRate = Rate(dt, .033f + .5f * recovery);
            float corners = .5f * (Read(weights, "mouthSmile_L") + Read(weights, "mouthSmile_R"));
            smile = Ease(corners, .13f, .52f);
            float closing = .5f * (Read(weights, "eyeBlink_L") + Read(weights, "eyeBlink_R"));
            blink = Ease(closing, .16f, .72f) * (1 - smile);
            lidRate = Rate(dt, (blink > Blink ? .014f : .026f) + .5f * recovery);
            // Keep both lids on one convex blend even during a blink mid-laugh.
            if (smile > 0 || EyeSmile > .01f) lidRate = lipRate;
            Mouth(weights, corners);
            float visible = 1 - Ease(blink + smile, .3f, .9f);
            pitch = 6 * (float)Math.Tanh(pitch / 9) * visible;
            yaw = 9 * (float)Math.Tanh(yaw / 14) * visible;
        }
        else
        {
            // trackingStatus=0 can repeat stale facial values for many seconds.
            lost += dt;
            if (lost <= .08f) return;
            eyeRate = lipRate = lidRate = Rate(Math.Min(dt, lost - .08f), .14f);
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
