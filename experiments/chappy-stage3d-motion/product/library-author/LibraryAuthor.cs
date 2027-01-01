using System;
using System.IO;
using System.Globalization;
using Newtonsoft.Json;
using RiggingLab.Stage3D.Motion;
using UnityEngine;

// Offline only. Use the same model space, rest pose and finger conversion as W3.
public static partial class Act34
{
    static void WryCue(ExpressionResponse response, int take, int frame)
    {
        void Cue(int when, float amount, float seconds)
        {
            if (frame == when) response.Set(0, amount, seconds);
        }
        // WryTrio.WryShots and Deflated.Roll49 change the response before Apply.
        if (take == 48)
        {
            Cue(8, .75f, .43f); Cue(69, .49f, .6f); Cue(105, .96f, .68f);
            Cue(158, .64f, .67f); Cue(187, 0, 1.45f);
        }
        else if (take == 49)
        {
            Cue(32, .29f, .62f); Cue(72, .17f, .5f); Cue(106, .99f, .56f);
            Cue(156, .68f, .94f); Cue(200, 0, 1.55f);
        }
        else if (take == 50)
        {
            Cue(65, .34f, .88f); Cue(112, .62f, .61f); Cue(171, .99f, .38f);
            Cue(202, .72f, .62f); Cue(229, 0, 1.28f);
        }
        else throw new InvalidDataException("Unexpected wry take");
        response.Advance(.025f);
    }

    public static void AuthorLibrary()
    {
        Start();
        if (actor.transform.rotation != Quaternion.identity || binding.Fingers.Count != 30)
            throw new InvalidDataException("Expected the 35-lite reference rig and finger bindings");
        int count = 0;
        for (int number = 1; number <= 52; number++)
        {
            if (number == 10 || number == 11 || number == 19 || number == 34 || number == 45 || number == 47)
                continue;
            bool wry = number >= 48 && number <= 50;
            var source = wry ? "/take" + number + "/lips.txt" : "/suite/" + number.ToString("D2") + "/score.txt";
            var rows = File.ReadAllLines(Out + source);
            var response = new ExpressionResponse();
            var expressions = new float[rows.Length][];
            void Frame(float t)
            {
                int i = Mathf.RoundToInt(t * 40);
                if (wry)
                {
                    if (number == 49) DeflatePose(t, i);
                    else WryPose(t, number);
                    WryCue(response, number, i);
                    expressions[i] = new[] { response.WrySmile, 0f };
                    return;
                }
                var row = Array.ConvertAll(rows[i].Split(' '), v => float.Parse(v, CultureInfo.InvariantCulture));
                LibraryPose(t, row);
                // Two pre-lid channels only. The live mouth and Ink are separate.
                expressions[i] = new[] { row[27], row[28] };
            }
            SampleAct(number, new Act(Frame, 0, 1, 2, 1, 1.2f), rows.Length - 1, 40);
            File.WriteAllText(Out + "/expressions-" + number + ".json", JsonConvert.SerializeObject(expressions));
            count++;
        }
        Debug.Log("W5 sampled " + count + " performances");
    }
}
