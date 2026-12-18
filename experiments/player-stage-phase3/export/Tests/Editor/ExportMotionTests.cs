using System;
using System.IO;
using System.Text;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Exporter;
using RiggingLab.Stage3D.Format;
using UnityEngine;

public static partial class ExportTests
{
    const string StagedProfile = "Assets/Editor/motion.json";

    static StageModel ExportRevision(GameObject source, string directory)
    {
        var profile = File.ReadAllBytes(StagedProfile);
        var utf8 = new UTF8Encoding(false, true);
        var revision = JObject.Parse(utf8.GetString(profile));
        revision["body"]["breathPeriodSec"] = 4.8;
        try
        {
            File.WriteAllText(StagedProfile, revision.ToString(), utf8);
            return StageExporter.Export(source, avatar =>
            {
                var model = RemieExport.Configure(avatar);
                model.displayName += " (test)";
                Face(avatar).sortingOrder++;
                return model;
            }, directory);
        }
        finally { File.WriteAllBytes(StagedProfile, profile); }
    }

    static void CheckMotion(StageModel model, float breathPeriod)
    {
        // Read the author's profile independently of RemieExport and check all scalar and array values.
        var original = Path.Combine(Application.dataPath, "../../../../motion/profile/motion.json");
        Require(Hash(original) == Hash(StagedProfile), "Staged motion profile diverged from the author's copy");
        var expected = JObject.Parse(File.ReadAllText(original)).ToObject<StageMotionProfile>();
        Require(expected.version == 1 && expected.body.breathPeriodSec == 4.6f, "Unexpected source profile");
        expected.body.breathPeriodSec = breathPeriod;
        Require(JsonUtility.ToJson(model.motion) == JsonUtility.ToJson(expected), "Motion coefficients changed");
        Debug.Log($"[ExportTests] motion version={model.motion.version} breathPeriodSec={model.motion.body.breathPeriodSec} all fields matched");
    }

    static StageModel CheckMigration(GameObject source, string fresh, string target, int order)
    {
        var archive = Path.GetFullPath(Path.Combine(Application.dataPath, "../../wave1/model"));
        var manifest = Path.Combine(target, Manifest);
        if (Directory.Exists(archive))
        {
            File.Copy(Path.Combine(archive, Manifest), manifest);
            File.Copy(Path.Combine(archive, Bundle), Path.Combine(target, Bundle));
            Debug.Log("[ExportTests] using archived Wave 1 pair " + Fingerprint(target));
        }
        else
        {
            // A clean checkout has no archived model. Construct exactly the old schema from the fresh pair.
            var old = JObject.Parse(File.ReadAllText(Path.Combine(fresh, Manifest)));
            Require(old.Remove("motion"), "Missing motion in fresh export");
            File.WriteAllText(manifest, old.ToString(), new UTF8Encoding(false));
            File.Copy(Path.Combine(fresh, Bundle), Path.Combine(target, Bundle));
            Debug.Log("[ExportTests] using synthetic Wave 1 pair " + Fingerprint(target));
        }

        var text = File.ReadAllText(manifest);
        var legacy = StageFormat.ParseExisting(text);
        Require(legacy.modelId == ModelId && legacy.schemaVersion == 1 &&
                legacy.sha256 == Hash(Path.Combine(target, Bundle)) && !JObject.Parse(text).ContainsKey("motion"),
                "Invalid Wave 1 fixture");
        Reject<InvalidDataException>("runtime-legacy", () => StageFormat.Parse(text), "motion");
        var malformed = JObject.Parse(text);
        ((JObject)malformed["camera"]).Remove("heightM");
        Reject<InvalidDataException>("legacy-camera", () => StageFormat.ParseExisting(malformed.ToString()), "heightM");
        var invalid = JObject.Parse(text);
        invalid["motion"] = JValue.CreateNull();
        Reject<InvalidDataException>("null-motion", () => StageFormat.ParseExisting(invalid.ToString()), "motion");
        invalid["motion"] = new JObject { ["version"] = 1 };
        Reject<InvalidDataException>("partial-motion", () => StageFormat.ParseExisting(invalid.ToString()), "motion");

        CheckProfileFailures(source, target);
        var upgraded = StageExporter.Export(source, RemieExport.Configure, target);
        Require(upgraded.modelId == legacy.modelId && upgraded.schemaVersion == legacy.schemaVersion,
                "Migration changed package identity or schema");
        Inspect(target, upgraded, order);
        Debug.Log("[ExportTests] upgraded Wave 1 in place after profile recovery " + target);
        return upgraded;
    }

    static void CheckProfileFailures(GameObject source, string target)
    {
        // Only the disposable Editor input is changed. The archive and the authoring source stay read-only.
        var previous = Fingerprint(target);
        var profile = File.ReadAllBytes(StagedProfile);
        void ExpectFailure(string label, string reason)
        {
            Reject<InvalidDataException>(label, () => StageExporter.Export(source, RemieExport.Configure, target), reason);
            Require(previous == Fingerprint(target), label + " changed the existing Wave 1 files");
        }
        var utf8 = new UTF8Encoding(false, true);
        try
        {
            File.Delete(StagedProfile);
            ExpectFailure("no-profile-file", StagedProfile);
            File.WriteAllBytes(StagedProfile, new byte[] { 0xff, 0xfe });
            ExpectFailure("invalid-profile-utf8", StagedProfile);
            var bad = JObject.Parse(utf8.GetString(profile));
            ((JObject)bad["body"]).Remove("breathPeriodSec");
            File.WriteAllText(StagedProfile, bad.ToString(), utf8);
            ExpectFailure("missing-profile-key", "breathPeriodSec");
            bad["body"]["breathPeriodSec"] = "4.6";
            File.WriteAllText(StagedProfile, bad.ToString(), utf8);
            ExpectFailure("profile-string", "breathPeriodSec");
        }
        finally { File.WriteAllBytes(StagedProfile, profile); }
    }
}
