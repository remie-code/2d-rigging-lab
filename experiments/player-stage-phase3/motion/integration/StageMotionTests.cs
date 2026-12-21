using System;
using System.Collections.Generic;
using System.Globalization;
using RiggingLab.Stage3D.Format;
using RiggingLab.Stage3D.Input;
using RiggingLab.Stage3D.Motion;
using UnityEngine;

public static class StageMotionTests
{
    const float Step = 1 / 60f;
    static readonly Vector3 Front = new Vector3(0, 0, 179);
    static readonly Vector3 Position = new Vector3(.1f, .2f, .3f);
    static readonly Vector3 Eye = new Vector3(4, 5, 0);

    static StageInputSample Sample(float roll, float blink = 0, bool tracked = true, long revision = 1,
                                   bool valid = true, float neutral = 179)
    {
        var center = new StageInputCalibration(revision, valid, new Vector3(0, 0, neutral), Position, Eye, Eye);
        var weights = new Dictionary<string, float> { ["eyeBlink_L"] = blink, ["eyeBlink_R"] = blink };
        return new StageInputSample(1, 0, tracked, new Vector3(0, 0, roll), Position, Eye, Eye, weights, center);
    }

    static StageInputFrame Fresh(StageInputSample s) => new StageInputFrame(StageInputState.Tracking, true, 0, s);
    static float Field(string row, int column) => float.Parse(row.Split(',')[column], CultureInfo.InvariantCulture);
    static float Head(StageMotion m) => Field(m.Body.CsvRow, 13);
    static float Lid(StageMotion m) => Field(m.Face.CsvRow, 2);
    static void Check(bool ok, string reason)
    {
        if (!ok) throw new Exception(reason);
    }

    static StageBindings Bind()
    {
        var rig = new StageBindings();
        foreach (var key in new[] { "Hips", "Spine", "Chest", "Neck", "Head" }) rig.Bones.Add(key, new Transform());
        foreach (var role in new[] { "UpperLeg", "Shoulder", "UpperArm", "LowerArm", "Hand", "Eye" })
            foreach (var side in new[] { ".L", ".R" })
                rig.Bones.Add(role + side, new Transform { parent = rig.Bones["Head"] });
        var skin = rig.Renderers["Portrait"] = new SkinnedMeshRenderer();
        int index = 17;
        foreach (var name in new[] { "EyeSmile", "Mouth_A", "Mouth_I", "Blink", "Mouth_U", "Mouth_E", "Mouth_O" })
        {
            rig.Shapes.Add(name, index);
            rig.ShapeRenderers.Add(name, skin);
            skin.SetBlendShapeWeight(index++, 3);
        }
        return rig;
    }

    static void CalibratedEyes(StageMotionProfile profile)
    {
        var rig = Bind();
        var m = new StageMotion(new Transform(), rig, profile);
        var eyes = new StageBlinkCalibration(.1, .5, .2, .8);
        var center = new StageInputCalibration(1, true, Front, Position, Eye, Eye);
        var gaze = new Vector3(Eye.x + 9, Eye.y + 14, 0);
        float Weight(string role) => rig.Renderers["Portrait"].GetBlendShapeWeight(rig.Shapes[role]) / 100;
        void Tick(float left, float right, float smile = 0, bool mirror = false, float dt = Step)
        {
            var w = new Dictionary<string, float> {
                ["eyeBlink_L"] = left, ["eyeBlink_R"] = right,
                ["mouthSmile_L"] = smile, ["mouthSmile_R"] = smile
            };
            var sample = new StageInputSample(1, 0, true, Front, Position, gaze, gaze, w, center, mirror, eyes);
            m.Tick(Fresh(sample), dt);
            Check(Weight("Blink") + Weight("EyeSmile") <= 1.000001f, "Lids exceeded shape budget");
        }
        void Hold(float left, float right, float expected, float smile = 0, bool mirror = false)
        {
            for (int i = 0; i < 60; ++i) Tick(left, right, smile, mirror);
            Check(Math.Abs(Weight("Blink") - expected) < .00001, $"Closure for {left}/{right}: {Weight("Blink")}");
        }

        Hold(.05f, .1f, 0);
        Hold(.26f, .44f, .46f); // No boost at 40%.
        Hold(.14f, .26f, .255625f); // 10% calibrated closure, both eyes.
        Check(Math.Abs(Field(m.Face.CsvRow, 1) - 9 * Math.Tanh(1)) < .0001, "Weak closure hid gaze");
        Hold(.9f, .1f, .5f);
        Hold(.9f, .1f, .5f, mirror: true);
        Check(Field(m.Face.CsvRow, 1) < 0, "Mirrored gaze did not turn");
        Hold(.05f, .9f, .5f);
        Hold(.3f, .35f, .4751953125f); // L = .5, R = .25 before gain
        var calibrated = eyes;
        eyes = StageBlinkCalibration.Default;
        Hold(.3f, .35f, .4040234375f); // The current sample can change eye calibration without recentering the head.
        eyes = calibrated;
        Hold(.9f, .9f, 1);
        Check(Field(m.Face.CsvRow, 0) == 0 && Field(m.Face.CsvRow, 1) == 0, "Closed eyes retained gaze");
        Tick(0, 0, dt: .011f);
        double opening = Math.Exp(-.011 / .026);
        Check(Math.Abs(Weight("Blink") - opening) < .00001, "Opening rate");
        Tick(.9f, .9f, dt: .019f);
        Check(Math.Abs(Weight("Blink") - (1 - (1 - opening) * Math.Exp(-.019 / .014))) < .00001, "Closing rate");
        Hold(.9f, .9f, .5f, smile: .325f);
        Check(Math.Abs(Weight("EyeSmile") - .5f) < .00001, "Smile did not share closure");
        Hold(.9f, .9f, 0, smile: .7f);
        Check(Weight("EyeSmile") > .9999f, "Full smile");

        Hold(.3f, .35f, .4751953125f);
        m.Tick(new StageInputFrame(StageInputState.Stale, false, .08, null), .08f);
        Check(Math.Abs(Weight("Blink") - .4751953125f) < .00001, "Calibrated hold");
        m.Tick(new StageInputFrame(StageInputState.Disconnected, false, .5, null), .42f);
        float released = Weight("Blink");
        Check(Math.Abs(released - .4751953125 * Math.Exp(-3)) < .00001, "Calibrated release");
        Tick(.3f, .35f);
        Check(Weight("Blink") > released && Weight("Blink") < .15f, "Calibrated recovery jump");
        Hold(.3f, .35f, .4751953125f);

        profile.face.blinkSensitivity = .75f;
        Hold(.9f, .1f, .375f);
        Hold(.05f, .9f, .375f);
        Hold(.9f, .9f, .75f);
        profile.face.blinkSensitivity = 0;
        Hold(.14f, .26f, 0);
        Hold(.9f, .9f, 0);
        profile.face.blinkSensitivity = 2;
        Hold(.9f, .9f, 1);
        profile.face.blinkSensitivity = 1.15f;
        Console.WriteLine("PASS asymmetric calibration, sensitivity, mirror, gaze, smile, lid rates, loss and recovery");
    }

    public static void Run(StageMotionProfile profile)
    {
        profile.Validate();
        CalibratedEyes(profile);
        var rig = Bind();
        var m = new StageMotion(new Transform(), rig, profile);
        var initialHair = m.Hair;
        var initialTie = m.Tie;
        Check(initialHair != null && initialTie != null, "Rig validation deferred until input");
        var skin = rig.Renderers["Portrait"];
        float Blink() => skin.GetBlendShapeWeight(rig.Shapes["Blink"]);
        m.Tick(default, Step);
        m.Tick(Fresh(Sample(0, valid: false)), Step);
        Check(m.Body == null && Blink() == 3, "Waiting or uncalibrated input changed rest pose");
        m.Tick(new StageInputFrame(StageInputState.Untracked, true, 0, Sample(90, 1, false)), .007f);
        Check(m.Hair == initialHair && m.Tie == initialTie, "Initial dynamics replaced on first sample");
        Check(Field(m.Body.CsvRow, 0) == .007f && Head(m) == 0 && Lid(m) == 0, "First untracked dt");
        m.Reset();
        for (int i = 0; i < 60; ++i) m.Tick(Fresh(Sample(-179, 1)), Step);
        Check(Math.Abs(Head(m) - 2) < .001 && Blink() > 99 && rig.Bones["Hips"].position.Equals(default(Vector3)),
              "Shortest angle, calibrated position or shape role");
        var oldHair = m.Hair;
        m.Tick(new StageInputFrame(StageInputState.Tracking, false, .04, Sample(0)), .04f);
        m.Tick(new StageInputFrame(StageInputState.Untracked, true, .08, Sample(0, 0, false)), .04f);
        Check(Lid(m) == 1 && Field(m.Body.CsvRow, 0) == .08f, "Hold or duplicate time");
        m.Tick(new StageInputFrame(StageInputState.Stale, true, .25, Sample(0, 1)), .17f);
        Check(Math.Abs(Lid(m) - Math.Exp(-.17/.14)) < .0001 && Head(m) == 2, "Stale sample or early release");
        m.Tick(new StageInputFrame(StageInputState.Disconnected, false, .65, null), .4f);
        Check(Math.Abs(Head(m) - 2 * Math.Exp(-1)) < .0001 && Field(m.Body.CsvRow, 0) == .65f,
              "Disconnected decay or double-counted age");
        m.Tick(Fresh(Sample(149, 1)), Step);
        Check(m.Hair == oldHair && Head(m) > -3 && Lid(m) < .3f, "Recovery jump or reset");
        m.Tick(Fresh(Sample(149, revision: 2, neutral: 149)), Step);
        Check(m.Hair != oldHair && Head(m) == 0 && Lid(m) == 0 && m.Hair.Seconds == Step &&
              m.Tie.Seconds == Step, "Calibration revision retained old dynamics");
        m.Tick(Fresh(Sample(0, 1, revision: 2, valid: false)), Step);
        Check(m.Body == null && Blink() == 3 && rig.Bones["Head"].rotation.Equals(Quaternion.Euler(0, 0, 0)),
              "Invalid calibration failed to restore authored pose");
        m.Tick(Fresh(Sample(149, 1)), 90);
        Check(Head(m) > -3 && Lid(m) < .3f, "Stall passed into active observation filters");
        Console.WriteLine("PASS calibration, angle wrap, explicit loss, stale, disconnect, recovery, stall");

        m.Reset();
        var delayed = Sample(-179, 1);
        for (int i = 0; i < 60; ++i)
            m.Tick(new StageInputFrame(StageInputState.Tracking, true, .09, delayed), Step);
        m.Tick(new StageInputFrame(StageInputState.Stale, false, .11, delayed), .02f);
        Check(Field(m.Body.CsvRow, 0) == .11f && Math.Abs(Lid(m) - Math.Exp(-.03/.14)) < .0001,
              "Observation age missing from first loss");
        m.Tick(new StageInputFrame(StageInputState.Disconnected, false, .31, delayed), .2f);
        Check(Field(m.Body.CsvRow, 0) == .31f && Math.Abs(Lid(m) - Math.Exp(-.23/.14)) < .0001 &&
              Math.Abs(Head(m) - 2 * Math.Exp(-.06/.4)) < .0001, "Age counted again or body loss delayed");
        Check(Math.Abs(m.Hair.Seconds - 1.22) < .0001 && m.Tie.Seconds == m.Hair.Seconds &&
              Math.Abs(Field(m.Body.CsvRow, 1) - Math.Sin(1.22 * 2 * Math.PI / 4.6)) < .0001,
              "Age advanced the physical rig");
        Console.WriteLine("PASS 90 ms pre-existing observation age consumed once");

        var baseline = new StageMotion(new Transform(), Bind(), profile);
        m.Reset();
        m.Tick(Fresh(Sample(Front.z)), Step);
        baseline.Tick(Fresh(Sample(Front.z)), Step);
        var next = Sample(149, 1);
        for (int n = 0; n < 6; ++n)
        {
            for (int i = 1; i < 4; ++i)
                m.Tick(new StageInputFrame(StageInputState.Tracking, false, i/120d, next), 1/120f);
            m.Tick(Fresh(next), 1/120f);
            baseline.Tick(Fresh(next), 1/30f);
            Check(Math.Abs(Head(m) - Head(baseline)) < .0001 && Math.Abs(Lid(m) - Lid(baseline)) < .0001,
                  "Observation filters slowed down at 120 Hz");
            Check(Math.Abs(Field(m.Body.CsvRow, 1) - Field(baseline.Body.CsvRow, 1)) < .0001 &&
                  Math.Abs(m.Hair.Seconds - baseline.Hair.Seconds) < .0001 && m.Tie.Seconds == m.Hair.Seconds,
                  "Breath, hair or tie advanced twice");
        }
        Console.WriteLine("PASS 30 Hz input at 30 and 120 Hz render ticks");
    }
}
