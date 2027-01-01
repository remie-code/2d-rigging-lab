using System;
using System.Collections;
using System.Globalization;
using System.IO;
using System.Linq;
using RiggingLab.Stage3D.Motion;
using UnityEditor;
using UnityEngine;

// Use the preserved camera, prefab, lighting, and legacy performers in Act34.
public static partial class Act34
{
    sealed class Scenario
    {
        public readonly string name;
        public readonly int length;
        public readonly (int frame, int take)[] events;
        public Scenario(string name, int length, params (int, int)[] events)
        {
            this.name = name;
            this.length = length;
            this.events = events;
        }
    }

    static readonly Scenario[] Scenarios = {
        new Scenario("think-e3", 360, (0,45), (108,19)),
        new Scenario("turn-think", 360, (0,10), (108,45)),
        new Scenario("lean-startle", 360, (0,11), (108,34)),
        new Scenario("wry", 219, (0,47)),
        new Scenario("rise-e3", 330, (0,45), (66,19)),
        new Scenario("release-e3", 420, (0,45), (181,19)),
        new Scenario("third", 360, (0,45), (108,19), (150,34)),
    };

    abstract class Performer : IDisposable
    {
        public abstract void Tick(int frame, float[] vowels);
        public virtual string Probe => ",,,,";
        public virtual void Dispose() {}
    }

    // The legacy pass can run before the production sources are staged.
    static partial void OpenProduct(ref Performer performer, Scenario plan);

    static float ShapeWeight(string role) =>
        binding.ShapeRenderers[role].GetBlendShapeWeight(binding.Shapes[role]) / 100;

    static void PutVowels(float[] vowels)
    {
        for (int i = 0; i < 5; ++i)
        foreach (var prefix in new[] { "Ink_", "Mouth_" })
        {
            var name = prefix + "AIUEO"[i];
            binding.ShapeRenderers[name].SetBlendShapeWeight(binding.Shapes[name], vowels[i] * 100);
        }
    }

    sealed class Legacy : Performer
    {
        readonly SwingDriver swing = new SwingDriver(binding, model.motion.swings);
        readonly ExpressionDriver face = ExpressionDriver.Create(binding);
        readonly Scenario plan;
        readonly bool individual;
        readonly float[][] lips;
        Link link;
        Carry carry;
        int section;

        public Legacy(Scenario plan, bool individual)
        {
            this.plan = plan;
            this.individual = individual;
            if (plan.name == "wry") lips = ReadValues(Out + "/take47/lips.txt", ' ');
        }

        static Act ActionFor(int take) => take switch {
            10 => Partner, 11 => Lean, 19 => Amused, 34 => Startle, 45 => Think,
            _ => throw new InvalidDataException("No old link for take " + take)
        };

        void WryAt(int frame)
        {
            WryPose(frame / 30f, 47);
            // Resample take 47's original 40 Hz vowel and expression clocks.
            int sample = Mathf.Max(0, frame * 40 / 30);
            PutVowels(lips[sample]);
            for (int i = frame <= 0 ? 0 : (frame - 1) * 40 / 30 + 1; i <= sample; ++i)
            {
                if (i == 9) face.Response.Set(0, .96f, .65f);
                if (i == 79) face.Response.Set(0, .68f, .5f);
                if (i == 110) face.Response.Set(0, .92f, .49f);
                if (i == 155) face.Response.Set(0, .55f, 1);
                if (i == 203) face.Response.Set(0, 0, 1.47f);
                face.Apply(.025f);
            }
        }

        void LinkedAt(int frame)
        {
            var events = plan.events;
            if (link == null) ActionFor(events[0].take).Sample(frame / 30f);
            else link.Tick((frame - events[section].frame) / 30f);
            if (section + 1 < events.Length && frame == events[section + 1].frame)
            {
                var previous = ActionFor(events[section].take);
                link = new Link(previous, ActionFor(events[++section].take));
                link.Tick(0);
            }
            if (events[section].take != 34) return;
            int elapsed = frame - events[section].frame;
            if (elapsed == 0) face.Response.Set(1, 0, .19f);
            if (elapsed == 20) face.Response.Set(.64f, 0, .44f);
            if (elapsed == 41) face.Response.Set(0, 0, .64f);
        }

        public override void Tick(int frame, float[] vowels)
        {
            if (lips != null) WryAt(frame);
            else
            {
                if (individual)
                {
                    if (frame <= 108) Gesture(frame / 30f, 3);
                    if (frame == 108) carry = new Carry();
                    if (frame >= 108) carry.Step((frame - 108) / 30f);
                    PutVowels(vowels);
                }
                else LinkedAt(frame);
                face.Apply(1f / 30);
            }
            swing.Apply(1f / 30);
        }

        public override void Dispose() =>
            Debug.Log("Legacy max wrist IK error (mm) " + 1000 * (link?.miss ?? carry?.miss ?? 0));
    }

    static float[][] ReadValues(string path, char delimiter) =>
        File.ReadAllLines(path).Select(line => line.Split(delimiter)
            .Select(x => float.Parse(x, CultureInfo.InvariantCulture)).ToArray()).ToArray();

    static string Csv(params float[] values) =>
        string.Join(",", values.Select(v => v.ToString("R", CultureInfo.InvariantCulture)));

    static string Option(string key)
    {
        var args = Environment.GetCommandLineArgs();
        int index = Array.IndexOf(args, "-" + key);
        return index < 0 ? null : args[index + 1];
    }

    public static void CaptureW3()
    {
        var work = CaptureFrames();
        void Update()
        {
            try
            {
                if (work.MoveNext()) return;
                EditorApplication.update -= Update;
                EditorApplication.Exit(0);
            }
            catch (Exception e)
            {
                EditorApplication.update -= Update;
                Debug.LogException(e);
                EditorApplication.Exit(1);
            }
        }
        EditorApplication.update += Update;
    }

    static IEnumerator CaptureFrames()
    {
        bool product = Option("capturePass") == "product";
        string only = Option("captureCase");
        var plans = Scenarios.Where(p => only == null || p.name == only).ToArray();
        if (plans.Length == 0) throw new InvalidDataException("No matching scenario");
        Start();
        Gesture(108 / 30f, 3);
        // A shared geometric reference. This does not assert mesh-to-mesh contact.
        var indexAtChin = rig["Head"].InverseTransformPoint(rig["Index3.R"].position);
        foreach (var plan in plans)
        foreach (var variant in product ? new[] { "product" } :
            plan.name == "think-e3" ? new[] { "common", "individual" } : new[] { "common" })
        {
            string folder = Out + "/frames/" + plan.name;
            string dir = folder + "/" + variant;
            if (File.Exists(dir + "/done")) continue;
            Directory.CreateDirectory(dir);
            var input = variant == "common" ? null : ReadValues(folder + "/common/vowels.csv", ',');
            if (input != null && input.Length != plan.length) throw new InvalidDataException("Vowel count");
            Start();
            slip = 0;
            Performer player = null;
            if (product) OpenProduct(ref player, plan);
            else player = new Legacy(plan, variant == "individual");
            if (player == null) throw new InvalidOperationException("Missing product capture assembly");
            Debug.Log("CAPTURE START " + dir);
            using (player)
            using (var trace = new StreamWriter(dir + "/trace.csv"))
            using (var mouth = new StreamWriter(dir + "/vowels.csv"))
            {
                trace.WriteLine("frame,leftMm,rightMm,indexChinMm,wristStepMm,headStepDeg,blink,eyeSmile,mouthSmile,startled,wrySmile,mouthFlat,playSeq,clipMs,contact,footSlipMm,wristErrorMm");
                var wrist = rig["Hand.R"].position;
                var head = rig["Head"].rotation;
                for (int i = -36; i < plan.length; ++i)
                {
                    float[] requested = i < 0 || input == null ? new float[5] : input[i];
                    player.Tick(i, requested);
                    var hand = rig["Hand.R"].position;
                    var skull = rig["Head"];
                    float step = 1000 * Vector3.Distance(wrist, hand);
                    float turn = Quaternion.Angle(head, skull.rotation);
                    wrist = hand;
                    head = skull.rotation;
                    if (i < 0) continue;
                    float Foot(string n) => 1000 * Vector3.Distance(pos[n], rig[n].position);
                    float gap = 1000 * Vector3.Distance(skull.TransformPoint(indexAtChin), rig["Index3.R"].position);
                    var output = "AIUEO".Select(v => ShapeWeight("Mouth_" + v)).ToArray();
                    for (int j = 0; j < output.Length; j++)
                        if (Mathf.Abs(ShapeWeight("Ink_" + "AIUEO"[j]) - output[j]) > 1e-5f ||
                            input != null && Mathf.Abs(requested[j] - output[j]) > 1e-5f)
                            throw new InvalidDataException("Vowel mismatch at frame " + i);
                    mouth.WriteLine(Csv(output));
                    trace.WriteLine(Csv(i, Foot("Foot.L"), Foot("Foot.R"), gap, step, turn,
                        ShapeWeight("Blink"), ShapeWeight("EyeSmile"), ShapeWeight("MouthSmile"),
                        ShapeWeight("Startled"), ShapeWeight("WrySmile"), ShapeWeight("MouthFlat")) + "," + player.Probe);
                    yield return null;
                    string stem = dir + "/" + i.ToString("D3");
                    Shot(stem + "p.jpg", 0, 1.301f, .96f, 720, 864);
                    Shot(stem + "f.jpg", 0, .846f, 1.87f, 576, 1008);
                    Shot(stem + "s.jpg", 65, 1.19f, 1.28f, 720, 864);
                }
            }
            File.WriteAllText(dir + "/done", plan.length.ToString());
            Debug.Log("CAPTURE DONE " + dir);
        }
    }
}
