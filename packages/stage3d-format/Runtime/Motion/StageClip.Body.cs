using System;
using UnityEngine;

namespace RiggingLab.Stage3D.Format
{
    public sealed partial class StageClip
    {
        // Return deltas. The player applies these to the calibrated rest pose in hierarchy order.
        public Quaternion Rotation(string role, double timeMs) => rotations.TryGetValue(role, out var track)
            ? track.Rotation(timeMs) : new Quaternion(0, 0, 0, 1);

        public Quaternion Finger(string role, double timeMs) => fingers.TryGetValue(role, out var track)
            ? track.Rotation(timeMs) : new Quaternion(0, 0, 0, 1);

        // Dimensionless, in multiples of the performer's standing height.
        public Vector3 Hips(double timeMs) => tracks.TryGetValue("position.Hips", out var track)
            ? track.Position(timeMs) : default;

        public Vector2 Gaze(double timeMs) => tracks.TryGetValue("gaze.xy", out var track)
            ? track.Gaze(timeMs) : default;

        sealed partial class Track
        {
            internal Vector3 Position(double time)
            {
                var (a, b, t) = Segment(time);
                return new Vector3(Mix(a[0], b[0], t), Mix(a[1], b[1], t), Mix(a[2], b[2], t));
            }

            internal Vector2 Gaze(double time)
            {
                var (a, b, t) = Segment(time);
                return new Vector2(Mix(a[0], b[0], t), Mix(a[1], b[1], t));
            }

            internal Quaternion Rotation(double time)
            {
                var (a, b, t) = Segment(time);
                if (t == 0) return new Quaternion(a[0], a[1], a[2], a[3]);
                // The loader already chose the shortest arc. Use the linear limit near zero angle.
                double dot = Dot(a, b);
                double start = 1 - t, end = t;
                if (dot < .999999)
                {
                    double angle = Math.Acos(dot);
                    double denominator = Math.Sin(angle);
                    start = Math.Sin(start * angle) / denominator;
                    end = Math.Sin(end * angle) / denominator;
                }
                double x = start * a[0] + end * b[0], y = start * a[1] + end * b[1];
                double z = start * a[2] + end * b[2], w = start * a[3] + end * b[3];
                double length = Math.Sqrt(x * x + y * y + z * z + w * w);
                return new Quaternion((float)(x / length), (float)(y / length), (float)(z / length), (float)(w / length));
            }
        }
    }
}
