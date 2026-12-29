using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Format;

namespace RiggingLab.Stage3D.Input
{
    public readonly struct HandPoint
    {
        public readonly double X, Y, Score;

        internal HandPoint(double x, double y, double score)
        {
            X = x;
            Y = y;
            Score = score;
        }
    }

    public sealed class HandSide
    {
        public readonly bool Held;
        public readonly long? LastDetectedUs;
        public readonly IReadOnlyList<HandPoint?> Arm, Hand;

        internal HandSide(bool held, long? lastDetectedUs, HandPoint?[] arm, HandPoint?[] hand)
        {
            Held = held;
            LastDetectedUs = lastDetectedUs;
            Arm = Array.AsReadOnly(arm);
            Hand = Array.AsReadOnly(hand);
        }
    }

    // Unmirrored pixels, anatomical sides. CaptureUs belongs to the observation producer.
    public sealed class StageHandObservation
    {
        public readonly long Generation, Seq, CaptureUs, AgeUs;
        public readonly int Width, Height;
        public readonly HandSide Left, Right;

        static InvalidDataException Invalid() => new InvalidDataException("Invalid hand observation");

        internal static long Integer(JToken value, long min, long max = 9007199254740991L)
        {
            if (value?.Type != JTokenType.Integer) throw Invalid();
            double n = Number(value);
            if (n < min || n > max) throw Invalid();
            return (long)n;
        }

        static double Number(JToken value)
        {
            if (value?.Type != JTokenType.Float && value?.Type != JTokenType.Integer) throw Invalid();
            double n = (double)value;
            if (double.IsInfinity(n) || double.IsNaN(n)) throw Invalid();
            return n;
        }

        static HandPoint?[] Points(JToken value, int count, out bool any)
        {
            if (!(value is JArray array) || array.Count != count) throw Invalid();
            var points = new HandPoint?[count];
            any = false;
            for (int i = 0; i < count; i++)
            {
                if (array[i].Type == JTokenType.Null) continue;
                if (!(array[i] is JObject point) || point.Count != 3) throw Invalid();
                double score = Number(point["score"]);
                double x = Number(point["x"]), y = Number(point["y"]);
                if (score <= 0 || score > 1000000 || Math.Abs(x) > 1000000 || Math.Abs(y) > 1000000)
                    throw Invalid();
                points[i] = new HandPoint(x, y, score);
                any = true;
            }
            return points;
        }

        HandSide Side(JToken value)
        {
            if (!(value is JObject side) || side.Count != 4 || side["held"]?.Type != JTokenType.Boolean)
                throw Invalid();
            bool held = (bool)side["held"];
            var arm = Points(side["arm"], 3, out _);
            var hand = Points(side["hand"], 21, out bool any);
            var stamp = side["lastDetectedUs"];
            long? detected = stamp?.Type == JTokenType.Null ? (long?)null : Integer(stamp, 0, CaptureUs);
            if (held)
            {
                if (!any || !(detected < CaptureUs)) throw Invalid();
            }
            else if (detected != (any ? (long?)CaptureUs : null)) throw Invalid();
            return new HandSide(held, detected, arm, hand);
        }

        internal StageHandObservation(JObject data, long? arrivalUs = null)
        {
            if (data == null || data.Count != 9) throw Invalid();
            Integer(data["version"], 1, 1);
            Generation = Integer(data["generation"], 1);
            Seq = Integer(data["seq"], 1);
            CaptureUs = Integer(data["captureUs"], 0);
            AgeUs = Integer(data["ageUs"], 0);
            if (arrivalUs.HasValue)
            {
                if (CaptureUs > arrivalUs.Value) throw Invalid();
                AgeUs = Math.Max(AgeUs, arrivalUs.Value - CaptureUs);
            }
            Width = (int)Integer(data["width"], 1, 16384);
            Height = (int)Integer(data["height"], 1, 16384);
            Left = Side(data["left"]);
            Right = Side(data["right"]);
        }

        public static StageHandObservation Decode(byte[] bytes)
        {
            if (bytes == null || bytes.Length > 16 * 1024) throw Invalid();
            try { return new StageHandObservation(StageJson.ReadObject(new UTF8Encoding(false, true).GetString(bytes))); }
            // Never propagate diagnostics containing the original JSON or token values.
            catch (Exception e) when (e is DecoderFallbackException || e is InvalidDataException)
            {
                throw Invalid();
            }
        }
    }

    public enum HandInputState { Waiting, Fresh, Stale, Stopped }

    public readonly struct StageHandFrame
    {
        public readonly HandInputState State;
        public readonly StageHandObservation Observation;
        public readonly bool IsNewSample, MotionMirror;
        public readonly double AgeMs;

        internal StageHandFrame(HandInputState state, StageHandObservation observation, bool isNew, bool mirror, double age)
        {
            State = state;
            Observation = observation;
            IsNewSample = isNew;
            MotionMirror = mirror;
            AgeMs = age;
        }
    }

    public sealed class StageHandInbox
    {
        readonly object gate = new object();
        StageHandObservation latest;
        long generation;
        bool pending, mirror;
        double received;

        static void CheckClock(double ms)
        {
            if (!(ms >= 0 && ms <= double.MaxValue)) throw new InvalidDataException("Invalid hand clock");
        }

        // Payload after the transport envelope has been removed. Keep only the newest sample.
        public bool Accept(JObject payload, double receivedMs)
        {
            CheckClock(receivedMs);
            if (payload == null || payload.Count != 2 || payload["motionMirror"]?.Type != JTokenType.Boolean)
                throw new InvalidDataException("Invalid hand payload");
            return Accept(new StageHandObservation(payload["observation"] as JObject), (bool)payload["motionMirror"], receivedMs);
        }

        internal bool Accept(StageHandObservation sample, bool nextMirror, double receivedMs)
        {
            lock (gate)
            {
                if (sample.Generation < generation) return false;
                if (sample.Generation == generation &&
                    (latest == null || sample.Seq <= latest.Seq || sample.CaptureUs < latest.CaptureUs ||
                    nextMirror != mirror)) return false;
                latest = sample;
                generation = sample.Generation;
                received = receivedMs;
                mirror = nextMirror;
                pending = true;
                return true;
            }
        }

        public void Stop(JObject payload)
        {
            if (payload == null || payload.Count != 1) throw new InvalidDataException("Invalid hand stop");
            Stop(StageHandObservation.Integer(payload["generation"], 1));
        }

        internal void Stop(long stopped)
        {
            lock (gate)
            {
                if (stopped < generation) return;
                generation = stopped;
                latest = null;
                pending = mirror = false;
            }
        }

        public StageHandFrame Read(double nowMs)
        {
            CheckClock(nowMs);
            lock (gate)
            {
                if (latest == null)
                    return new StageHandFrame(generation == 0 ? HandInputState.Waiting : HandInputState.Stopped,
                        null, false, false, 0);
                // Sender and receiver clocks may have different origins.
                double age = latest.AgeUs / 1000d + Math.Max(0, nowMs - received);
                bool fresh = age <= 120;
                var frame = new StageHandFrame(fresh ? HandInputState.Fresh : HandInputState.Stale,
                    latest, pending && fresh, mirror, age);
                pending = false;
                return frame;
            }
        }
    }
}
