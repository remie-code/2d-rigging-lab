using System;
using System.Numerics;

// Remie17Knot in metres. Positions relative to Tie01, +Z out of the shirt.
// Solve from the knot down so lower contacts cannot pull the upper blade.
internal sealed class TieMotion
{
    // Effective pendulum lengths grow towards the tip. These set the time
    // response only. Each physical link retains its actual rig length.
    static readonly float[] Pendulum = { .08f, .13f, .18f, .23f };
    static readonly float[] Radius = { .151f, .154f };
    readonly float[] length = new float[4];
    readonly Vector3[] rate = new Vector3[4];
    internal readonly Vector3[] Direction = new Vector3[4];
    internal readonly float[] Gap = new float[2];
    internal Vector3 Tip { get; private set; }
    internal float Speed { get; private set; }

    readonly Vector3 center;
    Vector3 anchor, velocity;
    Quaternion frame = Quaternion.Identity;

    public TieMotion(Vector3 knot, Vector3 chestCenter, Vector3[] links)
    {
        anchor = knot;
        center = chestCenter - knot;
        for (int i = 0; i < 4; i++)
        {
            length[i] = links[i].Length();
            Direction[i] = links[i] / length[i];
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
        float x = length[i] * Clamp(direction.X, i < 2 ? .173648f : .275637f); // sin(10°, 16°)
        float r = (float)Math.Sqrt(length[i] * length[i] - x * x);
        float angle = Clamp((float)Math.Atan2(direction.Z, -direction.Y), 1.41f);
        if (i < 2)
        {
            var d = start - center;
            float square = d.Y * d.Y + d.Z * d.Z;
            float sine = (Radius[i] * Radius[i] - square - r * r) / (2 * r * (float)Math.Sqrt(square));
            float contact = (float)Math.Atan2(d.Y, d.Z) + Asin(sine);
            angle = Math.Max(angle, contact);
        }
        else
        {
            // Standing waist envelope in chest space. No leg or seated pose
            // is animated by Wave 2. Do not impose this floor on the top.
            float front = i == 2 ? .046f : .036f;
            angle = Math.Max(angle, Asin((front - start.Z) / r));
        }
        var link = new Vector3(x, -r * (float)Math.Cos(angle), r * (float)Math.Sin(angle));
        if (i < 2)
        {
            var offset = start + link - center;
            Gap[i] = (float)Math.Sqrt(offset.Y * offset.Y + offset.Z * offset.Z) - Radius[i];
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
        float blend = 1 - (float)Math.Exp(-h / .045f);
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
                var force = (-9.81f * h * Vector3.UnitY - .34f * impulse) / Pendulum[i];
                var predicted = old + h * (rate[i] * (1 - 6.8f * h) + force);
                var link = Project(i, Tip, Vector3.Transform(Vector3.Normalize(predicted), inverse));
                Tip += link;
                var next = Vector3.Transform(link / length[i], pose);
                var slope = (next - old) / Math.Max(h, .0001f);
                rate[i] = slope / Math.Max(1, slope.Length() / 5);
                Direction[i] = next;
            }
        }
        Speed = Vector3.Distance(Tip, before) / dt;
        anchor = knot;
        frame = chest;
    }
}
