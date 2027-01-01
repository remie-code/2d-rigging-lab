using System;
using System.Collections;
using System.IO;
using UnityEditor;
using UnityEngine;

public static partial class Act34
{
    static void RunNeutral(IEnumerator frames)
    {
        void Tick()
        {
            try
            {
                if (frames.MoveNext()) return;
                EditorApplication.update -= Tick;
                EditorApplication.Exit(0);
            }
            catch (Exception e)
            {
                Debug.LogException(e);
                EditorApplication.update -= Tick;
                EditorApplication.Exit(1);
            }
        }
        EditorApplication.update += Tick;
    }

    public static void LegacyCinema() => RunNeutral(LegacyCinemaFrames());

    static IEnumerator LegacyCinemaFrames()
    {
        // Run the archived sequences without replacing the old gaze or arm solvers.
        foreach (var sequence in new[] { AudienceShots(), ScreenShots() })
            while (sequence.MoveNext()) yield return null;

        string cinema = Out + "/gaze/levels/cinema/";
        foreach (int i in new[] { 0, 1, 2 })
        {
            string src = cinema + (i == 1 ? "1/" : "others/" + (i + 1) + "/");
            string dest = Out + "/frames/game-" + i + "/legacy/";
            if (!File.Exists(src + "done")) throw new IOException("Missing cinema pass " + i);
            Directory.CreateDirectory(dest);
            for (int f = 0; f < 750; ++f)
            {
                string input = src + f.ToString("D3");
                string output = dest + f.ToString("D4");
                File.Copy(input + ".jpg", output + "p.jpg", true);
                File.Copy(input + "s.jpg", output + "s.jpg", true);
            }
            File.WriteAllText(dest + "done", "750");
            Debug.Log("W4 DONE " + dest);
        }
    }
}
