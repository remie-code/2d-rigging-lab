using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using Newtonsoft.Json.Linq;

namespace RiggingLab.Stage3D.Format
{
    // One validated performance. The renderer never has to parse JSON or scan the key list per frame.
    public sealed partial class StageClip
    {
        public readonly string Id, Kind;
        public readonly double DurationMs, CueMs, HoldMs, ReleaseMs;
        public readonly double HipsMs, TrunkMs, NeckMs, HeadMs, FaceMs, FingersMs;
        readonly Dictionary<string, Track> tracks = new Dictionary<string, Track>();
        readonly Dictionary<string, Track> face = new Dictionary<string, Track>();
        readonly Dictionary<string, Track> rotations = new Dictionary<string, Track>();
        readonly Dictionary<string, Track> fingers = new Dictionary<string, Track>();
        static readonly Regex RotationTarget = new Regex(@"\Arotation\.(Hips|Spine|Chest|Neck|Head|(Shoulder|UpperArm|LowerArm|Hand)\.[LR])\z");
        static readonly HashSet<string> Fingers = new HashSet<string>(StageFormat.FingerRoles.Select(r => "finger." + r));
        internal static readonly string[] FaceRoles = { "Blink", "EyeSmile", "Wink.L", "Wink.R", "MouthSmile", "Startled", "WrySmile" };

        public bool HasTarget(string target) => tracks.ContainsKey(target);
        public float Face(string role, double timeMs) => face.TryGetValue(role, out var curve) ? curve.Sample(timeMs) : 0;
        public float GazeWeight(double timeMs) => tracks.TryGetValue("gaze.weight", out var curve) ? curve.Sample(timeMs) : 0;
        public float ChinRight(double timeMs) => tracks.TryGetValue("contact.chinRight", out var curve) ? curve.Sample(timeMs) : 0;

        static void Check(bool valid, string field)
        {
            if (!valid) throw new InvalidDataException("Invalid 3D motion " + field);
        }

        static void Fields(JToken token, params string[] names) =>
            Check(token is JObject obj && obj.Properties().All(p => names.Contains(p.Name)), "fields");

        static double Number(JToken token, double min = 0, double max = double.MaxValue)
        {
            Check(token?.Type == JTokenType.Integer || token?.Type == JTokenType.Float, "number");
            double value = (double)token;
            Check(value >= min && value <= max, "range");
            return value;
        }

        static int Dimensions(string target)
        {
            if (RotationTarget.IsMatch(target) || Fingers.Contains(target)) return 4;
            if (target == "position.Hips") return 3;
            if (target == "gaze.xy") return 2;
            if (target == "gaze.weight" || target == "contact.chinRight" ||
                target.StartsWith("face.", StringComparison.Ordinal) && FaceRoles.Contains(target.Substring(5))) return 1;
            throw new InvalidDataException("Unknown 3D motion target");
        }

        sealed partial class Track
        {
            readonly double[] times;
            readonly float[][] values;

            internal Track(JArray keys, int size, double duration, bool temporary)
            {
                Check(keys != null && keys.Count > 0, "keys");
                times = new double[keys.Count];
                values = new float[keys.Count][];
                for (int i = 0; i < keys.Count; ++i)
                {
                    var key = keys[i];
                    Fields(key, "timeMs", "value");
                    times[i] = Number(key["timeMs"], 0, duration);
                    Check(i == 0 || times[i] > times[i - 1], "key order");
                    var vector = key["value"] as JArray;
                    Check(vector != null && vector.Count == size, "key dimensions");
                    values[i] = new float[size];
                    double norm = 0;
                    for (int axis = 0; axis < size; ++axis)
                    {
                        double value = Number(vector[axis], size == 1 ? 0 : size == 2 ? -1 : -float.MaxValue,
                            size <= 2 ? 1 : float.MaxValue);
                        if (temporary && (i == 0 || i == keys.Count - 1))
                            Check(axis == 3 ? Math.Abs(value) == 1 : value == 0, "gesture endpoint");
                        norm += value * value;
                        values[i][axis] = (float)value;
                    }
                    if (size == 4)
                    {
                        Check(Math.Abs(norm - 1) <= 1e-4, "quaternion");
                        // Put successive keys on the same hemisphere, including exact key samples.
                        double scale = (i > 0 && Dot(values[i - 1], values[i]) < 0 ? -1 : 1) / Math.Sqrt(norm);
                        for (int axis = 0; axis < 4; axis++) values[i][axis] = (float)(values[i][axis] * scale);
                    }
                }
            }

            static double Dot(float[] a, float[] b) =>
                (double)a[0] * b[0] + (double)a[1] * b[1] + (double)a[2] * b[2] + (double)a[3] * b[3];

            // Scalars, vectors and rotations share identical time and endpoint semantics.
            (float[] a, float[] b, double t) Segment(double time)
            {
                int index = Array.BinarySearch(times, time);
                if (index >= 0) return (values[index], values[index], 0);
                int end = ~index;
                if (end == 0) return (values[0], values[0], 0);
                if (end == times.Length) return (values[end - 1], values[end - 1], 0);
                double t = (time - times[end - 1]) / (times[end] - times[end - 1]);
                return (values[end - 1], values[end], t);
            }

            static float Mix(float a, float b, double t) => (float)((1 - t) * a + t * b);

            internal float Sample(double time)
            {
                var (a, b, t) = Segment(time);
                return Mix(a[0], b[0], t);
            }
        }

        static readonly Dictionary<string, string[]> Context = new Dictionary<string, string[]> {
            { "attention", new[] { "game", "partner", "viewers", "none" } },
            { "focus", new[] { "focused", "normal", "relaxed" } },
            { "participation", new[] { "listening", "speaking", "neither" } }
        };

        static void CheckNeutral(JObject clip)
        {
            Check(clip["description"]?.Type == JTokenType.String && !string.IsNullOrWhiteSpace((string)clip["description"])
                && ((string)clip["description"]).Length <= 1000, "description");
            Number(clip["weight"], 0, 1e6);
            double cooldown = Number(clip["cooldownMs"], 0, 9007199254740991d);
            Check(Math.Truncate(cooldown) == cooldown, "cooldown");
            foreach (var name in new[] { "when", "multipliers" })
            {
                if (clip[name] == null) continue;
                var conditions = clip[name] as JObject;
                Check(conditions != null && conditions.Count > 0, name);
                foreach (var property in conditions.Properties())
                {
                    Check(Context.TryGetValue(property.Name, out var allowed), name);
                    if (name == "when")
                    {
                        var list = property.Value as JArray;
                        var seen = new HashSet<string>();
                        Check(list != null && list.Count > 0 && list.All(v => v.Type == JTokenType.String &&
                            allowed.Contains((string)v) && seen.Add((string)v)), name);
                    }
                    else
                    {
                        var weights = property.Value as JObject;
                        Check(weights != null && weights.Count > 0, name);
                        foreach (var weight in weights.Properties())
                        {
                            Check(allowed.Contains(weight.Name), name);
                            Number(weight.Value, 0, 1e6);
                        }
                    }
                }
            }
        }

        internal StageClip(JObject clip, string id, bool neutral, Func<string, bool> supports)
        {
            string fields = "version id kind durationMs entry tracks optionalTargets";
            if (neutral) fields += " description weight cooldownMs when multipliers";
            Fields(clip, fields.Split(' '));
            Check(Number(clip["version"]) == 1 && clip["id"]?.Type == JTokenType.String &&
                (string)clip["id"] == id && clip["kind"]?.Type == JTokenType.String, "identity");
            Id = id;
            Kind = (string)clip["kind"];
            Check(neutral ? Kind == "temporary" || Kind == "sustained" : Kind == "speech", "kind");
            if (neutral) CheckNeutral(clip);
            DurationMs = Number(clip["durationMs"], double.Epsilon);
            var entry = clip["entry"];
            Fields(entry, "cueMs", "holdMs", "hipsMs", "trunkMs", "neckMs", "headMs", "faceMs", "fingersMs", "releaseMs");
            CueMs = Number(entry["cueMs"]);
            Check(CueMs < DurationMs, "cue");
            HoldMs = Number(entry["holdMs"]);
            HipsMs = Number(entry["hipsMs"], double.Epsilon);
            TrunkMs = Number(entry["trunkMs"], double.Epsilon);
            NeckMs = Number(entry["neckMs"], double.Epsilon);
            HeadMs = Number(entry["headMs"], double.Epsilon);
            FaceMs = Number(entry["faceMs"], double.Epsilon);
            FingersMs = Number(entry["fingersMs"], double.Epsilon);
            ReleaseMs = Number(entry["releaseMs"], double.Epsilon);
            var optional = new HashSet<string>();
            if (clip["optionalTargets"] != null)
            {
                Check(clip["optionalTargets"] is JArray, "optionalTargets");
                foreach (var element in clip["optionalTargets"])
                    Check(element.Type == JTokenType.String && ((string)element).StartsWith("face.", StringComparison.Ordinal) &&
                        optional.Add((string)element), "optionalTargets");
            }
            var targets = new HashSet<string>();
            Check(clip["tracks"] is JArray, "tracks");
            foreach (var item in clip["tracks"])
            {
                Fields(item, "target", "keys");
                Check(item["target"]?.Type == JTokenType.String, "target");
                string target = (string)item["target"];
                Check(targets.Add(target), "duplicate target");
                var track = new Track(item["keys"] as JArray, Dimensions(target), DurationMs, Kind == "temporary");
                if (!supports(target))
                {
                    Check(optional.Contains(target), "required capability");
                    continue;
                }
                tracks.Add(target, track);
                if (target.StartsWith("face.", StringComparison.Ordinal)) face.Add(target.Substring(5), track);
                if (target.StartsWith("rotation.", StringComparison.Ordinal)) rotations.Add(target.Substring(9), track);
                if (target.StartsWith("finger.", StringComparison.Ordinal)) fingers.Add(target.Substring(7), track);
            }
            Check(tracks.Count > 0 && optional.IsSubsetOf(targets), "playable targets");
        }
    }
}
