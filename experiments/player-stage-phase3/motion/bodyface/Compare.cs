using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Numerics;
using RiggingLab.Stage3D.Format;
using RiggingLab.Stage3D.Input;
using Candidate = RiggingLab.Stage3D.Motion;

public static class Compare
{
    static void Check(bool ok, string reason)
    {
        if (!ok) throw new Exception(reason);
    }

    static float F(string s) => float.Parse(s, CultureInfo.InvariantCulture);
    static Vector3 V(string[] row, int i) => new Vector3(F(row[i]), F(row[i+1]), F(row[i+2]));

    public static void Run(string directory, StageMotionProfile profile)
    {
        profile.Validate();
        var origin = File.ReadAllLines(Path.Combine(directory, "neutral.csv"))[1].Split(',');
        var center = (V(origin, 9) + V(origin, 12)) * .5f;
        var weights = new Dictionary<string, float>();
        using var lines = new StreamReader(Path.Combine(directory, "input.csv"));
        var names = lines.ReadLine().Split(',');
        int segment = 0, samples = 0, lost = 0;
        float previous = 0;
        BodyMotion oldBody = null;
        FaceResponse oldFace = null, oldOpen = null;
        Candidate.BodyMotion body = null;
        Candidate.FaceResponse face = null, open = null;
        string line;
        while ((line = lines.ReadLine()) != null)
        {
            var row = line.Split(',');
            if (segment != int.Parse(row[1]))
            {
                ++segment;
                previous = 0;
                oldBody = new BodyMotion();
                oldFace = new FaceResponse();
                oldOpen = new FaceResponse();
                body = new Candidate.BodyMotion(profile.body);
                face = new Candidate.FaceResponse(profile.face);
                open = new Candidate.FaceResponse(profile.face);
            }
            ++samples;
            bool tracked = row[3] == "1";
            if (!tracked) ++lost;
            float time = F(row[2]), dt = time - previous;
            previous = time;
            var head = V(row, 4) - V(origin, 3);
            var travel = V(row, 7) - V(origin, 6);
            var gaze = (V(row, 10) + V(row, 13)) * .5f - center;
            for (int i = 16; i < names.Length; ++i) weights[names[i]] = F(row[i]);
            oldBody.Step(tracked, head, travel, dt);
            body.Step(tracked, head, travel, dt);
            oldFace.Advance(tracked, dt, gaze.X, gaze.Y, weights);
            face.Advance(tracked, dt, gaze.X, gaze.Y, tracked ? weights : null, StageBlinkCalibration.Default);
            Check(oldBody.Head == body.Head && oldBody.Neck == body.Neck && oldBody.Chest == body.Chest &&
                  oldBody.Spine == body.Spine && oldBody.Hips == body.Hips && oldBody.Shift == body.Shift &&
                  oldBody.Left.Shoulder == body.Left.Shoulder && oldBody.Left.Upper == body.Left.Upper &&
                  oldBody.Left.Lower == body.Left.Lower && oldBody.Right.Shoulder == body.Right.Shoulder &&
                  oldBody.Right.Upper == body.Right.Upper && oldBody.Right.Lower == body.Right.Lower &&
                  oldBody.MissingSeconds == body.MissingSeconds && oldBody.Tuck == body.Tuck &&
                  oldBody.Breath == body.Breath, "Body mismatch at " + samples);
            Check(face.Blink >= 0 && face.EyeSmile >= 0 && face.Blink + face.EyeSmile <= 1.000001f &&
                  Math.Abs(face.Pitch) <= profile.face.pitchLimitDeg && Math.Abs(face.Yaw) <= profile.face.yawLimitDeg,
                  "Gaze or lids out of range at " + samples);
            for (int i = 0; i < face.Vowels.Length; ++i)
                Check(oldFace.Vowels[i] == face.Vowels[i], "Vowel mismatch at " + samples);

            // Gaze fades with closure and the lid rate also affects smile release.
            // Isolate those unchanged rules by replaying the same data without blinks.
            weights["eyeBlink_L"] = weights["eyeBlink_R"] = 0;
            oldOpen.Advance(tracked, dt, gaze.X, gaze.Y, weights);
            open.Advance(tracked, dt, gaze.X, gaze.Y, tracked ? weights : null, StageBlinkCalibration.Default);
            Check(oldOpen.Pitch == open.Pitch && oldOpen.Yaw == open.Yaw && open.Blink == 0 &&
                  oldOpen.EyeSmile == open.EyeSmile, "Gaze or smile mismatch without blinks at " + samples);
        }
        Check(samples == 5699 && lost == 677 && segment == 7, "Incomplete recording");
        Console.WriteLine($"PASS exact body and vowels, exact gaze and smile without blinks: {samples} samples, {lost} untracked");

        profile.body.headMaxDeg[2] = 7;
        profile.face.yawLimitDeg = 3;
        body = new Candidate.BodyMotion(profile.body);
        face = new Candidate.FaceResponse(profile.face);
        weights.Clear();
        for (int i = 0; i < 120; ++i)
        {
            body.Step(true, new Vector3(0, 0, 30), Vector3.Zero, 1/60f);
            face.Advance(true, 1/60f, 0, 90, weights, StageBlinkCalibration.Default);
        }
        Check(Math.Abs(body.Head.Z - 7) < .001 && Math.Abs(face.Yaw - 3) < .001, "Custom limits ignored");
        Console.WriteLine("PASS profile override");
    }

    // Optional fixed-pose reference run. Use the original input clock, not a nominal 60 Hz step.
    public static void Eyes(string directory, StageMotionProfile profile)
    {
        profile.Validate();
        var eyes = new StageBlinkCalibration(0, .95, 0, .95);
        using var input = File.OpenText(Path.Combine(directory, "input.csv"));
        using var expected = File.OpenText(Path.Combine(directory, "samples.csv"));
        var names = input.ReadLine().Split(',');
        var columns = expected.ReadLine().Split(',');
        var keys = new[] { "face_blink", "face_eye_smile", "face_a", "face_i", "face_u", "face_e", "face_o" };
        var indices = Array.ConvertAll(keys, key => Array.IndexOf(columns, key));
        var maxima = new float[keys.Length];
        var weights = new Dictionary<string, float>();
        Candidate.FaceResponse face = null;
        int samples = 0;
        float previous = 0;
        string line;
        while ((line = input.ReadLine()) != null)
        {
            var row = line.Split(',');
            var reference = expected.ReadLine().Split(',');
            if (samples == 0 || samples == 480)
            {
                face = new Candidate.FaceResponse(profile.face);
                previous = 0;
            }
            Check(row[1] == (samples < 480 ? "1" : "2") && row[1] == reference[0] &&
                  row[2] == reference[1] && row[3] == "1", "Reference timing mismatch at " + samples);
            for (int i = 16; i < names.Length; ++i) weights[names[i]] = F(row[i]);
            float time = F(row[2]);
            face.Advance(true, time - previous, 0, 0, weights, eyes);
            previous = time;
            for (int i = 0; i < keys.Length; ++i)
            {
                float value = i == 0 ? face.Blink : i == 1 ? face.EyeSmile : face.Vowels[i - 2];
                float error = Math.Abs(value - F(reference[indices[i]]));
                maxima[i] = Math.Max(maxima[i], error);
                // Six decimal places in the Unity reference, plus float runtime rounding.
                Check(error <= .000001f, $"{keys[i]} mismatch at {samples}: {error}");
            }
            ++samples;
        }
        Check(samples == 840 && expected.EndOfStream, "Incomplete eye reference");
        Console.WriteLine($"PASS {samples} reference samples, max |error| (blink, smile, A I U E O): {string.Join(", ", maxima)}");
    }
}
