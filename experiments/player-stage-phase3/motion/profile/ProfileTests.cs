using System;
using System.IO;
using System.Text.Json;
using System.Text.Json.Serialization;
using RiggingLab.Stage3D.Format;

// Run with dotnet run --project experiments/player-stage-phase3/motion/profile.
// The format package's tests exercise the strict manifest reader. Here we also
// mutate typed DTOs to exercise values (e.g. NaN) impossible in valid JSON.
internal static class ProfileTests
{
    static int rejected;

    static void Reject(StageMotionProfile profile, string field)
    {
        try { profile.Validate(); }
        catch (InvalidDataException e) when (e.Message.Contains("motion." + field))
        {
            ++rejected;
            return;
        }
        throw new Exception("Expected rejection for motion." + field);
    }

    static void CheckFields(StageMotionProfile p)
    {
        float[] invalid = { float.NaN, float.NegativeInfinity, float.PositiveInfinity, float.MaxValue };
        foreach (var group in typeof(StageMotionProfile).GetFields())
        {
            if (group.Name == nameof(p.version)) continue;
            var section = group.GetValue(p);
            group.SetValue(p, null);
            Reject(p, group.Name);
            group.SetValue(p, section);
            foreach (var field in section.GetType().GetFields())
            {
                var path = group.Name + "." + field.Name;
                var original = field.GetValue(section);
                if (original is float[] values)
                {
                    field.SetValue(section, null);
                    Reject(p, path);
                    field.SetValue(section, new float[values.Length - 1]);
                    Reject(p, path);
                    field.SetValue(section, new float[values.Length + 1]);
                    Reject(p, path);
                    field.SetValue(section, values);
                    for (int i = 0; i < values.Length; ++i)
                    {
                        float saved = values[i];
                        foreach (float value in invalid)
                        {
                            values[i] = value;
                            Reject(p, $"{path}[{i}]");
                        }
                        values[i] = saved;
                    }
                }
                else
                {
                    foreach (float value in invalid)
                    {
                        field.SetValue(section, value);
                        Reject(p, path);
                    }
                    field.SetValue(section, original);
                }
            }
        }
        p.Validate();
    }

    static void Main()
    {
        string text = File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "motion.json"));
        var options = new JsonSerializerOptions {
            IncludeFields = true, UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow
        };
        StageMotionProfile Load() => JsonSerializer.Deserialize<StageMotionProfile>(text, options);
        void Bad(string field, Action<StageMotionProfile> mutate)
        {
            var p = Load();
            mutate(p);
            Reject(p, field);
        }

        var valid = Load();
        valid.Validate();
        CheckFields(valid);
        valid.body.breathPeriodSec *= 2;
        valid.face.yawLimitDeg *= 0.8f;
        valid.hair.swingLimitM[0] *= 0.75f;
        valid.tie.radiusM[1] *= 1.1f;
        valid.Validate();

        Bad("version", p => p.version = 2);
        Bad("body.headMinDeg", p => p.body.headMinDeg[2] = p.body.headMaxDeg[2] = 0);
        Bad("body.positionMinM", p => p.body.positionMinM[1] = p.body.positionMaxM[1] = 0);
        Bad("body.neckPitchDeg", p => Array.Reverse(p.body.neckPitchDeg));
        Bad("body.breathPeriodSec", p => p.body.breathPeriodSec = 0);
        Bad("body.archHips", p => p.body.archHips = 0.1f);
        Bad("face.vowelReferences", p => Array.Copy(p.face.vowelReferences, 40, p.face.vowelReferences, 0, 8));
        Bad("face.grinVowels", p => p.face.grinVowels[2] = 0.9f);
        Bad("face.blinkRange", p => p.face.blinkRange[0] = p.face.blinkRange[1]);
        Bad("face.smileRange", p => Array.Reverse(p.face.smileRange));
        Bad("face.pitchScaleDeg", p => p.face.pitchScaleDeg = 0);
        Bad("hair.middleLengthRatio", p => p.hair.middleLengthRatio = p.hair.endLengthRatio);
        Bad("hair.headFalloff", p => p.hair.headFalloff[0] = 1);
        Bad("hair.bangsDamping", p => p.hair.bangsDamping = 1);
        Bad("hair.backZM", p => p.hair.backZM = p.hair.frontZM);
        Bad("hair.frontSpanM", p => p.hair.frontSpanM = 0);
        Bad("hair.shoulderYM", p => p.hair.shoulderYM = p.hair.shoulderTopM);
        Bad("tie.localAxis", p => p.tie.localAxis = new float[3]);
        Bad("tie.endOffsetM", p => p.tie.endOffsetM = new float[3]);
        Bad("tie.pendulumM", p => Array.Reverse(p.tie.pendulumM));
        Bad("tie.lateralSin", p => Array.Reverse(p.tie.lateralSin));
        Bad("tie.radiusM", p => p.tie.radiusM[1] = 0);
        Console.WriteLine($"Motion profiles passed: adopted and modified profiles accepted, {rejected} invalid cases rejected.");
    }
}
