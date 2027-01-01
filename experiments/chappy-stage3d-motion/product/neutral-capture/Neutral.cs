using System;
using System.Collections;
using System.IO;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using UnityEngine;

public static partial class Act34
{
    public static void ProductCinema() => RunNeutral(ProductCinemaFrames());

    static IEnumerator ProductCinemaFrames()
    {
        var args = Environment.GetCommandLineArgs();
        var root = args[Array.IndexOf(args, "-motionRoot") + 1];
        int option = Array.IndexOf(args, "-chinTake");
        string take = option < 0 ? "product" : args[option + 1];
        bool preview = Array.IndexOf(args, "-chinPreview") >= 0;
        if (option >= 0 && !System.Text.RegularExpressions.Regex.IsMatch(take, "^chin-[a-zA-Z0-9_-]+$"))
            throw new InvalidDataException("Invalid take name");
        if (preview && option < 0) throw new InvalidDataException("A preview needs a separate take");
        foreach (var name in new[] { "game-0", "game-1", "game-2", "continuous" })
        {
            if (option >= 0 && name != "game-0") continue;
            bool continuous = name == "continuous";
            string folder = Out + "/frames/" + name + "/" + take + "/";
            if (File.Exists(folder + "done")) continue;
            var inputs = JArray.Parse(File.ReadAllText(Out + "/inputs/" + name + ".json"));
            if (inputs.Count != (continuous ? 5400 : 750)) throw new InvalidDataException("Wrong length " + name);
            Directory.CreateDirectory(folder);
            Start();
            if (!continuous) cam.backgroundColor = new Color(.906f, .898f, .922f, 1);
            float Shape(string role) => portrait.GetBlendShapeWeight(binding.Shapes[role]) / 100;
            Debug.Log("W4 START " + folder);
            using (var runner = new NeutralRunner(root, model, binding, actor.transform))
            using (var log = new StreamWriter(folder + "trace.jsonl"))
            {
                File.WriteAllText(folder + "approved.json", runner.Digests.ToString());
                var wrist = rig["Hand.R"].position;
                var previousHead = rig["Head"].rotation;
                // Do not consume the first second of the authored pose during pre-roll.
                for (int f = -30; f < inputs.Count; ++f)
                {
                    var row = runner.Tick(f, f < 0 ? null : (JObject)inputs[f]);
                    var head = rig["Head"].rotation;
                    var hand = rig["Hand.R"].position;
                    row["wristStepMm"] = Vector3.Distance(hand, wrist) * 1000;
                    row["headStepDeg"] = Quaternion.Angle(previousHead, head);
                    wrist = hand;
                    previousHead = head;
                    if (f < 0) continue;
                    row["blink"] = Shape("Blink");
                    row["eyeX"] = Shape("GazeRight") - Shape("GazeLeft");
                    row["eyeY"] = Shape("GazeUp") - Shape("GazeDown");
                    var turn = (head * Quaternion.Inverse(rot["Head"])).eulerAngles;
                    row["headPitch"] = Mathf.DeltaAngle(0, turn.x);
                    row["headYaw"] = Mathf.DeltaAngle(0, turn.y);
                    log.WriteLine(row.ToString(Formatting.None));
                    // Evaluate every input and keep all measurements, even for a still preview.
                    if (preview && f != 110 && f != 115 && f != 120 &&
                        f != 180 && f != 360 && f != 660 && f != 749 &&
                        (f < 124 || (f - 124) % 30 != 0)) continue;
                    yield return null;
                    string path = folder + f.ToString("D4");
                    if (continuous) Photo(path + "p.jpg", 0, 1.301f, .96f, 720, 864);
                    else
                    {
                        Photo(path + "p.jpg", name == "game-0" ? -29 : 0, 1.402f, .664f, 656, 800);
                        Photo(path + "s.jpg", name == "game-0" ? 45 : 74, 1.31f, .92f, 800, 800);
                    }
                }
                FlushLib(0);
            }
            File.WriteAllText(folder + (preview ? "preview" : "done"), inputs.Count.ToString());
            Debug.Log("W4 DONE " + folder);
        }
    }
}
