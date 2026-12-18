# Run with pwsh -File after motion.py. No Unity, sockets or output files.
$ErrorActionPreference = 'Stop'
$source = Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot 'BodyMotion.cs')
$test = @'
public static class BodyMotionTests
{
    static void Check(bool passed, string label)
    {
        if (!passed) throw new Exception(label);
    }

    static Vector3 Read(string[] row, int start)
    {
        float F(int i) => float.Parse(row[start+i], System.Globalization.CultureInfo.InvariantCulture);
        return new Vector3(F(0), F(1), F(2));
    }

    public static string Run(string input, string neutral)
    {
        var zero = Vector3.Zero;
        var pose = new BodyMotion();
        for (int i = 0; i < 600; i++)
        {
            pose.Step(true, zero, zero, 1/60f);
            Check(pose.Head == zero && pose.Shift == zero && Math.Abs(pose.Chest.X) <= .27f,
                  "idle gesture or drift");
        }
        foreach (int sign in new[] {-1, 1})
        {
            var tilt = new Vector3(0, 0, 35 * sign);
            var pos = new Vector3(-.09f * sign, 0, 0);
            for (int i = 0; i < 90; i++) pose.Step(true, tilt, pos, 1/60f);
            var opposite = sign > 0 ? pose.Right : pose.Left;
            var near = sign > 0 ? pose.Left : pose.Right;
            Check(sign * pose.Chest.Z > 6 && sign * pose.Neck.Z > 15 &&
                  sign * (opposite.Shoulder.Z - near.Shoulder.Z) > 2, "opposite clavicle");
        }
        var held = pose.Head;
        for (int i = 0; i < 14; i++) pose.Step(false, -held, zero, 1/60f);
        Check(pose.Head == held, "brief loss");
        for (int i = 0; i < 240; i++) pose.Step(false, -held, zero, 1/60f);
        Check(pose.Head.Length() < .01f && pose.Chest.Length() < .28f, "long loss");
        pose.Step(true, -held, zero, 1/60f);
        Check(pose.Head.Length() < 3, "recovery jump");

        var origin = System.IO.File.ReadAllLines(neutral)[1].Split(',');
        int count = 0, missing = 0, segment = 0;
        float time = 0, maxRoll = 0, minRoll = 0, maxTilt = 0, maxTuck = 0, maxSpeed = 0;
        foreach (var line in System.IO.File.ReadLines(input))
        {
            if (line.StartsWith("capture,")) continue;
            var row = line.Split(',');
            if (segment != int.Parse(row[1]))
            {
                segment = int.Parse(row[1]);
                pose = new BodyMotion();
                time = 0;
            }
            var before = pose.Head;
            float next = float.Parse(row[2], System.Globalization.CultureInfo.InvariantCulture);
            float dt = next - time;
            time = next;
            count++;
            if (row[3] == "0") missing++;
            pose.Step(row[3] == "1", Read(row, 4) - Read(origin, 3), Read(row, 7) - Read(origin, 6), dt);
            maxSpeed = Math.Max(maxSpeed, (pose.Head - before).Length() / dt);
            Check(dt > 0 && maxSpeed < 270 && pose.Head.Length() < 55 && pose.Neck.Length() < 56
                && pose.Left.Upper.Length() < 15 && pose.Right.Upper.Length() < 15, "bounds at row " + count);
            if (segment == 2)
            {
                maxRoll = Math.Max(pose.Head.Z, maxRoll);
                minRoll = Math.Min(pose.Head.Z, minRoll);
                maxTilt = Math.Max(Math.Abs(pose.Chest.Z), maxTilt);
            }
            if (segment == 3 && time > 4) Check(pose.Head.Length() < .05f, "stale yaw");
            if (segment == 5 && time > 2 && time < 2.3f)
            {
                maxTuck = Math.Max(maxTuck, pose.Tuck);
                Check(pose.Chest.X > 19 && pose.Hips.X > 6 && pose.Neck.X > 45 &&
                      pose.Left.Upper.X < 6 && pose.Left.Lower.X < 0, "low approach");
            }
            if (segment == 5 && time > 4 && time < 4.4f)
                Check(Math.Abs(pose.Hips.X - pose.Spine.X) < .01f && pose.Chest.X < -5.9f,
                      "waist extension on retreat");
            if (segment == 5 && time > 6 && time < 6.1f)
                Check(pose.Head.X < -7 && pose.Tuck < 2, "upward approach");
        }
        Check(count == 5699 && missing == 677 && segment == 7, "recording set");
        Check(maxRoll > 35 && minRoll < -35 && maxTilt > 8 && maxTuck > 9, "motion range");
        return FormattableString.Invariant($"PASS samples={count} lost={missing} roll={minRoll:F2}..{maxRoll:F2} chestRollAbs={maxTilt:F2} tuck={maxTuck:F2} maxEulerRate={maxSpeed:F2}");
    }
}
'@
Add-Type -TypeDefinition ($source + "`n" + $test)
$motion = Join-Path $PSScriptRoot '../../local/motion'
[BodyMotionTests]::Run((Join-Path $motion 'input.csv'), (Join-Path $motion 'neutral.csv'))
