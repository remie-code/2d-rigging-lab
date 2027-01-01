// Rigid, unit-scale hierarchy for running the production clip reader and
// body solver on Mono without a Unity process, rendering or native methods.
using System;
using System.Collections.Generic;
using UnityEngine;
using V = System.Numerics.Vector3;
using Q = System.Numerics.Quaternion;

namespace UnityEngine
{
    public struct Vector2 { public Vector2(float x, float y) { } }
    public readonly struct Vector3
    {
        internal readonly V v;
        internal Vector3(V v) => this.v = v;
        public Vector3(float x, float y, float z) => v = new V(x, y, z);
        public float y => v.Y;
        public float magnitude => v.Length();
        public float sqrMagnitude => v.LengthSquared();
        public Vector3 normalized => magnitude > 1e-5f ? new Vector3(V.Normalize(v)) : default;
        public static Vector3 up => new Vector3(V.UnitY);
        public static Vector3 forward => new Vector3(V.UnitZ);
        public static Vector3 operator +(Vector3 a, Vector3 b) => new Vector3(a.v + b.v);
        public static Vector3 operator -(Vector3 a, Vector3 b) => new Vector3(a.v - b.v);
        public static Vector3 operator *(Vector3 a, float scale) => new Vector3(a.v * scale);
        public static float Dot(Vector3 a, Vector3 b) => V.Dot(a.v, b.v);
        public static float Distance(Vector3 a, Vector3 b) => V.Distance(a.v, b.v);
        public static Vector3 Lerp(Vector3 a, Vector3 b, float t) => new Vector3(V.Lerp(a.v, b.v, t));
        public static Vector3 ProjectOnPlane(Vector3 a, Vector3 n) => a - n * (Dot(a, n) / n.sqrMagnitude);
    }

    public readonly struct Quaternion
    {
        internal readonly Q q;
        Quaternion(Q q) => this.q = Q.Normalize(q);
        public Quaternion(float x, float y, float z, float w) => q = new Q(x, y, z, w);
        public static Quaternion identity => new Quaternion(Q.Identity);
        public static Quaternion Inverse(Quaternion v) => new Quaternion(Q.Inverse(v.q));
        public static Quaternion operator *(Quaternion a, Quaternion b) => new Quaternion(a.q * b.q);
        public static Vector3 operator *(Quaternion a, Vector3 b) => new Vector3(V.Transform(b.v, a.q));
        public static Quaternion Euler(float x, float y, float z)
        {
            const float d = (float)(Math.PI / 180);
            return new Quaternion(Q.CreateFromYawPitchRoll(y * d, x * d, z * d));
        }
        public static Quaternion Slerp(Quaternion a, Quaternion b, float t) => new Quaternion(Q.Slerp(a.q, b.q, t));
        public static float Angle(Quaternion a, Quaternion b) =>
            (float)(Math.Acos(Math.Min(1, Math.Abs(Q.Dot(a.q, b.q)))) * 360 / Math.PI);
        public static Quaternion FromToRotation(Vector3 a, Vector3 b)
        {
            V start = a.normalized.v, end = b.normalized.v;
            float w = 1 + V.Dot(start, end);
            return w > 1e-6f ? new Quaternion(new Q(V.Cross(start, end), w))
                : new Quaternion(new Q(V.Cross(start, Math.Abs(start.Y) < .9f ? V.UnitY : V.UnitX), 0));
        }
    }

    public static class Mathf
    {
        public static float Abs(float x) => Math.Abs(x);
        public static float Max(float x, float y) => Math.Max(x, y);
        public static float Sqrt(float x) => (float)Math.Sqrt(x);
        public static float Lerp(float a, float b, float t) => a + (b - a) * t;
        public static float Clamp(float x, float a, float b) => Math.Min(b, Math.Max(a, x));
        public static float Clamp01(float x) => Clamp(x, 0, 1);
    }

    public sealed class SkinnedMeshRenderer { }
    public sealed class Transform
    {
        public Transform parent;
        public Vector3 localPosition;
        public Quaternion localRotation = Quaternion.identity;
        public Vector3 position
        {
            get => parent == null ? localPosition : parent.position + parent.rotation * localPosition;
            set => localPosition = parent == null ? value : Quaternion.Inverse(parent.rotation) * (value - parent.position);
        }
        public Quaternion rotation
        {
            get => parent == null ? localRotation : parent.rotation * localRotation;
            set => localRotation = parent == null ? value : Quaternion.Inverse(parent.rotation) * value;
        }
    }
}

namespace RiggingLab.Stage3D.Format
{
    public static class StageFormat
    {
        public static IEnumerable<string> FingerRoles
        {
            get
            {
                foreach (string side in new[] { ".L", ".R" })
                foreach (string digit in new[] { "Thumb", "Index", "Middle", "Ring", "Little" })
                for (int i = 1; i <= 3; ++i) yield return digit + i + side;
            }
        }
    }
    public sealed class StageCalibrationBindings
    {
        public StageCalibration Calibration = new StageCalibration();
        public readonly Dictionary<string, Transform> Legs = new Dictionary<string, Transform>();
        public bool HasPlantedFeet => Legs.Count == 4;
        public bool HasChinRight => Calibration.contacts.chinRight != null;
    }
    public sealed class StageCalibration
    {
        public float heightM;
        public StageRestRotation[] rest;
        public StageContacts contacts = new StageContacts();
    }
    public sealed class StageRestRotation { public string role; public float[] rotation; }
    public sealed class StageContacts { public StageChinContact chinRight; }
    public sealed class StageChinContact { public float[] headPointM, handPointM, wristRotation, elbowDirection; }
}
