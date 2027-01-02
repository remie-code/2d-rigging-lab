using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;
using UnityEngine;

namespace RiggingLab.Stage3D.Input
{
    // One per IPC session. The reader thread publishes a single immutable snapshot.
    public sealed class StageInputInbox
    {
        const double FreshMs = 100;
        const double DisconnectMs = 250;
        readonly object gate = new object();
        StageInputSample latest;
        long highestSeq = -1;
        long lastReadSeq = -1;
        double received;
        double ageAtSend;
        double? lastTrackingMs;

        // The transport checks duplicate keys and the envelope before calling Accept.
        // Return normally to ACK even if this sequence has already been superseded.
        public void Accept(JObject message, double receivedMs)
        {
            CheckClock(receivedMs);
            var sample = StageInputParser.Parse(message, out double ageMs);
            lock (gate)
            {
                if (sample.SampleSeq <= highestSeq) return;
                highestSeq = sample.SampleSeq;
                if (latest != null && sample.ObservedMs < latest.ObservedMs) return;
                latest = sample;
                received = receivedMs;
                ageAtSend = ageMs;
            }
        }

        // Called once per render tick, using the same child clock as Accept.
        public StageInputFrame Read(double nowMs)
        {
            CheckClock(nowMs);
            lock (gate)
            {
                if (latest == null) return new StageInputFrame(StageInputState.Waiting, false, 0, null);
                bool isNew = latest.SampleSeq != lastReadSeq;
                lastReadSeq = latest.SampleSeq;
                // The receive thread may have published just after the caller sampled its clock.
                nowMs = Math.Max(nowMs, received);
                double elapsed = nowMs - received;
                StageInputState state;
                if (elapsed > DisconnectMs) state = StageInputState.Disconnected;
                else if (ageAtSend + elapsed > FreshMs) state = StageInputState.Stale;
                else if (!latest.Tracked) state = StageInputState.Untracked;
                else state = StageInputState.Tracking;

                // Only a sample still fresh when consumed can end a loss of tracking.
                if (isNew && state == StageInputState.Tracking) lastTrackingMs = received - ageAtSend;
                double missing = lastTrackingMs.HasValue ? (nowMs - lastTrackingMs.Value) / 1000 : 0;
                return new StageInputFrame(state, isNew, missing, latest, received);
            }
        }

        static void CheckClock(double ms)
        {
            if (!(ms >= 0 && ms <= double.MaxValue)) throw new InvalidDataException("Invalid input clock");
        }
    }

    internal static class StageInputParser
    {
        static readonly string[] RequiredWeights =
        {
            "jawOpen", "mouthFunnel", "mouthPucker", "mouthClose", "eyeBlink_L", "eyeBlink_R",
            "mouthSmile_L", "mouthSmile_R", "mouthStretch_L", "mouthStretch_R", "mouthLowerDown_L",
            "mouthLowerDown_R", "mouthUpperUp_L", "mouthUpperUp_R"
        };

        internal static StageInputSample Parse(JObject message, out double ageMs)
        {
            if (message == null || !(message["calibration"] is JObject calibration) || calibration.Count != 6)
                throw Invalid();
            ageMs = Milliseconds(message["ageMs"]);
            var baseline = new StageInputCalibration(Counter(calibration["revision"]), Flag(calibration["valid"]),
                Vector(calibration["headDeg"], 720), Vector(calibration["positionM"], 10),
                Vector(calibration["leftEyeDeg"], 720), Vector(calibration["rightEyeDeg"], 720));
            return new StageInputSample(Counter(message["sampleSeq"]), Milliseconds(message["observedMs"]),
                Flag(message["tracked"]), Vector(message["headDeg"], 720), Vector(message["positionM"], 10),
                Vector(message["leftEyeDeg"], 720), Vector(message["rightEyeDeg"], 720),
                Weights(message["weights"]), baseline,
                message["motionMirror"] != null && Flag(message["motionMirror"]),
                BlinkCalibration(message["blinkCalibration"]),
                message["trackedStance"] == null || Flag(message["trackedStance"]));
        }

        static StageBlinkCalibration BlinkCalibration(JToken token)
        {
            if (token == null) return StageBlinkCalibration.Default;
            if (!(token is JObject ranges) || ranges.Count != 4) throw Invalid();
            return new StageBlinkCalibration(Number(ranges["leftMin"]), Number(ranges["leftMax"]),
                Number(ranges["rightMin"]), Number(ranges["rightMax"]));
        }

        static InvalidDataException Invalid() => new InvalidDataException("Invalid Stage input");

        static double Number(JToken token)
        {
            if (token?.Type != JTokenType.Integer && token?.Type != JTokenType.Float) throw Invalid();
            double value = (double)token;
            if (double.IsNaN(value) || double.IsInfinity(value)) throw Invalid();
            return value;
        }

        static double Milliseconds(JToken token)
        {
            double value = Number(token);
            if (value < 0) throw Invalid();
            return value;
        }

        static long Counter(JToken token)
        {
            if (token?.Type != JTokenType.Integer) throw Invalid();
            double value = Number(token);
            if (value < 0 || value > 9007199254740991L) throw Invalid();
            return (long)value;
        }

        static bool Flag(JToken token)
        {
            if (token?.Type != JTokenType.Boolean) throw Invalid();
            return (bool)token;
        }

        static Vector3 Vector(JToken token, double limit)
        {
            if (!(token is JObject vector) || vector.Count != 3) throw Invalid();
            double x = Number(vector["x"]), y = Number(vector["y"]), z = Number(vector["z"]);
            if (x * x + y * y + z * z >= limit * limit) throw Invalid();
            return new Vector3((float)x, (float)y, (float)z);
        }

        static Dictionary<string, float> Weights(JToken token)
        {
            if (!(token is JArray array) || array.Count < RequiredWeights.Length || array.Count > 256)
                throw Invalid();
            var weights = new Dictionary<string, float>(array.Count, StringComparer.Ordinal);
            foreach (var entry in array)
            {
                if (!(entry is JObject pair) || pair.Count != 2 || pair["name"]?.Type != JTokenType.String)
                    throw Invalid();
                string name = (string)pair["name"];
                if (string.IsNullOrEmpty(name) || name.Length > 64 || name == "trackingStatus" ||
                    weights.ContainsKey(name)) throw Invalid();
                foreach (char c in name)
                    if (c > 127 || (!char.IsLetterOrDigit(c) && c != '_')) throw Invalid();
                double value = Number(pair["value"]);
                if (value < 0 || value > 1) throw Invalid();
                weights.Add(name, (float)value);
            }
            foreach (string name in RequiredWeights)
                if (!weights.ContainsKey(name)) throw Invalid();
            return weights;
        }
    }
}
