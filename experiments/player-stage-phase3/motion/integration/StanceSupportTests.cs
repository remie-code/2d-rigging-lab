using System;
using RiggingLab.Stage3D.Format;
using RiggingLab.Stage3D.Input;
using RiggingLab.Stage3D.Motion;
using UnityEngine;

public static partial class StageMotionTests
{
    public static void LongStance(StageMotionProfile profile)
    {
        var rig = Bind(true);
        var motion = new StageMotion(new Transform(), rig, profile);
        var neutral = new StageInputCalibration(1, true, default, default, Eye, Eye);
        var weights = new System.Collections.Generic.Dictionary<string, float>();
        StageInputSample Pose(float x) => new StageInputSample(1, 0, true, default,
            new Vector3(x, 0, 0), Eye, Eye, weights, neutral);
        var still = Pose(0);
        var hips = rig.Bones["Hips"];
        var left = rig.Bones["Foot.L"];
        var right = rig.Bones["Foot.R"];
        var leftStart = left.position;
        var rightStart = right.position;
        foreach (int side in new[] { 0, 1, -1 })
        {
            var lean = Pose(side * .13f);
            for (int i = 0; i < 60; ++i) motion.Tick(Fresh(lean), Step);
            for (int i = 0; i < 20 * 60; ++i) motion.Tick(Fresh(still), Step);
            float x = hips.position.x;
            Check(side == 0 ? x == 0 : x * side > .030f, "wrong supporting leg");
            foreach (bool disconnected in new[] { false, true })
            {
                float drift = 0, slip = 0;
                for (int i = 0; i < 600 * 60; ++i)
                {
                    var input = disconnected
                        ? new StageInputFrame(StageInputState.Disconnected, false, (i + 1) / 60d, null)
                        : new StageInputFrame(StageInputState.Tracking, i % 2 == 0, i % 2 * Step, still);
                    motion.Tick(input, Step);
                    drift = Math.Max(drift, Math.Abs(hips.position.x - x));
                    slip = Math.Max(slip, Math.Max(Vector3.Distance(leftStart, left.position),
                        Vector3.Distance(rightStart, right.position)));
                }
                Console.WriteLine($"600 s, disconnected={disconnected}, hip X {1000*x:F4} mm, " +
                    $"maximum drift {1000*drift:F6} mm, maximum foot error {1000*slip:F6} mm");
                Check(drift < .000001f && slip < .00005f, "long hold changed support or moved a foot");
            }
        }
        Console.WriteLine("PASS 216000 held frames at 60 Hz, centre and both sides, tracked then disconnected");
    }

    static void SupportContinuity(StageMotionProfile profile)
    {
        var linked = new StageMotion(new Transform(), Bind(true), profile);
        var neutral = new StageInputCalibration(1, true, default, default, Eye, Eye);
        var weights = new System.Collections.Generic.Dictionary<string, float>();
        void Hold(StageMotion motion, float x, int frames, float yaw = 0)
        {
            var sample = new StageInputSample(1, 0, true, new Vector3(0, yaw, 0),
                new Vector3(x, 0, 0), Eye, Eye, weights, neutral);
            for (int i = 0; i < frames; ++i)
            {
                // 30 Hz camera and 60 Hz render loop.
                motion.Tick(new StageInputFrame(StageInputState.Tracking, i % 2 == 0, i % 2 * Step, sample), Step);
                Check(motion.Body.FootSlipMm < .05f, "support transfer lifted a foot");
            }
        }

        Hold(linked, 0, 60, 38);
        Hold(linked, .075f, 90, 38);
        Hold(linked, 0, 90, 38);
        Hold(linked, -.13f, 4);
        Hold(linked, 0, 180);
        Check(linked.Body.StanceTargetM == 0, "neck turn or brief excursion committed support");
        foreach (int direction in new[] { 1, -1 })
        {
            float previous = linked.Body.StanceShiftM;
            Hold(linked, direction * .13f, 1);
            Check(Math.Abs(linked.Body.StanceShiftM - previous) < .001f, "support jumped on first movement");
            Hold(linked, direction * .13f, 60);
            Hold(linked, 0, 240);
            float retained = linked.Body.StanceShiftM * direction;
            Check(retained > .030f && retained < .035f, $"insufficient retained shift {retained} m");
            Console.WriteLine($"PASS linked side {direction}, retained {retained * 1000:F2} mm after 4 s centred");
        }
    }

    static void SupportLifecycle(StageMotionProfile profile)
    {
        var active = Bind(true);
        var plain = Bind(true);
        var motion = new StageMotion(new Transform(), active, profile);
        var baseline = new StageMotion(new Transform(), plain, profile, false);
        var weights = new System.Collections.Generic.Dictionary<string, float> {
            ["eyeBlink_L"] = 1, ["eyeBlink_R"] = 1
        };
        void Tick(float x, int frames = 1, bool mirror = false, bool enabled = true,
            StageInputState state = StageInputState.Tracking, long revision = 1)
        {
            var neutral = new StageInputCalibration(revision, true, default, default, Eye, Eye);
            bool fresh = state == StageInputState.Tracking;
            var sample = new StageInputSample(1, 0, state != StageInputState.Untracked, new Vector3(0, 0, 12),
                new Vector3(x, 0, 0), Eye, Eye, weights, neutral, mirror, trackedStance: enabled);
            var frame = new StageInputFrame(state, fresh || state == StageInputState.Untracked, 0,
                state == StageInputState.Disconnected ? null : sample);
            for (int i = 0; i < frames; ++i)
            {
                motion.Tick(frame, Step);
                baseline.Tick(frame, Step);
                Check(motion.Body.FootSlipMm < .05f, "foot error during stance lifecycle");
                Check(motion.Face.CsvRow == baseline.Face.CsvRow &&
                    Quaternion.Angle(active.Bones["Head"].rotation, plain.Bones["Head"].rotation) < .1f,
                    "stance changed face or head response");
            }
        }

        Tick(.13f, 60);
        float support = motion.Body.StanceSupportM;
        float shift = motion.Body.StanceShiftM;
        Check(support > .02f && shift > support && Lid(motion) > .9f, "failed to establish support");
        foreach (var loss in new[] { StageInputState.Untracked, StageInputState.Stale, StageInputState.Disconnected })
        {
            Tick(-.13f, 60, state: loss);
            Check(motion.Body.StanceSupportM == support && motion.Body.StanceShiftM == shift,
                "loss changed stance " + loss);
        }
        Check(Lid(motion) < .01f && Head(motion) < .03f, "support hold froze face filters");
        Tick(0);
        Check(Math.Abs(motion.Body.StanceShiftM - shift) < .001f && Head(motion) < 2,
            "support or head jumped on recovery");
        Tick(0, 180);
        Check(motion.Body.StanceShiftM > .03f, "recovery dropped previous side");
        float from = motion.Body.StanceShiftM;
        Tick(0, mirror: true);
        Check(Math.Abs(motion.Body.StanceShiftM + from) < .0001f && motion.Body.StanceTargetM < -.03f,
            "mirror left support behind");
        Tick(0, 60, mirror: true);
        Check(motion.Body.StanceShiftM < -.03f, "mirror reversed twice");
        Tick(0, mirror: false);
        Check(motion.Body.StanceShiftM > .03f, "mirror did not restore side");

        var hair = motion.Hair;
        var tie = motion.Tie;
        Tick(0, enabled: false);
        Check(!motion.Body.StanceActive && motion.Body.StanceShiftM == 0 && motion.Body.StanceTargetM == 0 &&
            motion.Hair == hair && motion.Tie == tie, "OFF retained support or reset dynamics");
        foreach (var entry in active.Bones)
        {
            var comparison = plain.Bones[entry.Key];
            Check(Vector3.Distance(entry.Value.position, comparison.position) < .000001f &&
                Quaternion.Angle(entry.Value.rotation, comparison.rotation) < .1f, "OFF differs from legacy " + entry.Key);
        }
        Tick(0);
        Check(motion.Body.StanceActive && Math.Abs(motion.Body.StanceShiftM) < .0001f,
            "re-enabling used stale stance");
        Tick(-.13f, 60);
        Check(motion.Body.StanceTargetM < -.03f, "re-enable did not accept new support");
        Tick(0, revision: 2);
        Check(motion.Body.StanceActive && motion.Body.StanceTargetM == 0 && motion.Body.StanceShiftM == 0 &&
            motion.Hair != hair, "recalibration retained support");
        Tick(.13f, 11, revision: 2);
        Tick(0, 5, state: StageInputState.Untracked, revision: 2);
        Tick(.13f, 6, revision: 2);
        Check(motion.Body.StanceTargetM == 0, "loss joined two insufficient leans");
        Console.WriteLine("PASS held support across untracked, stale and disconnected input, face recovery, " +
            "mirror, OFF parity, re-enable, recalibration and interrupted lean");
    }
}
