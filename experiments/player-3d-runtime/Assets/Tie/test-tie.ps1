# Standalone dynamics. Uses the authored v31 knot-review geometry in metres.
$ErrorActionPreference = 'Stop'
$source = Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot 'TieMotion.cs')
$test = @'
public static class TieTests
{
    static readonly Vector3[] Links = {
        new Vector3(0, -.0596f, .042f), new Vector3(0, -.091f, .007f),
        new Vector3(0, -.073f, .008f), new Vector3(0, -.066f, .004f)
    };

    static void Check(bool ok, string label)
    {
        if (!ok) throw new Exception(label);
    }

    static TieMotion Make() => new TieMotion(Vector3.Zero, new Vector3(0, -.1191f, -.0974f), Links);

    static void Frame(TieMotion tie, float dt, float pitch, float roll, float shift = 0)
    {
        const float rad = (float)Math.PI / 180;
        var chest = Quaternion.CreateFromYawPitchRoll(0, pitch * rad, roll * rad);
        tie.Step(dt, new Vector3(shift, 0, 0), chest);
        var world = Vector3.Zero;
        for (int i = 0; i < Links.Length; i++)
        {
            world += tie.Direction[i] * Links[i].Length();
            Check(Math.Abs(tie.Direction[i].Length() - 1) < .00001f, "link stretch");
        }
        Check(Vector3.Distance(Vector3.Transform(tie.Tip, chest), world) < .00001f, "frame");
        Check(tie.Gap[0] >= -.000001f && tie.Gap[1] >= -.000001f, "chest penetration");
        Check(tie.Tip.Z >= .03599f && tie.Tip.Length() < .304f, "waist and length");
    }

    public static string Run()
    {
        foreach (int hz in new[] { 30, 60, 120 })
        {
            var tie = Make();
            float dt = 1f / hz;
            for (int i = 0; i < hz; i++) Frame(tie, dt, 0, 0);
            var rest = tie.Tip;
            Check(Math.Abs(rest.Z - .0544f) < .002f && tie.Speed < .0001f, "rest");
            for (int i = 1; i <= hz; i++) Frame(tie, dt, 21 * i * dt, 0);
            for (int i = 0; i < hz; i++) Frame(tie, dt, 21, 0);
            Check(tie.Gap[0] < .0001f && tie.Gap[1] > .015f && tie.Tip.Z > .11f, "partial release");
            for (int i = 1; i <= hz; i++) Frame(tie, dt, 21 + 38 * i * dt, 0);
            for (int i = 0; i < 2 * hz; i++) Frame(tie, dt, 59, 0);
            Check(tie.Gap[0] > .015f && Math.Abs(tie.Direction[0].Z) < .01f &&
                  Math.Abs(tie.Tip.Z - .257f) < .006f, "gravity below knot");
            for (int i = 1; i <= hz; i++) Frame(tie, dt, 59 - 66 * i * dt, 0);
            for (int i = 0; i < hz; i++) Frame(tie, dt, -7, 0);
            Check(tie.Gap[1] < .0001f && tie.Tip.Z < rest.Z, "backward contact");
            for (int i = 1; i <= hz; i++) Frame(tie, dt, -7 + 7 * i * dt, 10 * i * dt);
            Check(tie.Tip.X < -.035f, "roll");
            for (int i = 1; i <= hz; i++) Frame(tie, dt, 0, 10 - 20 * i * dt);
            Check(tie.Tip.X > .035f, "reverse roll");
            for (int i = 1; i <= hz; i++) Frame(tie, dt, 0, -10 + 10 * i * dt);
            for (int i = 0; i < 2 * hz; i++) Frame(tie, dt, 0, 0);
            for (int i = 1; i <= hz / 5; i++) Frame(tie, dt, 0, 0, .4f * i * dt);
            Check(tie.Tip.X < -.006f, "tip trails lateral motion");
            float rebound = 0;
            for (int i = 0; i < 2 * hz; i++)
            {
                Frame(tie, dt, 0, 0, .08f);
                rebound = Math.Max(rebound, tie.Tip.X);
            }
            Check(rebound > .002f && rebound < .05f, "overshoot");
            Check(Vector3.Distance(tie.Tip, rest) < .0005f && tie.Speed < .001f, "settled");
            var last = tie.Tip;
            tie.Step(0, Vector3.Zero, Quaternion.Identity);
            Check(tie.Tip == last, "zero time");
            Frame(tie, .8f, 5, -4);
        }
        return "PASS 30/60/120 Hz: contact, release, roll, lag, rebound, settling, time gaps";
    }
}
'@
Add-Type -TypeDefinition ($source + "`n" + $test)
[TieTests]::Run()
