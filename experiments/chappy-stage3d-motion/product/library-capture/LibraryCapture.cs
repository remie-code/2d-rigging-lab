using System;
using System.Collections;
using System.Globalization;
using System.IO;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Motion;
using UnityEditor;
using UnityEngine;

public static partial class Act34
{
    static readonly int[] Replaced = { 10, 11, 19, 34, 45 };

    public static void CaptureLibrary()
    {
        var sequence = AllTakes();
        void Next()
        {
            try
            {
                if (sequence.MoveNext()) return;
                EditorApplication.update -= Next;
                EditorApplication.Exit(0);
            }
            catch (Exception e)
            {
                EditorApplication.update -= Next;
                Debug.LogException(e);
                EditorApplication.Exit(1);
            }
        }
        EditorApplication.update += Next;
    }

    static void LibraryViews(string folder, int index)
    {
        string path = folder + index.ToString("D3");
        Photo(path + "p.jpg", 0, 1.323f, .914f, 832, 880);
        Photo(path + "s.jpg", 90, 1.25f, 1.1f, 832, 880);
        Photo(path + "f.jpg", 0, .846f, 1.87f, 576, 1008);
    }

    static float WeightOf(string role) =>
        binding.ShapeRenderers[role].GetBlendShapeWeight(binding.Shapes[role]) / 100;

    static float[] VowelsOfActor()
    {
        var vowels = "AIUEO".Select(v => WeightOf("Mouth_" + v)).ToArray();
        for (int j = 0; j < 5; ++j)
            if (Mathf.Abs(vowels[j] - WeightOf("Ink_" + "AIUEO"[j])) > 1e-5f)
                throw new InvalidDataException("Ink does not match mouth");
        return vowels;
    }

    // W3's standalone take 34 used the 30 Hz response from the original Link sequence.
    static float[] StartleKeys()
    {
        var response = new ExpressionResponse();
        var keys = new float[241];
        for (int f = 0; f < keys.Length; ++f)
        {
            if (f == 45) response.Set(1, 0, .19f);
            if (f == 65) response.Set(.64f, 0, .44f);
            if (f == 86) response.Set(0, 0, .64f);
            response.Advance(1f / 30);
            keys[f] = response.Startled;
        }
        return keys;
    }

    static IEnumerator Reference(int number, string dest, int length)
    {
        var act = number switch {
            10 => Partner, 11 => Lean, 19 => Amused, 34 => Startle, 45 => Think,
            _ => throw new InvalidDataException("Unexpected reference")
        };
        Directory.CreateDirectory(dest);
        Start();
        cam.backgroundColor = new Color(.906f, .898f, .922f, 1);
        var swing = new SwingDriver(binding, model.motion.swings);
        var expression = ExpressionDriver.Create(binding);
        var keys = StartleKeys();
        using (var lips = new StreamWriter(dest + "vowels.csv"))
        {
            for (int f = -48; f < length; ++f)
            {
                act.Sample(f / 40f);
                if (number == 34 && f >= 0)
                {
                    float at = f * .75f;
                    int lower = Mathf.FloorToInt(at);
                    expression.Response.Set(Mathf.Lerp(keys[lower], keys[lower + 1], at - lower), 0, 0);
                }
                expression.Apply(.025f);
                swing.Apply(.025f);
                if (f < 0) continue;
                lips.WriteLine(string.Join(",", VowelsOfActor().Select(v => v.ToString("R", CultureInfo.InvariantCulture))));
                yield return null;
                LibraryViews(dest, f);
            }
            FlushLib(0);
        }
        File.WriteAllText(dest + "done", length.ToString());
        Debug.Log("W5 REFERENCE " + number);
    }

    static IEnumerator AllTakes()
    {
        var args = Environment.GetCommandLineArgs();
        string root = args[Array.IndexOf(args, "-motionRoot") + 1];
        var catalog = JArray.Parse(File.ReadAllText(Out + "/takes.json"));
        foreach (var row in catalog)
        {
            int number = (int)row["id"];
            int length = Replaced.Contains(number) ? (number == 19 ? 400 : 320) : (int)row["frames"];
            string folder = Out + "/frames/" + number.ToString("D2") + "/";
            string reference = folder + "legacy/", product = folder + "product/";
            if (File.Exists(product + "done")) continue;
            if (!File.Exists(reference + "done") && Replaced.Contains(number))
            {
                var legacy = Reference(number, reference, length);
                while (legacy.MoveNext()) yield return null;
            }
            if (int.Parse(File.ReadAllText(reference + "done")) != length)
                throw new InvalidDataException("Wrong reference length for " + number);
            var lips = File.ReadAllLines(reference + "vowels.csv").Select(line => line.Split(',')
                .Select(x => float.Parse(x, CultureInfo.InvariantCulture)).ToArray()).ToArray();
            if (lips.Length != length) throw new InvalidDataException("Missing mouth rows for " + number);
            Directory.CreateDirectory(product);
            Start();
            cam.backgroundColor = new Color(.906f, .898f, .922f, 1);
            Debug.Log("W5 START " + number);
            using (var runner = new LibraryRunner(row, root, model, binding, actor.transform))
            using (var trace = new StreamWriter(product + "trace.jsonl"))
            {
                File.WriteAllText(product + "approved.json", runner.Approved.ToString());
                var wrist = rig["Hand.R"].position;
                var head = rig["Head"].rotation;
                int warm = number >= 47 && number <= 50 || Replaced.Contains(number) ? 48 : 40;
                for (int f = -warm; f < length; ++f)
                {
                    var input = f < 0 ? new float[5] : lips[f];
                    var state = runner.Tick(f, input);
                    state["wristStepMm"] = 1000 * Vector3.Distance(wrist, rig["Hand.R"].position);
                    state["headStepDeg"] = Quaternion.Angle(head, rig["Head"].rotation);
                    wrist = rig["Hand.R"].position;
                    head = rig["Head"].rotation;
                    if (f < 0) continue;
                    var measured = VowelsOfActor();
                    for (int j = 0; j < 5; ++j)
                        if (Mathf.Abs(input[j] - measured[j]) > 1e-5f)
                            throw new InvalidDataException("Vowel mismatch at " + number + "/" + f);
                    state["mouth"] = JArray.FromObject(measured);
                    foreach (string name in new[] { "Blink", "EyeSmile", "MouthSmile", "WrySmile", "Startled",
                                                    "MouthFlat", "GazeLeft", "GazeRight", "GazeUp", "GazeDown" })
                        state[name] = WeightOf(name);
                    trace.WriteLine(state.ToString(Formatting.None));
                    yield return null;
                    LibraryViews(product, f);
                }
                FlushLib(0);
            }
            File.WriteAllText(product + "done", length.ToString());
            Debug.Log("W5 DONE " + number);
        }
    }
}
