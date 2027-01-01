// Minimal storage for checking writes and restores. No transform hierarchy or skinning.
using System;
using System.Collections.Generic;
using RiggingLab.Stage3D.Format;
using Q = System.Numerics.Quaternion;

namespace UnityEngine
{
    public readonly struct Vector2
    {
        public readonly float x, y;
        public Vector2(float x, float y) { this.x = x; this.y = y; }
    }

    public readonly struct Vector3
    {
        public readonly float x, y, z;
        public Vector3(float x, float y, float z) { this.x = x; this.y = y; this.z = z; }
        public static Vector3 operator +(Vector3 a, Vector3 b) => new Vector3(a.x + b.x, a.y + b.y, a.z + b.z);
        public static Vector3 operator -(Vector3 a, Vector3 b) => new Vector3(a.x - b.x, a.y - b.y, a.z - b.z);
        public static Vector3 operator *(Vector3 a, float b) => new Vector3(a.x * b, a.y * b, a.z * b);
    }

    public static class Mathf
    {
        public static float DeltaAngle(float a, float b) => (float)Math.IEEERemainder(b - a, 360);
        public static float Max(float a, float b) => Math.Max(a, b);
        public static float Clamp01(float value) => Math.Clamp(value, 0, 1);
    }

    public readonly struct Quaternion
    {
        readonly Q q;
        public Quaternion(float x, float y, float z, float w) => q = new Q(x, y, z, w);
        Quaternion(Q q) { this.q = q; }
        public static Quaternion Euler(float x, float y, float z)
        {
            const float d = (float)(Math.PI / 180);
            return new Quaternion(Q.CreateFromYawPitchRoll(y * d, x * d, z * d));
        }
        public static Quaternion Inverse(Quaternion v) => new Quaternion(Q.Inverse(v.q));
        public static Quaternion operator *(Quaternion a, Quaternion b) => new Quaternion(a.q * b.q);
    }

    public sealed class Transform
    {
        public Transform parent;
        public Vector3 localPosition;
        public Quaternion localRotation = Quaternion.Euler(0, 0, 0);
        public Vector3 position { get => localPosition; set => localPosition = value; }
        public Quaternion rotation { get => localRotation; set => localRotation = value; }
    }

    public sealed class SkinnedMeshRenderer
    {
        readonly Dictionary<int, float> values = new Dictionary<int, float>();
        public float GetBlendShapeWeight(int i) => values[i];
        public void SetBlendShapeWeight(int i, float weight) => values[i] = weight;
    }
}

namespace RiggingLab.Stage3D.Input
{
    public readonly struct StageHandFrame { }
}

namespace RiggingLab.Stage3D.Motion
{
    // This CPU fixture only drives face input. Hand tests use Unity's real transform hierarchy.
    internal sealed class HandMotion
    {
        internal HandMotion(StageBindings bindings) { }
        internal void RestoreBase() { }
        internal void Observe(Input.StageHandFrame frame) { }
        internal void Apply(Input.StageHandFrame frame, float dt) { }
    }

    // This fixture exercises the version 1 rig only.
    internal sealed class SwingDriver
    {
        internal SwingDriver(StageBindings bindings, StageSwing[] swings) => throw new NotSupportedException();
        internal void Apply(float dt) => throw new NotSupportedException();
    }

    // Only record ordering and elapsed time. Hair and tie solvers have their own CPU tests.
    internal sealed class HairDriver
    {
        internal double Seconds;
        internal HairDriver(StageBindings bindings, StageHairProfile profile) { }
        internal void Apply(float dt) { Seconds += dt; }
    }

    internal sealed class TieDriver
    {
        internal double Seconds;
        internal TieDriver(StageBindings bindings, StageTieProfile profile) { }
        internal void Apply(float dt) { Seconds += dt; }
    }
}
