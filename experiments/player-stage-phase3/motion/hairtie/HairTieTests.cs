using System;
using System.Globalization;
using System.IO;
using System.Numerics;
using Newtonsoft.Json;
using RiggingLab.Stage3D.Format;

namespace RiggingLab.Stage3D.Motion
{
    // Compare both solvers in the same process. These approximate rig inputs
    // do not substitute for replaying the original mesh and Transform hierarchy.
    static class HairTieTests
    {
        // Remie17Knot bind positions in metres, rounded to 0.1 mm.
        static readonly Vector3 head = new Vector3(0, 1.3806f, -.0144f);
        static readonly Vector3 neck = new Vector3(0, 1.3374f, -.0192f);
        static readonly Vector3 chest = new Vector3(0, 1.1238f, -.0192f);
        static readonly Vector3[] rear = {
            new Vector3(0,1.462f,-.128f),new Vector3(0,1.347f,-.148f),new Vector3(0,1.232f,-.1626f),
            new Vector3(0,1.1112f,-.1761f),new Vector3(0,.9793f,-.1866f),new Vector3(0,.8358f,-.194f),new Vector3(0,.6948f,-.163f)
        };
        static readonly Vector3[] side = {
            new Vector3(.113f,1.462f,-.034f),new Vector3(.145f,1.347f,-.091f),new Vector3(.16f,1.232f,-.1036f),
            new Vector3(.172f,1.1112f,-.1151f),new Vector3(.183f,.9793f,-.1196f),new Vector3(.1745f,.8358f,-.121f),new Vector3(.1439f,.6948f,-.114f)
        };
        static readonly Vector3[] front = {
            new Vector3(-.097f,1.487f,.043f),new Vector3(-.1f,1.396f,.061f),new Vector3(-.101f,1.315f,.108f),
            new Vector3(-.086f,1.242f,.133f),new Vector3(-.0591f,1.173f,.129f)
        };
        static readonly Vector3[] flick = {
            new Vector3(-.112f,1.466f,-.008f),new Vector3(-.14f,1.389f,-.003f),new Vector3(-.186f,1.334f,-.025f),new Vector3(-.235f,1.302f,-.043f)
        };
        static readonly Vector3[] fringe = {
            new Vector3(0,1.58f,.079f),new Vector3(0,1.523f,.092f),new Vector3(0,1.467f,.091f)
        };

        static readonly Vector3 center = new Vector3(0, -.1191f, -.0974f);
        static readonly Vector3[] links = {
            new Vector3(0, -.0596f, .042f), new Vector3(0, -.091f, .007f),
            new Vector3(0, -.073f, .008f), new Vector3(0, -.066f, .004f)
        };

        static void Check(bool ok, string message)
        {
            if (!ok) throw new Exception(message);
        }

        static void CompareHair(StageHairProfile profile, string[] csv, HairKind kind, Vector3[] points)
        {
            var header = csv[0].Split(',');
            var segment = "";
            HairMotion current = null;
            global::HairMotion reference = null;
            int local = 0, stops = 0;

            void Step(float dt, Vector3 root, Quaternion skull, Vector3 pivot, Quaternion torso)
            {
                current.Step(dt, root, skull, pivot, torso);
                reference.Step(dt, root, skull, pivot, torso);
                Check(current.Lag == reference.Lag && current.Contacts == reference.Contacts,
                      $"hair {kind} {segment}-{local} lag {current.Lag:R}/{reference.Lag:R} contacts {current.Contacts}/{reference.Contacts}");
                for (int i = 0; i < points.Length - 1; i++)
                {
                    Check(current.Frames[i] == reference.Frames[i] && current.Points[i+1] == reference.Points[i+1],
                          $"hair mismatch {kind} {segment}-{local} joint {i}");
                    float length = Vector3.Distance(points[i + 1], points[i]);
                    Check(Math.Abs(length - Vector3.Distance(current.Points[i+1], current.Points[i])) < 1e-5f, "stretch");
                }
            }

            void Reset()
            {
                current = new HairMotion(kind, points, profile);
                reference = new global::HairMotion((global::HairKind)kind, points, original: false, pendulum: true);
            }

            void Play(string[] row, int holdFrames = 0)
            {
                float F(string key) => float.Parse(row[Array.IndexOf(header, key)], CultureInfo.InvariantCulture);
                const float deg = (float)Math.PI / 180;
                Quaternion Rotation(string bone) => Quaternion.CreateFromYawPitchRoll(
                    F("body_"+bone+"_yaw") * deg, F("body_"+bone+"_pitch") * deg, F("body_"+bone+"_roll") * deg);
                var skull = Rotation("head");
                var torso = Rotation("chest");
                var origin = new Vector3(F("body_head_x"), F("body_head_y"), F("body_head_z"));
                var pivot = origin + Vector3.Transform(neck - head, Rotation("neck")) + Vector3.Transform(chest - neck, torso);
                var root = origin + Vector3.Transform(points[0] - head, skull);
                Step(F("dt"), root, skull, pivot, torso);
                for (int k = 0; k < holdFrames; k++) Step(1f / 60, root, skull, pivot, torso);
            }

            for (int n = 1; n < csv.Length; n++)
            {
                var row = csv[n].Split(',');
                if (segment != row[0])
                {
                    segment = row[0];
                    local = 0;
                    Reset();
                }
                Play(row);
                if (segment == "2" && (local == 156 || local == 288))
                {
                    // Freeze a second copy by replaying the segment to this same input.
                    var live = current;
                    var baseline = reference;
                    Reset();
                    for (int k = n - local; k < n; ++k) Play(csv[k].Split(','));
                    Play(row, holdFrames: 720);
                    Check(current.Lag < .002f, "swing did not settle");
                    stops++;
                    current = live;
                    reference = baseline;
                }
                local++;
            }
            Check(stops == 2, "missing held poses");
        }

        static void CompareTie(StageTieProfile profile, int hz)
        {
            var current = new TieMotion(Vector3.Zero, center, links, profile);
            var reference = new global::TieMotion(Vector3.Zero, center, links);
            float maxGap = 0;
            for (int n = 0; n <= hz * 6; ++n)
            {
                float t = (float)n / hz;
                var knot = new Vector3(.08f * (float)Math.Sin(3 * t), 0, .1f * (float)Math.Sin(t));
                var torso = Quaternion.CreateFromYawPitchRoll(0, (float)Math.Sin(t), .2f * (float)Math.Cos(2 * t));
                float dt = n == 0 ? 0 : n == hz * 6 ? .8f : 1f / hz;
                current.Step(dt, knot, torso);
                reference.Step(dt, knot, torso);
                Check(current.Tip == reference.Tip && current.Speed == reference.Speed, $"tie mismatch {hz} Hz {n}");
                for (int i = 0; i < 4; i++)
                    Check(current.Direction[i] == reference.Direction[i] &&
                          Math.Abs(current.Direction[i].Length() - 1) < .00001f, "tie direction");
                for (int i = 0; i < 2; i++)
                    Check(current.Gap[i] == reference.Gap[i] && current.Gap[i] >= -.000001f, "tie gap");
                maxGap = Math.Max(maxGap, current.Gap[1]);
            }
            Check(maxGap > .015f, "missing release");
        }

        static void Main(string[] args)
        {
            var profile = JsonConvert.DeserializeObject<StageMotionProfile>(File.ReadAllText(args[0]));
            profile.Validate();
            var csv = File.ReadAllLines(args[1]);
            Check(csv.Length == 5700, "expected 5699 samples");
            CompareHair(profile.hair, csv, HairKind.Fall, rear);
            CompareHair(profile.hair, csv, HairKind.Fall, side);
            CompareHair(profile.hair, csv, HairKind.Lock, front);
            CompareHair(profile.hair, csv, HairKind.Flick, flick);
            CompareHair(profile.hair, csv, HairKind.Bangs, fringe);
            foreach (int hz in new[] { 30, 60, 120 }) CompareTie(profile.tie, hz);
            try
            {
                new TieMotion(Vector3.Zero, Vector3.UnitX, links, profile.tie);
                throw new Exception("expected invalid contact");
            }
            catch (InvalidDataException e) when (e.Message.Contains("TieChest") && e.Message.Contains("Tie01")) { }
            Console.WriteLine("PASS hair: 5 strands x 5699 poses + 2 holds each. Tie: 30/60/120 Hz, zero time, long gap, invalid contact.");
        }
    }
}
