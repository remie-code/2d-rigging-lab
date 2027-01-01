using RiggingLab.Stage3D.Format;
using UnityEngine;

namespace RiggingLab.Stage3D.Motion
{
    // Read the final autonomous blink, smile and vowel mix once per pose.
    internal sealed class ExpressionDriver
    {
        readonly SkinnedMeshRenderer portrait;
        readonly int startled, wrySmile, mouthFlat, blink, eyeSmile, mouthSmile;
        readonly int[] vowels;

        ExpressionDriver(StageBindings bindings)
        {
            var shapes = bindings.Shapes;
            portrait = bindings.Renderers["Portrait"];
            startled = shapes["Startled"];
            wrySmile = shapes["WrySmile"];
            mouthFlat = shapes["MouthFlat"];
            blink = shapes["Blink"];
            eyeSmile = shapes["EyeSmile"];
            mouthSmile = shapes["MouthSmile"];
            vowels = new[] { shapes["Mouth_A"], shapes["Mouth_I"], shapes["Mouth_U"], shapes["Mouth_E"], shapes["Mouth_O"] };
        }

        internal static ExpressionDriver Create(StageBindings bindings) =>
            bindings.Shapes.ContainsKey("Startled") ? new ExpressionDriver(bindings) : null;

        float Read(int shape) => Mathf.Clamp01(portrait.GetBlendShapeWeight(shape) / 100);

        internal void Apply(float startledWeight, float wryWeight)
        {
            float speech = 0;
            foreach (int vowel in vowels) speech += Read(vowel);
            var mix = ExpressionResponse.Compose(startledWeight, wryWeight,
                Read(blink), Read(eyeSmile), speech, Read(mouthSmile));
            portrait.SetBlendShapeWeight(startled, 100 * mix.startled);
            portrait.SetBlendShapeWeight(wrySmile, 100 * mix.wrySmile);
            portrait.SetBlendShapeWeight(mouthFlat, 100 * mix.mouthFlat);
        }
    }
}
