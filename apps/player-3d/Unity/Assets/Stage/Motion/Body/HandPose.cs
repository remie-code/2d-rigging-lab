using UnityEngine;

namespace RiggingLab.Stage3D.Motion
{
    // One continuous detection of a raised hand. Only measured samples advance
    // its filters. Rendering and short holds share the latest targets.
    internal sealed class HandPose
    {
        internal Vector3 Forward { get; private set; }
        internal Quaternion Orientation { get; private set; }
        internal readonly float[] Curls = new float[15];
        readonly float[] angles = new float[5], weights = new float[5];
        readonly float[] previous = new float[5], older = new float[5];
        float twist, cue, movingFor, openFor;
        long lastStamp = -1;
        Vector2 lastBase;

        internal float Spread(int i, float rest)
        {
            float limit = i == 0 ? 28 : 16;
            return Mathf.Clamp(Mathf.DeltaAngle(rest, angles[i]), -limit, limit) * weights[i];
        }

        internal void Observe(Vector3[] h, int palmSign, float sideSign, bool hasFingers, long stamp, Vector2 middle)
        {
            Forward = h[9].normalized;
            if (!hasFingers) return;
            float dt = lastStamp < 0 ? 0 : (stamp - lastStamp) / 1e6f;
            float size = Mathf.Max(.001f, h[9].magnitude);
            Palm(h, sideSign, size, dt);
            Thumb(h, palmSign);
            // Pixel displacement is in 1280 x 720 reference coordinates. Held
            // samples never move this anchor or shorten the measured interval.
            bool moving = dt > 0 && Vector2.Distance(middle, lastBase) > 560 * dt;
            movingFor = moving ? .12f : Mathf.Max(0, movingFor - dt);
            lastBase = middle;
            Fingers(h, sideSign, size, dt);
            lastStamp = stamp;
        }

        static float Ramp(float low, float high, float value) =>
            Mathf.SmoothStep(0, 1, Mathf.InverseLerp(low, high, value));

        void Palm(Vector3[] h, float sign, float size, float dt)
        {
            var f = Forward;
            var lateral = Vector3.Cross(Vector3.forward * -sign, f);
            float width = Vector3.Dot(h[5] - h[17], lateral) / size;
            float thumb = Vector3.Dot(h[4], lateral) / size;
            float open = Mathf.InverseLerp(.95f, 1.55f, Vector3.Dot(h[12], f) / size);
            float offset = thumb - width * Mathf.Lerp(.71f, 1.01f, open);
            float baseWidth = Vector3.Dot(h[1], lateral) / size;
            // A thumb folded across a broad palm (e.g. a V sign) gives an
            // unreliable depth cue. Prefer apparent palm width in that case.
            float broad = Ramp(.48f, .62f, width);
            float visible = Ramp(.105f, .175f, baseWidth);
            float folded = Mathf.InverseLerp(.25f, -.05f, Vector3.Dot(h[16] - h[13], f) / size);
            float extended = Mathf.InverseLerp(.18f, .56f, Vector3.Dot(h[8] - h[5], f) / size);
            float trust = (1 - broad * visible) * (1 - extended * folded * Mathf.InverseLerp(.30f, .54f, width));
            float hint = (offset + (baseWidth - width * .36f) * .8f) * trust;
            cue = lastStamp < 0 ? hint : Mathf.Lerp(cue, hint, 1 - Mathf.Exp(-dt / .068f));

            bool near = cue < -.18f && width > -.12f && (width < .56f || cue < -.36f);
            if (twist > 30 && twist < 125 && cue < -.075f && width > -.16f) near = true;
            float flat = Mathf.Lerp(.74f, .66f, open);
            float angle = 90 * (1 - Ramp(.035f, flat, Mathf.Abs(width)));
            if (near) angle = Mathf.Max(angle, 85 * trust * Mathf.InverseLerp(.13f, .50f, -cue));
            else if (width > 0 && width < .54f)
                angle = Mathf.Max(angle, 80 * Mathf.InverseLerp(.16f, .59f, cue));
            float roll = (near ? 1 : -1) * (width < 0 ? 180 - angle : angle);
            twist = lastStamp < 0 ? roll : Mathf.MoveTowardsAngle(twist, roll, dt * 550);
            Orientation = Quaternion.LookRotation(f, Quaternion.AngleAxis(-sign * twist, f) * lateral);
        }

        // Keep the existing planar thumb articulation and palm sign hysteresis.
        void Thumb(Vector3[] h, int palmSign)
        {
            var across = palmSign == 0 ? h[5] - h[17] : Vector3.Cross(Vector3.forward * palmSign, h[9]);
            var normal = Vector3.Cross(h[9], across).normalized;
            var p = h[2] - h[1];
            var q = h[3] - h[2];
            var r = h[4] - h[3];
            float bend = Mathf.Clamp01(1 - (h[4] - h[1]).magnitude /
                Mathf.Max(.0001f, p.magnitude + q.magnitude + r.magnitude));
            var projected = Vector3.ProjectOnPlane(p, normal);
            angles[0] = Vector3.SignedAngle(h[9], projected, normal);
            weights[0] = Mathf.Clamp01(1 - 2 * bend) * Mathf.Clamp01(projected.magnitude / .012f);
            for (int j = 0; j < 3; j++)
            {
                float angle = j == 0 ? Vector3.Angle(h[1], p) : j == 1 ? Vector3.Angle(p, q) : Vector3.Angle(q, r);
                Curls[j] = .55f * Mathf.Clamp(Mathf.Max(angle - 6, bend * (j == 1 ? 150 : 90)), 0, j == 1 ? 90 : 70);
            }
        }

        void Fingers(Vector3[] h, float sign, float size, float dt)
        {
            float index = Vector3.Dot(h[8] - h[5], Forward) / size;
            float middle = Vector3.Dot(h[12] - h[9], Forward) / size;
            float ring = Vector3.Dot(h[16] - h[13], Forward) / size;
            float little = Vector3.Dot(h[20] - h[17], Forward) / size;
            bool extended = index > .45f && middle > .44f && ring > .29f;
            openFor = extended ? .225f : Mathf.Max(0, openFor - dt);
            float facing = Mathf.Cos(twist * Mathf.Deg2Rad);
            float edge = Mathf.Abs(facing);
            var normal = Vector3.forward * (-sign * Mathf.Sign(facing));
            for (int i = 1; i < 5; i++)
            {
                int k = 4 * i + 1;
                var ray = h[k + 3] - h[k];
                float reach = Vector3.Dot(ray, Forward) / size;
                float full = i == 4 ? .36f : i == 3 ? .49f : .55f;
                float closed = 1 - Ramp(-.075f, full, reach);
                // A single occluded outer finger can appear curled in a profile view.
                if (i >= 3 && index > .46f && middle > .5f && (i == 4 ? ring : little) > .27f && edge < .85f)
                    closed *= .10f;
                if (openFor > 0 && movingFor > 0) closed *= .06f;

                if (lastStamp < 0) older[i] = previous[i] = closed;
                float target = Mathf.Clamp(closed, Mathf.Min(previous[i], older[i]), Mathf.Max(previous[i], older[i]));
                older[i] = previous[i];
                previous[i] = closed;
                angles[i] = Vector3.SignedAngle(Forward, ray, normal);
                weights[i] = (1 - target) * Ramp(.15f, .77f, edge);
                Curls[3*i] = Mathf.Lerp(1, 72 * target, .985f);
                Curls[3*i+1] = Mathf.Lerp(3, 88 * target, .985f);
                Curls[3*i+2] = Mathf.Lerp(1, 55 * target, .985f);
            }
        }
    }
}
