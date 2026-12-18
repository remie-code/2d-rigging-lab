# Run after Wave 2 replay. Pure C#, no Unity process or generated output.
$ErrorActionPreference = 'Stop'
$source = Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot 'HairMotion.cs')
$test = @'
public static class HairTests
{
    static void Check(bool ok, string label)
    {
        if (!ok) throw new Exception(label);
    }

    // Remie17Knot bind positions in metres, rounded to 0.1 mm.
    static readonly Vector3 head = new(0, 1.3806f, -.0144f);
    static readonly Vector3 neck = new(0, 1.3374f, -.0192f);
    static readonly Vector3 chest = new(0, 1.1238f, -.0192f);
    static readonly Vector3[] rear = {
        new(0,1.462f,-.128f),new(0,1.347f,-.148f),new(0,1.232f,-.1626f),
        new(0,1.1112f,-.1761f),new(0,.9793f,-.1866f),new(0,.8358f,-.194f),new(0,.6948f,-.163f)
    };
    static readonly Vector3[] side = {
        new(.113f,1.462f,-.034f),new(.145f,1.347f,-.091f),new(.16f,1.232f,-.1036f),
        new(.172f,1.1112f,-.1151f),new(.183f,.9793f,-.1196f),new(.1745f,.8358f,-.121f),new(.1439f,.6948f,-.114f)
    };
    static readonly Vector3[] front = {
        new(-.097f,1.487f,.043f),new(-.1f,1.396f,.061f),new(-.101f,1.315f,.108f),
        new(-.086f,1.242f,.133f),new(-.0591f,1.173f,.129f)
    };
    static readonly Vector3[] flick = {
        new(-.112f,1.466f,-.008f),new(-.14f,1.389f,-.003f),new(-.186f,1.334f,-.025f),new(-.235f,1.302f,-.043f)
    };
    static readonly Vector3[] fringe = {
        new(0,1.58f,.079f),new(0,1.523f,.092f),new(0,1.467f,.091f)
    };

    // Freeze an independently advanced copy. A slow return without crossing
    // equilibrium or a persistent oscillation both fail this check.
    static void Hold(HairMotion strand, Vector3 root, Quaternion skull, Vector3 pivot,
                     Quaternion torso, int sample)
    {
        var x = new float[181];
        x[0] = strand.Tip.X;
        for (int i = 1; i <= 360; i++)
        {
            strand.Step(1f/60, root, skull, pivot, torso);
            if (i < x.Length) x[i] = strand.Tip.X;
            if (i >= 180) Check(strand.Lag < .002f, "late swing " + sample);
        }
        float restX = strand.Tip.X;
        float sign = Math.Sign(x[0]-restX);
        int peak = 0;
        for (int i = 1; i < x.Length; i++)
            if (sign * (x[i]-x[peak]) < 0) peak = i;
        float first = sign * (restX - x[peak]), second = 0;
        for (int i = peak; i < x.Length; i++) second = Math.Max(second, sign*(x[i]-restX));
        Check(sign * (x[0]-x[3]) > .004f && first > .02f, "no follow through");
        Check(second > .005f && second < .5f * first, "weak or unbounded return");
        Check(strand.Kind == HairKind.Fall ? peak >= 24 && peak <= 38 : peak >= 12 && peak <= 23,
              "different lengths must swing at different rates");
        Console.WriteLine(FormattableString.Invariant($"hold 2-{sample:D4} {strand.Kind} rootX={root.X:F3} peak={peak/60f:F3}s crossing={1000*first:F2}mm return={1000*second:F2}mm"));
    }

    public static string Run(string path)
    {
        var id = Quaternion.Identity;
        float Response(int hz, bool original)
        {
            var tail = new HairMotion(HairKind.Fall, rear, original);
            float peak = 0;
            for (int i = 0; i < 3 * hz; i++)
            {
                tail.Step(1f/hz, rear[0]+.05f*Vector3.UnitX, id, chest, id);
                if (i == 0) Check(tail.Lag > .01f, "no inertia");
                if (i >= hz) Check(tail.Lag < .002f, "lingering bounce");
                peak = Math.Max(peak, tail.Tip.X - .05f);
            }
            Check(tail.Lag < .00001f, "damping");
            return peak;
        }
        float oldPeak = Response(60, true), overshoot = Response(60, false);
        Check(Math.Abs(oldPeak - .00171f) < .00002f, "original response");
        Check(overshoot > oldPeak && overshoot < .015f, "bounded follow through");
        foreach (int hz in new[] {30,120})
            Check(Math.Abs(Response(hz, false) - overshoot) < .0002f, "frame rate dependence");
        // Translate the support at fixed speed, stop and track the free motion.
        float[] Swing(int hz)
        {
            var tail = new HairMotion(HairKind.Fall, rear, pendulum: true);
            var trajectory = new float[90];
            for (int tick = 1; tick <= hz * 3; tick++)
            {
                var travel = Math.Min(.06f, .15f * tick / hz);
                tail.Step(1f/hz, rear[0] + travel*Vector3.UnitX, id, chest, id);
                if (tick % (hz/30) == 0) trajectory[tick/(hz/30) - 1] = tail.Tip.X;
            }
            return trajectory;
        }
        var path60 = Swing(60);
        foreach (int hz in new[] {30,120})
        {
            var test = Swing(hz);
            for (int i = 0; i < path60.Length; i++)
                Check(Math.Abs(test[i]-path60[i]) < .001f, "pendulum frame rate dependence");
        }
        double fallOld = 0, fallNew = 0, lockOld = 0, lockNew = 0;
        int rows = 0, checks = 0, holds = 0;
        float maxLag = 0, maxJump = 0;
        var csv = System.IO.File.ReadAllLines(path);
        var header = csv[0].Split(',');
        var tests = new[] { (HairKind.Fall, rear), (HairKind.Fall, side), (HairKind.Lock, front),
                            (HairKind.Flick, flick), (HairKind.Bangs, fringe) };
        foreach (var (kind, bind) in tests)
        foreach (int sign in new[] {-1, 1})
        {
            var points = Array.ConvertAll(bind, p => p * new Vector3(sign,1,1));
            var motion = new HairMotion(kind, points);
            var original = new HairMotion(kind, points, true);
            var pendulum = new HairMotion(kind, points, pendulum: true);
            foreach (var strand in new[] {motion, pendulum})
            {
                for (int i = 0; i < 120; i++) strand.Step(1f/60, points[0], id, chest, id);
                Check(Vector3.Distance(strand.Tip, points[^1]) < .0001f, "idle drift " + kind);
            }
            var stops = new[] {156, 288};
            var copies = Array.ConvertAll(stops, _ => new HairMotion(kind, points, pendulum: true));
            int sample = 0;
            string segment = "";
            for (int i = 1; i < csv.Length; i++)
            {
                var row = csv[i].Split(',');
                float F(string name) => float.Parse(row[Array.IndexOf(header,name)], System.Globalization.CultureInfo.InvariantCulture);
                Quaternion Rotation(string bone) => Quaternion.CreateFromYawPitchRoll(
                    F("body_"+bone+"_yaw")*MathF.PI/180, F("body_"+bone+"_pitch")*MathF.PI/180,
                    F("body_"+bone+"_roll")*MathF.PI/180);
                var skull = Rotation("head");
                var torso = Rotation("chest");
                var origin = new Vector3(F("body_head_x"), F("body_head_y"), F("body_head_z"));
                var pivot = origin + Vector3.Transform(neck-head, Rotation("neck")) + Vector3.Transform(chest-neck, torso);
                if (segment != row[0])
                {
                    motion = new HairMotion(kind, points);
                    original = new HairMotion(kind, points, true);
                    pendulum = new HairMotion(kind, points, pendulum: true);
                    sample = 0;
                }
                var before = motion.Tip;
                var previousSwing = pendulum.Tip;
                var root = origin + Vector3.Transform(points[0]-head, skull);
                motion.Step(F("dt"), root, skull, pivot, torso);
                original.Step(F("dt"), root, skull, pivot, torso);
                pendulum.Step(F("dt"), root, skull, pivot, torso);
                if (row[0] == "2" && (kind == HairKind.Lock || (bind == rear && sign == 1)))
                {
                    for (int j = 0; j < stops.Length; j++)
                    {
                        if (sample > stops[j]) continue;
                        copies[j].Step(F("dt"), root, skull, pivot, torso);
                        if (sample != stops[j]) continue;
                        Hold(copies[j], root, skull, pivot, torso, sample);
                        holds++;
                    }
                }
                sample++;
                if (kind == HairKind.Bangs)
                    Check(original.Tip == motion.Tip && motion.Tip == pendulum.Tip, "fringe changed");
                if (row[0] == "6" || row[0] == "7")
                {
                    if (kind == HairKind.Fall) { fallOld += original.Lag; fallNew += motion.Lag; }
                    if (kind == HairKind.Lock) { lockOld += original.Lag; lockNew += motion.Lag; }
                }
                foreach (var strand in new[] {motion, pendulum})
                {
                    for (int j = 1; j < points.Length; j++)
                    {
                        float err = Vector3.Distance(strand.Points[j-1], strand.Points[j]) - Vector3.Distance(points[j-1], points[j]);
                        Check(Math.Abs(err) < 1e-5f, "link length " + i);
                        checks++;
                    }
                    var tip = Vector3.Transform(strand.Tip - pivot, Quaternion.Conjugate(torso));
                    if (kind == HairKind.Fall) Check(tip.Z < -.08f, "behind torso " + i);
                    if (kind == HairKind.Lock) Check(tip.Z > .10f, "ahead of torso " + i);
                    maxLag = Math.Max(maxLag, strand.Lag);
                }
                if (segment == row[0])
                    maxJump = Math.Max(maxJump, Math.Max(Vector3.Distance(before,motion.Tip),
                                                         Vector3.Distance(previousSwing,pendulum.Tip)));
                segment = row[0];
            }
            rows = csv.Length-1;
        }
        Check(rows > 0 && maxJump < .08f, "discontinuity " + maxJump);
        Check(holds == 6, "missing frozen poses");
        Check(fallNew > fallOld * 2 && lockNew > lockOld * 2, "too little change in conversation");
        return FormattableString.Invariant($"PASS samples={rows} lengths={checks} maxLag={maxLag:F5}m maxTipStep={maxJump:F5}m overshoot={oldPeak:F5}->{overshoot:F5}m conversationLag=fall:{fallNew/fallOld:F2}x lock:{lockNew/lockOld:F2}x");
    }
}
'@
Add-Type -TypeDefinition ($source + "`n" + $test)
[HairTests]::Run((Join-Path $PSScriptRoot '../../local/motion/samples.csv'))
