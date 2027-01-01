using System;

namespace RiggingLab.Stage3D.Motion
{
    // Independent main-thread clock. Leave hips and chest still between performances.
    internal sealed class AutonomousIdle
    {
        readonly Random random;
        double blinkAt, moveAt;
        float fromPitch, fromYaw, targetPitch, targetYaw;
        internal float Blink { get; private set; }
        internal float Pitch { get; private set; }
        internal float Yaw { get; private set; }

        internal AutonomousIdle(Random random) => this.random = random;

        static float Ease(double value)
        {
            float t = (float)Math.Min(1, Math.Max(0, value));
            return t * t * (3 - 2 * t);
        }

        internal void Advance(double nowMs)
        {
            if (blinkAt == 0 || nowMs >= blinkAt + 195)
                blinkAt = nowMs + 2100 + random.NextDouble() * 3100;
            double age = nowMs - blinkAt;
            Blink = Ease(age / 65) - Ease((age - 85) / 110);
            if (moveAt == 0 || nowMs >= moveAt + 850)
            {
                fromPitch = Pitch;
                fromYaw = Yaw;
                targetPitch = (float)(random.NextDouble() - .5) * 1.6f;
                targetYaw = (float)(random.NextDouble() - .5) * 3.2f;
                moveAt = nowMs + 550 + random.NextDouble() * 1700;
            }
            float weight = Ease((nowMs - moveAt) / 850);
            Pitch = fromPitch + (targetPitch - fromPitch) * weight;
            Yaw = fromYaw + (targetYaw - fromYaw) * weight;
        }
    }
}
