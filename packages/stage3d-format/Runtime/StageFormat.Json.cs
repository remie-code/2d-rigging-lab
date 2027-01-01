using System;
using System.IO;
using System.Reflection;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace RiggingLab.Stage3D.Format
{
    public static partial class StageFormat
    {
        public static string Serialize(StageModel model)
        {
            Validate(model);
            return JsonConvert.SerializeObject(model, Formatting.Indented,
                new JsonSerializerSettings { NullValueHandling = NullValueHandling.Ignore });
        }

        public static StageModel Parse(string text)
        {
            var model = Decode<StageModel>(text);
            Validate(model);
            return model;
        }

        // Only the exporter may inspect an existing Wave 1 output without motion.
        // A present motion field, including explicit null, must pass the current contract.
        public static StageModel ParseExisting(string text)
        {
            var model = Decode<StageModel>(text, allowLegacy: true);
            if (model.motion == null) ValidateMetadata(model);
            else Validate(model);
            return model;
        }

        public static StageMotionProfile ParseMotion(string text)
        {
            var motion = Decode<StageMotionProfile>(text);
            motion.Validate();
            return motion;
        }

        static T Decode<T>(string text, bool allowLegacy = false)
        {
            try
            {
                var root = StageJson.ReadObject(text);
                bool legacy = allowLegacy && !root.ContainsKey(nameof(StageModel.motion));
                CheckTypes(root, typeof(T), legacy);
                return root.ToObject<T>(JsonSerializer.Create());
            }
            catch (Exception e) when (e is JsonException || e is OverflowException || e is FormatException)
            {
                throw new InvalidDataException("Invalid manifest JSON: " + e.Message, e);
            }
        }

        // Check every required field before deserialization can fill defaults
        // (notably a missing heightM) or coerce numeric strings.
        static void CheckTypes(JToken value, Type type, bool legacy = false)
        {
            if (type.IsArray && value is JArray items)
            {
                foreach (var item in items) CheckTypes(item, type.GetElementType());
                return;
            }
            if (type == typeof(string) && value.Type == JTokenType.String ||
                type == typeof(bool) && value.Type == JTokenType.Boolean ||
                type == typeof(int) && value.Type == JTokenType.Integer ||
                type == typeof(float) && (value.Type == JTokenType.Integer || value.Type == JTokenType.Float))
                return;
            if (!type.IsArray && type != typeof(string) && !type.IsPrimitive && value is JObject obj)
            {
                var fields = type.GetFields(BindingFlags.Public | BindingFlags.Instance);
                if (type == typeof(StageCalibration))
                    fields = fields.Where(f => (f.Name != nameof(StageCalibration.legs) &&
                        f.Name != nameof(StageCalibration.contacts)) || obj.ContainsKey(f.Name)).ToArray();
                if (type == typeof(StageModel) && (legacy || !obj.ContainsKey(nameof(StageModel.fingers))))
                    fields = fields.Where(f => f.Name != nameof(StageModel.fingers)).ToArray();
                if (type == typeof(StageModel) && (legacy || !obj.ContainsKey(nameof(StageModel.sleeves))))
                    fields = fields.Where(f => f.Name != nameof(StageModel.sleeves)).ToArray();
                if (type == typeof(StageFaceProfile) && !obj.ContainsKey(nameof(StageFaceProfile.blinkSensitivity)))
                    fields = fields.Where(f => f.Name != nameof(StageFaceProfile.blinkSensitivity)).ToArray();
                if (type == typeof(StageMotionProfile))
                {
                    bool singlePivots = obj["version"]?.Type == JTokenType.Integer && (int)obj["version"] == 2;
                    if (singlePivots && (obj.ContainsKey("hair") || obj.ContainsKey("tie")))
                        throw new InvalidDataException("Unexpected hair/tie for motion.version 2");
                    fields = fields.Where(f => singlePivots ? f.Name != "hair" && f.Name != "tie" : f.Name != "swings").ToArray();
                }
                foreach (var field in fields)
                {
                    if (legacy && field.Name == nameof(StageModel.motion)) continue;
                    if (!obj.TryGetValue(field.Name, StringComparison.Ordinal, out var fieldValue))
                        throw new InvalidDataException("Missing field " +
                            (value.Path.Length == 0 ? field.Name : value.Path + "." + field.Name));
                    CheckTypes(fieldValue, field.FieldType);
                }
                if (obj.Count != fields.Length - (legacy ? 1 : 0))
                    throw new InvalidDataException("Unexpected manifest fields at " + (value.Path.Length == 0 ? "root" : value.Path));
                return;
            }
            throw new InvalidDataException($"Expected {type.Name} at {value.Path}");
        }
    }
}
