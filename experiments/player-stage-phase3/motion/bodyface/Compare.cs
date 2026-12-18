using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Numerics;
using RiggingLab.Stage3D.Format;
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
        FaceResponse oldFace = null;
        Candidate.BodyMotion body = null;
        Candidate.FaceResponse face = null;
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
                body = new Candidate.BodyMotion(profile.body);
                face = new Candidate.FaceResponse(profile.face);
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
            face.Advance(tracked, dt, gaze.X, gaze.Y, tracked ? weights : null);
            Check(oldBody.Head == body.Head && oldBody.Neck == body.Neck && oldBody.Chest == body.Chest &&
                  oldBody.Spine == body.Spine && oldBody.Hips == body.Hips && oldBody.Shift == body.Shift &&
                  oldBody.Left.Shoulder == body.Left.Shoulder && oldBody.Left.Upper == body.Left.Upper &&
                  oldBody.Left.Lower == body.Left.Lower && oldBody.Right.Shoulder == body.Right.Shoulder &&
                  oldBody.Right.Upper == body.Right.Upper && oldBody.Right.Lower == body.Right.Lower &&
                  oldBody.MissingSeconds == body.MissingSeconds && oldBody.Tuck == body.Tuck &&
                  oldBody.Breath == body.Breath, "Body mismatch at " + samples);
            Check(oldFace.Pitch == face.Pitch && oldFace.Yaw == face.Yaw && oldFace.Blink == face.Blink &&
                  oldFace.EyeSmile == face.EyeSmile && face.Blink + face.EyeSmile <= 1.000001f,
                  "Gaze or lids mismatch at " + samples);
            for (int i = 0; i < face.Vowels.Length; ++i)
                Check(oldFace.Vowels[i] == face.Vowels[i], "Vowel mismatch at " + samples);
        }
        Check(samples == 5699 && lost == 677 && segment == 7, "Incomplete recording");
        Console.WriteLine($"PASS exact body and face solver outputs: {samples} samples, {lost} untracked");

        profile.body.headMaxDeg[2] = 7;
        profile.face.yawLimitDeg = 3;
        body = new Candidate.BodyMotion(profile.body);
        face = new Candidate.FaceResponse(profile.face);
        weights.Clear();
        for (int i = 0; i < 120; ++i)
        {
            body.Step(true, new Vector3(0, 0, 30), Vector3.Zero, 1/60f);
            face.Advance(true, 1/60f, 0, 90, weights);
        }
        Check(Math.Abs(body.Head.Z - 7) < .001 && Math.Abs(face.Yaw - 3) < .001, "Custom limits ignored");
        Console.WriteLine("PASS profile override");
    }
}
