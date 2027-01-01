#if STAGE_HOST && STAGE_ISOLATED
using System;
using System.Globalization;
using System.Linq;
using RiggingLab.Stage3D.Format;
using UnityEngine;

namespace RiggingLab.Stage3D.Motion
{
    // Test-only observation of the final renderer weights (Unity's 0..100 scale).
    internal sealed class AutonomousTrace : IDisposable
    {
        readonly StageBindings bindings;
        readonly (Transform bone, Quaternion rest)[] pivots;
        readonly Transform[] joints;
        readonly Quaternion[] previous;
        bool hasPrevious;
        readonly string[] roles;
        readonly AutonomousLogBuffer output;

        internal static AutonomousTrace Open(StageBindings bindings, StageMotionProfile profile)
        {
            string path = Environment.GetEnvironmentVariable("STAGE_TEST_AUTONOMOUS_LOG");
            if (string.IsNullOrEmpty(path)) return null;
            return new AutonomousTrace(path, bindings, profile);
        }

        AutonomousTrace(string path, StageBindings bindings, StageMotionProfile profile)
        {
            this.bindings = bindings;
            roles = bindings.Shapes.Keys.OrderBy(s => s, StringComparer.Ordinal).ToArray();
            var joints = profile.version == 2 ? profile.swings.Select(s => bindings.Bones[s.role])
                : new[] { bindings.Bones["Tie01"] };
            pivots = joints.Select(b => (b, b.localRotation)).ToArray();
            this.joints = new[] { "Hips", "Chest", "Head", "UpperArm.R", "LowerArm.R", "Hand.R" }
                .Select(role => bindings.Bones[role]).Concat(bindings.Fingers.Values).ToArray();
            previous = new Quaternion[this.joints.Length];
            output = new AutonomousLogBuffer(path);
            output.WriteLine("unixMs,nowMs,frameSeq,clipId,poseId,gestureId,swingDeg," + string.Join(",", roles) +
                ",playSeq,clipMs,contact,footSlipMm,wristErrorMm,hipsStepDeg,chestStepDeg,headStepDeg,armStepDeg,fingerStepDeg");
        }

        float Step(int first, int end, bool local = false)
        {
            float max = 0;
            for (int i = first; i < end; ++i)
            {
                var rotation = local ? joints[i].localRotation : joints[i].rotation;
                if (hasPrevious) max = Mathf.Max(max, Quaternion.Angle(previous[i], rotation));
                previous[i] = rotation;
            }
            return max;
        }

        internal void Write(double nowMs, long sequence, string clip, string pose, string gesture,
            long playSeq, double clipMs, AutonomousBody body)
        {
            float swing = 0;
            foreach (var pivot in pivots)
                swing = Mathf.Max(swing, Quaternion.Angle(pivot.rest, pivot.bone.localRotation));
            output.Write(FormattableString.Invariant($"{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()},{nowMs:F2},{sequence},{clip},{pose},{gesture},{swing:F5}"));
            foreach (var role in roles)
            {
                float weight = bindings.ShapeRenderers[role].GetBlendShapeWeight(bindings.Shapes[role]);
                output.Write("," + weight.ToString("F5", CultureInfo.InvariantCulture));
            }
            output.Write(FormattableString.Invariant($",{playSeq},{clipMs:F3},{body.Contact:F6},{body.FootSlipMm:F6},{body.WristErrorMm:F6}"));
            output.WriteLine(FormattableString.Invariant($",{Step(0,1):F5},{Step(1,2):F5},{Step(2,3):F5},{Step(3,6):F5},{Step(6,joints.Length,true):F5}"));
            hasPrevious = true;
        }

        internal void Complete() => output.Complete();
        public void Dispose() => output.Dispose();
    }
}
#endif
