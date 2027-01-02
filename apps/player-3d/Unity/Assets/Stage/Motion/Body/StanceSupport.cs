using System;
using System.Numerics;
using Mathf = UnityEngine.Mathf;

namespace RiggingLab.Stage3D.Motion
{
    // All distances are in metres along the same horizontal axis as BodyMotion.
    internal sealed class StanceSupport
    {
        float dwell, peak, speed;
        internal float PositionM { get; private set; }
        internal float TargetM { get; private set; }

        internal void Reset()
        {
            Hold();
            PositionM = TargetM = 0;
        }

        // A lean must be continuous to change the supporting leg.
        internal void Hold() => dwell = peak = speed = 0;

        internal void ReverseHorizontal()
        {
            peak = -peak;
            speed = -speed;
            PositionM = -PositionM;
            TargetM = -TargetM;
        }

        internal void Step(Vector3 position, Vector3 head, float dt)
        {
            float x = position.X;
            // Allow extra head travel during neck yaw and roll. Keep the
            // largest sustained lean as the person returns to centre.
            float threshold = .060f + Math.Min(.030f, .0008f * (Math.Abs(head.Y) + Math.Abs(head.Z)));
            if (Math.Abs(x) < threshold || x * peak < 0) dwell = peak = 0;
            if (Math.Abs(x) >= threshold)
            {
                if (Math.Abs(x) > Math.Abs(peak)) peak = x;
                dwell += dt;
                if (dwell >= .20f) TargetM = Mathf.Clamp(.27f * peak, -.034f, .034f);
            }
            PositionM = Mathf.SmoothDamp(PositionM, TargetM, ref speed, .55f, .12f, dt);
        }
    }
}
