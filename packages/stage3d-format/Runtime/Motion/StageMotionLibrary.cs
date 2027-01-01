using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Newtonsoft.Json.Linq;
using UnityEngine;

namespace RiggingLab.Stage3D.Format
{
    // One activation page. Parent approvals are a closed list, never discovery instructions.
    public sealed class StageMotionLibrary
    {
        public readonly JObject Capabilities;
        public readonly StageCalibrationBindings Calibration;
        public readonly IReadOnlyDictionary<string, StageClip> Speech, Neutral;
        public readonly IReadOnlyList<string> Issues;

        static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
        static readonly Regex Id = new Regex(@"\A[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}\z");
        static readonly Regex Hash = new Regex(@"\A[0-9a-f]{64}\z");
        static readonly HashSet<string> Reserved = new HashSet<string> {
            "none", "constructor", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "toLocaleString", "toString", "valueOf"
        };

        public static StageMotionLibrary Load(JObject approval, StageModel model, StageBindings bindings, Transform root)
        {
            if (approval == null || approval["root"]?.Type != JTokenType.String ||
                !Path.IsPathFullyQualified((string)approval["root"]) ||
                !(approval["speech"] is JArray) || !(approval["neutral"] is JArray) ||
                approval.Count != (approval["profileSha256"] == null ? 3 : 4))
                throw new InvalidDataException("Invalid motion approval");
            return new StageMotionLibrary(approval, model, bindings, root);
        }

        static string Read(string root, string kind, string id, JToken sha256)
        {
            if (sha256?.Type != JTokenType.String || !Hash.IsMatch((string)sha256))
                throw new InvalidDataException("Invalid file digest");
            var directory = Path.Combine(root, kind);
            var filename = id + ".json";
            var path = Path.Combine(directory, filename);
            foreach (string part in new[] { root, directory })
                if ((File.GetAttributes(part) & FileAttributes.ReparsePoint) != 0)
                    throw new InvalidDataException("Linked motion directory");
            // Windows opens case aliases and device names. Require a matching ordinary directory entry.
            if (!Directory.EnumerateFiles(directory, filename).Any(file => Path.GetFileName(file) == filename) ||
                (File.GetAttributes(path) & (FileAttributes.ReparsePoint | FileAttributes.Device)) != 0)
                throw new InvalidDataException("Missing or linked motion file");
            var bytes = File.ReadAllBytes(path);
            using var hash = SHA256.Create();
            if (BitConverter.ToString(hash.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant() != (string)sha256)
                throw new InvalidDataException("Motion file changed");
            return Utf8.GetString(bytes);
        }

        static bool AssetError(Exception error) => error is InvalidDataException || error is IOException ||
            error is UnauthorizedAccessException || error is ArgumentException || error is OverflowException ||
            error is FormatException || error is NotSupportedException;

        StageMotionLibrary(JObject approval, StageModel model, StageBindings bindings, Transform root)
        {
            string directory = Path.GetFullPath((string)approval["root"]);
            var issues = new List<string>();
            Issues = issues;
            if (approval["profileSha256"] != null)
            {
                try
                {
                    var text = Read(directory, "profiles", model.sha256, approval["profileSha256"]);
                    Calibration = StageFormat.BindCalibration(StageFormat.ParseCalibration(text), model, root, bindings);
                }
                catch (Exception e) when (AssetError(e))
                {
                    // Keep diagnostics independent of file paths, model names and serialized data.
                    issues.Add("Invalid or unavailable model calibration");
                }
            }

            var roles = StageClip.FaceRoles.Append("MouthFlat").Where(bindings.Shapes.ContainsKey).ToArray();
            bool gaze = new[] { "GazeLeft", "GazeRight", "GazeUp", "GazeDown" }.All(bindings.Shapes.ContainsKey);
            bool fingers = bindings.Fingers.Count == 30;
            bool Supports(string target)
            {
                if (target == "position.Hips") return Calibration?.HasPlantedFeet == true;
                if (target == "contact.chinRight") return fingers && Calibration?.HasChinRight == true;
                if (target == "gaze.xy" || target == "gaze.weight") return gaze;
                if (target.StartsWith("rotation.", StringComparison.Ordinal)) return bindings.Bones.ContainsKey(target.Substring(9));
                if (target.StartsWith("finger.", StringComparison.Ordinal))
                    return fingers && bindings.Fingers.ContainsKey(target.Substring(7));
                if (!target.StartsWith("face.", StringComparison.Ordinal)) return false;
                return bindings.Shapes.ContainsKey(target.Substring(5)) &&
                    (target != "face.Startled" || bindings.Shapes.ContainsKey("MouthFlat"));
            }
            Dictionary<string, StageClip> LoadApproved(string kind)
            {
                var clips = new Dictionary<string, StageClip>();
                var seen = new HashSet<string>();
                foreach (var token in approval[kind])
                {
                    if (!(token is JObject reference) || reference["id"]?.Type != JTokenType.String ||
                        !Id.IsMatch((string)reference["id"]) || Reserved.Contains((string)reference["id"]))
                    {
                        issues.Add("Invalid " + kind + " motion ID");
                        continue;
                    }
                    string id = (string)reference["id"];
                    if (!seen.Add(id))
                    {
                        clips.Remove(id);
                        issues.Add("Duplicate " + kind + " motion ID: " + id);
                        continue;
                    }
                    try
                    {
                        if (reference.Count != 2) throw new InvalidDataException("Invalid asset approval");
                        string text = Read(directory, kind, id, reference["sha256"]);
                        clips.Add(id, new StageClip(StageJson.ReadObject(text), id, kind == "neutral", Supports));
                    }
                    catch (Exception e) when (AssetError(e)) { issues.Add("Unavailable " + kind + " motion: " + id); }
                }
                return clips;
            }
            Speech = LoadApproved("speech");
            Neutral = LoadApproved("neutral");
            Capabilities = new JObject {
                ["speechIds"] = new JArray(Speech.Keys), ["neutralIds"] = new JArray(Neutral.Keys),
                ["faceRoles"] = new JArray(roles), ["fingers"] = fingers,
                ["sleeves"] = bindings.Sleeves.Count == 4, ["legs"] = Calibration?.HasPlantedFeet == true,
                ["chinRight"] = Calibration?.HasChinRight == true,
                ["gaze"] = gaze
            };
            if (approval["profileSha256"] != null && Calibration == null) Capabilities["profileIssue"] = issues[0];
        }
    }
}
