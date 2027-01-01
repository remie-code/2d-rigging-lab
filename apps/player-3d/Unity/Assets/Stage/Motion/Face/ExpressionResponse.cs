using System;

namespace RiggingLab.Stage3D.Motion
{
    internal static class ExpressionResponse
    {
        // The performance has already interpolated these targets. Preserve its timing.
        internal static (float startled, float wrySmile, float mouthFlat) Compose(
            float startled, float wrySmile, float blink, float eyeSmile, float open, float mouthSmile)
        {
            // The two drawings share lids and brows. MouthFlat uses the pre-blink mix.
            float scale = 1 / Math.Max(1, startled + wrySmile);
            float visible = scale * (1 - blink) * (1 - eyeSmile);
            float closed = (1 - Math.Min(1, open)) * (1 - mouthSmile);
            return (visible * startled, visible * wrySmile, scale * startled * closed);
        }
    }
}
