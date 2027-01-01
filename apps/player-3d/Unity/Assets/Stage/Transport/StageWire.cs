using System;
using System.IO;
using System.Linq;
using System.Text;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Format;

namespace RiggingLab.Stage3D.Transport
{
    internal static class StageWire
    {
        internal const int MaxBytes = 64 * 1024; // LF does not count towards this limit.
        static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);

        static void Check(bool valid)
        {
            if (!valid) throw new InvalidDataException("Invalid Stage IPC message");
        }

        static string Text(JObject obj, string key)
        {
            Check(obj[key]?.Type == JTokenType.String);
            string value = (string)obj[key];
            Check(!string.IsNullOrWhiteSpace(value) && !value.Any(char.IsControl));
            return value;
        }

        static long Integer(JToken value)
        {
            Check(value?.Type == JTokenType.Integer);
            long number = (long)value;
            Check(number >= 0 && number <= 9007199254740991L);
            return number;
        }

        static float Coordinate(JToken value)
        {
            Check(value?.Type == JTokenType.Float || value?.Type == JTokenType.Integer);
            float number = (float)value;
            Check(Math.Abs(number) <= float.MaxValue);
            return number;
        }

        static void CheckFrame(JToken value)
        {
            Check(value is JObject frame && frame.Count == 4);
            foreach (var key in new[] { "logicalWidth", "logicalHeight", "pixelWidth", "pixelHeight" })
                Check(Integer(value[key]) <= int.MaxValue);
            // Actual dimension and aspect constraints are owned by StageFrame.Validate.
        }

        static void CheckView(JToken value)
        {
            Check(value is JObject view && view.Count == 3 &&
                Text(view, "coordinateSpace") == "stage-frame-center-v2");
            Check(Coordinate(value["zoomScale"]) > 0);
            Check(value["pan"] is JObject pan && pan.Count == 2);
            Coordinate(value["pan"]["x"]);
            Coordinate(value["pan"]["y"]);
        }

        static double Unit(JToken value)
        {
            Check(value?.Type == JTokenType.Float || value?.Type == JTokenType.Integer);
            double number = (double)value;
            Check(number >= 0 && number <= 1);
            return number;
        }

        static void CheckAutonomousFrame(JObject frame)
        {
            Check(frame != null && frame.Count == 4);
            Integer(frame["frameSeq"]);
            var mouth = frame["mouth"] as JObject;
            Check(mouth != null && mouth.Count == 6);
            double sum = Unit(mouth["a"]) + Unit(mouth["i"]) + Unit(mouth["u"]) + Unit(mouth["e"]) + Unit(mouth["o"]);
            Check(Math.Abs(sum - Unit(mouth["open"])) <= 1e-5);
            if (frame["neutral"]?.Type != JTokenType.Null)
            {
                var neutral = frame["neutral"] as JObject;
                Check(neutral != null && neutral.Count == 5);
                Integer(neutral["owner"]);
                Integer(neutral["generation"]);
                Integer(neutral["selectionSeq"]);
                if (neutral["poseId"]?.Type != JTokenType.Null) Text(neutral, "poseId");
                if (neutral["gestureId"]?.Type != JTokenType.Null) Text(neutral, "gestureId");
            }
            if (frame["gaze"]?.Type != JTokenType.Null)
            {
                var gaze = frame["gaze"] as JObject;
                Check(gaze != null && gaze.Count == (gaze["epoch"] == null ? 3 : 4));
                if (gaze["epoch"] != null) Integer(gaze["epoch"]);
                Unit(gaze["x"]);
                Unit(gaze["y"]);
                Unit(gaze["strength"]);
            }
        }

        static void CheckEvent(JObject e)
        {
            Check(e != null);
            Integer(e["owner"]);
            Integer(e["generation"]);
            Integer(e["sectionIndex"]);
            string op = Text(e, "op");
            if (op == "play")
            {
                Check(e.Count == 7);
                Text(e, "clipId");
                Text(e, "performanceId");
                Text(e, "attentionTargetId");
            }
            else Check(e.Count == 4 && (op == "begin" || op == "end" || op == "cancel"));
        }

        internal static JObject Decode(byte[] bytes, int count, string session, long expectedSeq)
        {
            var message = StageJson.ReadObject(Utf8.GetString(bytes, 0, count));
            Check(Integer(message["v"]) == 1 && Text(message, "session") == session &&
                Integer(message["seq"]) == expectedSeq);
            string type = Text(message, "type");
            Check((expectedSeq == 1) == (type == "configure"));
            switch (type)
            {
                case "configure":
                    Check(message.Count == 12 && message["previewVisible"]?.Type == JTokenType.Boolean);
                    Text(message, "manifestPath");
                    Text(message, "modelId");
                    Text(message, "sha256");
                    string sender = Text(message, "senderName");
                    // The native sender accepts an ASCII name in a 256-byte buffer.
                    Check(sender.Length <= 255 && sender.All(c => c < 128));
#if STAGE_ISOLATED
                    Check(sender.StartsWith("RiggingLab-Stage-test-", StringComparison.Ordinal));
#endif
                    Integer(message["revision"]);
                    CheckFrame(message["frame"]);
                    CheckView(message["view"]);
                    break;
                case "frame":
                    Check(message.Count == 5);
                    CheckFrame(message["frame"]);
                    break;
                case "view":
                    Check(message.Count == 6);
                    Integer(message["revision"]);
                    CheckView(message["view"]);
                    break;
                case "output":
                    Check(message.Count == 5 && message["enabled"]?.Type == JTokenType.Boolean);
                    break;
                case "preview":
                    Check(message.Count == 5 && message["visible"]?.Type == JTokenType.Boolean);
                    break;
                case "autonomousActivate":
                    Check(message.Count == 6 && message["final"]?.Type == JTokenType.Boolean && message["approval"] is JObject);
                    break;
                case "autonomousEvent":
                    Check(message.Count == 5);
                    CheckEvent(message["event"] as JObject);
                    break;
                case "autonomousFrame":
                    Check(message.Count == 5);
                    CheckAutonomousFrame(message["frame"] as JObject);
                    break;
                case "ping":
                case "stop":
                    Check(message.Count == 4);
                    break;
                case "input":
                case "handInput":
                case "handStop":
                    // The transport validates each input independently after this common envelope.
                    break;
                default:
                    throw new InvalidDataException("Unknown Stage IPC message");
            }
            return message;
        }

        internal static byte[] Encode(JObject fields, string session, long seq)
        {
            Text(fields, "type");
            foreach (var value in fields.Descendants())
                if (value.Type == JTokenType.Float) Check(Math.Abs((double)value) <= double.MaxValue);
            var message = new JObject(fields) { ["v"] = 1, ["session"] = session, ["seq"] = seq };
            var bytes = Utf8.GetBytes(message.ToString(Formatting.None) + "\n");
            Check(bytes.Length <= MaxBytes + 1);
            return bytes;
        }
    }
}
