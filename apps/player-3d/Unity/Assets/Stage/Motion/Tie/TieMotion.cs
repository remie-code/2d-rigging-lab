using System;
using System.IO;
using System.Numerics;
using RiggingLab.Stage3D.Format;

namespace RiggingLab.Stage3D.Motion
{
    // World metres. Positions relative to Tie01, +Z out of the shirt.
    // Solve from the knot down so lower contacts cannot pull the upper blade.
    internal sealed class TieMotion
    {
        // Effective pendulum lengths grow towards the tip. These set the time
        // response only. Each physical link retains its actual rig length.
        readonly StageTieProfile profile;
        readonly float[] length = new float[4];
        readonly Vector3[] rate = new Vector3[4];
        internal readonly Vector3[] Direction = new Vector3[4];
        internal readonly float[] Gap = new float[2];
        internal Vector3 Tip { get; private set; }
        internal float Speed { get; private set; }

        readonly Vector3 center;
        Vector3 anchor, velocity;
        Quaternion frame = Quaternion.Identity;

        internal TieMotion(Vector3 knot, Vector3 chestCenter, Vector3[] links, StageTieProfile profile)
        {
            this.profile = profile;
            anchor = knot;
            center = chestCenter - knot;
            for (int i = 0; i < 4; i++)
            {
                length[i] = links[i].Length();
                if (!(length[i] > 0) || float.IsInfinity(length[i]))
                    throw new InvalidDataException($"Invalid Tie0{i + 1} link length");
            }
            // Start in contact rather than letting the bind-pose fold drop
            // for the first few samples of every replay.
            for (int i = 0; i < 4; i++)
            {
                var link = Project(i, Tip, -Vector3.UnitY);
                Direction[i] = link / length[i];
                Tip += link;
            }
        }

        static float Clamp(float x, float max) => Math.Min(max, Math.Max(-max, x));
        static float Asin(float x) => (float)Math.Asin(Clamp(x, 1));

        Vector3 Project(int i, Vector3 start, Vector3 direction)
        {
            // The entire blade stays over the straight part of TieChest's
            // horizontal capsule. Intersect a constant-length link with that
            // cylinder in the YZ plane, retaining its lateral displacement.
            float x = length[i] * Clamp(direction.X, profile.lateralSin[i < 2 ? 0 : 1]);
            float r = (float)Math.Sqrt(length[i] * length[i] - x * x);
            float angle = Clamp((float)Math.Atan2(direction.Z, -direction.Y), profile.angleLimitRad);
            if (i < 2)
            {
                var d = start - center;
                float square = d.Y * d.Y + d.Z * d.Z;
                if (!(square > 0 && r > 0) || float.IsInfinity(square))
                    throw new InvalidDataException($"Degenerate TieChest contact at Tie0{i + 1} in the YZ plane");
                float sine = (profile.radiusM[i] * profile.radiusM[i] - square - r * r) / (2 * r * (float)Math.Sqrt(square));
                float contact = (float)Math.Atan2(d.Y, d.Z) + Asin(sine);
                angle = Math.Max(angle, contact);
            }
            else
            {
                // Only the two lower links are constrained by the standing waist.
                float front = profile.frontM[i - 2];
                angle = Math.Max(angle, Asin((front - start.Z) / r));
            }
            var link = new Vector3(x, -r * (float)Math.Cos(angle), r * (float)Math.Sin(angle));
            if (i < 2)
            {
                var offset = start + link - center;
                Gap[i] = (float)Math.Sqrt(offset.Y * offset.Y + offset.Z * offset.Z) - profile.radiusM[i];
            }
            return link;
        }

        internal void Step(float dt, Vector3 knot, Quaternion chest)
        {
            if (dt <= 0) return;
            var before = Tip;
            int steps = (int)Math.Ceiling(Math.Min(dt, .25f) * 120);
            float h = Math.Min(dt, .25f) / steps;
            var travel = (knot - anchor) / dt;
            float blend = 1 - (float)Math.Exp(-h / profile.velocityTauSec);
            for (int n = 1; n <= steps; n++)
            {
                var pose = Quaternion.Slerp(frame, chest, (float)n / steps);
                var inverse = Quaternion.Conjugate(pose);
                var impulse = (travel - velocity) * blend;
                velocity += impulse;
                Tip = Vector3.Zero;
                for (int i = 0; i < 4; i++)
                {
                    var old = Direction[i];
                    // Integrate world gravity and a fraction of the change in
                    // knot velocity. Projecting after each step removes stretch.
                    var force = (-9.81f * h * Vector3.UnitY - profile.impulseRatio * impulse) / profile.pendulumM[i];
                    var predicted = old + h * (rate[i] * (1 - profile.dragPerSec * h) + force);
                    var direction = predicted.LengthSquared() > 0 ? Vector3.Normalize(predicted) : old;
                    var link = Project(i, Tip, Vector3.Transform(direction, inverse));
                    Tip += link;
                    var next = Vector3.Transform(link / length[i], pose);
                    var slope = (next - old) / Math.Max(h, .0001f);
                    rate[i] = slope / Math.Max(1, slope.Length() / profile.speedLimitPerSec);
                    Direction[i] = next;
                }
            }
            Speed = Vector3.Distance(Tip, before) / dt;
            anchor = knot;
            frame = chest;
        }
    }
}
