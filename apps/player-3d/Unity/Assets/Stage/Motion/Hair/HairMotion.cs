using System;
using System.Numerics;
using RiggingLab.Stage3D.Format;

namespace RiggingLab.Stage3D.Motion
{
    // World metres, +Z toward the face. The profile arrays use the first three enum values in order.
    internal enum HairKind { Fall, Lock, Flick, Bangs }

    // A moving suspension point and a free mass under world gravity. The velocity
    // belongs to the mass, so stopping the support does not stop the swing.
    internal sealed class HairPendulum
    {
        readonly float radius, drag;
        Vector3 relative, velocity, pivot;

        internal HairPendulum(Vector3 root, float radius, float damping)
        {
            pivot = root;
            this.radius = radius;
            relative = -Vector3.UnitY * radius;
            drag = 2 * damping * (float)Math.Sqrt(9.81f / radius);
        }

        internal Vector3 Step(Vector3 root, float dt)
        {
            int steps = Math.Max(1, (int)Math.Ceiling(dt * 180));
            float h = dt / steps;
            var travel = (root - pivot) / steps;
            var supportSpeed = travel / Math.Max(.0001f, h);
            float keep = (float)Math.Exp(-drag * h);
            for (int i = 0; i < steps; i++)
            {
                velocity = keep * velocity - Vector3.UnitY * (9.81f * h);
                var line = relative + velocity * h - travel;
                var normal = line.LengthSquared() > 1e-10f ? Vector3.Normalize(line) : -Vector3.UnitY;
                relative = radius * normal;
                // Tension cancels only the radial component relative to the moving pivot.
                velocity -= normal * Vector3.Dot(velocity - supportSpeed, normal);
            }
            pivot = root;
            return relative + Vector3.UnitY * radius;
        }
    }

    internal sealed class HairMotion
    {
        readonly HairKind kind;
        readonly StageHairProfile profile;
        readonly HairPendulum end, middle;
        internal HairKind Kind => kind;
        readonly Vector3[] rest, spring, velocity;
        readonly float[] length;
        internal readonly Vector3[] Points;
        internal readonly Quaternion[] Frames;
        internal int Contacts { get; private set; }
        internal float Lag { get; private set; }
        internal Vector3 Tip => Points[length.Length];

        internal HairMotion(HairKind kind, Vector3[] points, StageHairProfile profile)
        {
            this.kind = kind;
            this.profile = profile;
            rest = points;
            Points = (Vector3[])points.Clone();
            if (kind == HairKind.Bangs)
            {
                spring = (Vector3[])points.Clone();
                velocity = new Vector3[points.Length];
            }
            length = new float[points.Length - 1];
            Frames = new Quaternion[length.Length];
            float total = 0;
            for (int i = 0; i < length.Length; i++)
            {
                length[i] = Vector3.Distance(points[i], points[i + 1]);
                total += length[i];
            }
            if (kind != HairKind.Bangs)
            {
                // Approximate a distributed lock by its equivalent pendulum length
                // and a shorter, more strongly damped mode for the upper bend.
                end = new HairPendulum(points[0], total * profile.endLengthRatio, profile.endDamping[(int)kind]);
                middle = new HairPendulum(points[0], total * profile.middleLengthRatio, profile.middleDamping);
            }
        }

        static float Saturate(float x) => Math.Max(0, Math.Min(1, x));

        // Bangs use the exact damped oscillator response to a constant target.
        Vector3 FollowBangs(int i, Vector3 goal, float dt)
        {
            float omega = profile.bangsOmega;
            float decay = profile.bangsDamping * omega;
            float w = (float)Math.Sqrt(omega * omega - decay * decay);
            float envelope = (float)Math.Exp(-decay * dt);
            float c = envelope * (float)Math.Cos(w * dt);
            float s = envelope * (float)Math.Sin(w * dt) / w;
            var x = spring[i] - goal;
            var v = velocity[i];
            spring[i] = goal + (c + decay * s) * x + s * v;
            velocity[i] = (c - decay * s) * v - omega * omega * s * x;
            var offset = profile.bangsInertia * (spring[i] - goal);
            return offset * Math.Min(1, profile.bangsLimitM / Math.Max(.000001f, offset.Length()));
        }

        // The front and back locks must remain on opposite sides of the shirt,
        // including when the head moves through a shoulder in a single step.
        // Height and depth here are relative to the chest joint, not the camera.
        Vector3 Constrain(Vector3 start, Vector3 link, float len, Vector3 chest,
                          Quaternion torso, out bool contact)
        {
            contact = false;
            if (kind == HairKind.Bangs) return link;
            var local = Quaternion.Conjugate(torso);
            var p = Vector3.Transform(start - chest, local);
            var d = Vector3.Transform(link, local);
            for (int pass = 0; pass < 2; pass++)
            {
                float y = p.Y + d.Y;
                float z = p.Z + d.Z;
                float depth;
                if (kind == HairKind.Fall)
                {
                    // Upper back plane, extending behind the relaxed sleeves.
                    float back = profile.backZM + profile.backSlope * Math.Max(profile.backMinDeltaYM, y - profile.backYM);
                    depth = Math.Min(z, back);
                }
                else if (kind == HairKind.Lock)
                {
                    // Rounded shoulder leading into the fuller front of the blouse.
                    float front = profile.frontZM + profile.frontRiseM * Saturate((profile.frontYM - y) / profile.frontSpanM)
                                      - profile.waistInsetM * Saturate((profile.waistYM - y) / profile.waistSpanM);
                    depth = Math.Max(z, front);
                }
                else
                {
                    // The outward flicks clear the top of the shoulder laterally.
                    // Round the squared radius before subtracting the height term.
                    float radiusSquared = (float)(profile.shoulderRadiusM * profile.shoulderRadiusM);
                    float outside = profile.shoulderXM + (float)Math.Sqrt(Math.Max(0,
                        radiusSquared - (y - profile.shoulderYM) * (y - profile.shoulderYM)));
                    if (Math.Abs(p.X + d.X) >= outside || y > profile.shoulderTopM) break;
                    float side = Math.Sign(rest[0].X);
                    d = SetDepth(new Vector3(d.Z, d.Y, d.X), side * outside - p.X, len);
                    d = new Vector3(d.Z, d.Y, d.X);
                    contact = true;
                    continue;
                }
                if (depth == z) break;
                contact = true;
                d = SetDepth(d, depth - p.Z, len);
            }
            return contact ? Vector3.Transform(d, torso) : link;
        }

        // Move along a sphere about the previous joint. A root inside the proxy
        // may need more than one link to clear it, so retain a downward tangent.
        Vector3 SetDepth(Vector3 d, float z, float len)
        {
            z = Math.Max(-profile.depthRatio * len, Math.Min(profile.depthRatio * len, z));
            float scale = (float)Math.Sqrt((len * len - z * z) / Math.Max(1e-12f, d.X * d.X + d.Y * d.Y));
            return new Vector3(d.X * scale, d.Y * scale, z);
        }

        internal void Step(float dt, Vector3 root, Quaternion head, Vector3 chest, Quaternion torso)
        {
            Contacts = 0;
            var goal = Points[0] = root;
            Vector3 swing = default, bend = default;
            if (end != null)
            {
                float limit = profile.swingLimitM[(int)kind];
                var response = new Vector3(profile.response[0], profile.response[1], profile.response[2]);
                swing = Limit(end.Step(root, dt) * response, limit);
                bend = Limit(middle.Step(root, dt) * response, limit * profile.bendLimitRatio);
            }
            // The fringe shares the side strands' hang frame, then follows the head fully.
            var hangKind = kind == HairKind.Bangs ? HairKind.Flick : kind;
            var hang = Quaternion.Slerp(torso, Quaternion.Identity, profile.hang[(int)hangKind]);
            for (int i = 0; i < length.Length; i++)
            {
                float t = (i + 1f) / length.Length;
                float follow = kind == HairKind.Bangs ? 1 :
                               profile.headFollow[(int)kind] - profile.headFalloff[(int)kind] * t;
                var frame = Frames[i] = Quaternion.Slerp(hang, head, follow);
                var link = Vector3.Transform(rest[i + 1] - rest[i], frame);
                goal += Constrain(goal, link, length[i], chest, torso, out bool guided);
                var offset = end == null ? FollowBangs(i + 1, goal, dt) :
                    t * t * swing + (profile.bendGain * t * (1 - t)) * bend;
                var target = goal + offset;
                var delta = target - Points[i];
                var direction = delta.LengthSquared() < 1e-10f ? link : Vector3.Normalize(delta) * length[i];
                Points[i + 1] = Points[i] + Constrain(Points[i], direction, length[i], chest, torso, out bool hit);
                if (guided || hit) Contacts++;
            }
            Lag = Vector3.Distance(goal, Tip);
        }

        static Vector3 Limit(Vector3 v, float limit) =>
            v / (float)Math.Sqrt(1 + v.LengthSquared() / (limit * limit));
    }
}
