using System;
using System.Globalization;
using System.Numerics;
using RiggingLab.Stage3D.Format;

namespace RiggingLab.Stage3D.Motion
{
    // Angles are cumulative world-space deltas from the exported resting pose.
    internal sealed class BodyMotion
    {
        const float HoldSec = .25f, ReleaseSec = .40f, RecoverySec = .18f;
        readonly StageBodyProfile profile;
        readonly double breathPeriod;
        Vector3 filteredHead, filteredPosition, torsoAngles, armAngles;
        float recovery;
        double elapsed;

        internal Vector3 Hips, Spine, Chest, Neck, Head, Shift;
        internal Vector3 FilteredPosition => filteredPosition;
        internal float Breath, MissingSeconds, Tuck;
        internal readonly Arm Left = new Arm(-1), Right = new Arm(1);

        internal BodyMotion(StageBodyProfile profile)
        {
            this.profile = profile;
            // Restore the authored decimal period before accumulating phase in double precision.
            breathPeriod = double.Parse(profile.breathPeriodSec.ToString("R", CultureInfo.InvariantCulture),
                CultureInfo.InvariantCulture);
        }

        static float Clamp(float x, float low, float high) => Math.Max(low, Math.Min(x, high));
        static Vector3 Clamp(Vector3 v, float[] low, float[] high) => new Vector3(
            Clamp(v.X, low[0], high[0]), Clamp(v.Y, low[1], high[1]), Clamp(v.Z, low[2], high[2]));
        static float Follow(float dt, float seconds) => 1 - (float)Math.Exp(-dt / seconds);

        internal void ReverseHorizontal()
        {
            filteredPosition.X = -filteredPosition.X;
            filteredHead = ReverseAngles(filteredHead);
            torsoAngles = ReverseAngles(torsoAngles);
            armAngles = ReverseAngles(armAngles);
        }

        static Vector3 ReverseAngles(Vector3 angles) => new Vector3(angles.X, -angles.Y, -angles.Z);

        internal void Step(bool tracked, Vector3 angles, Vector3 position, float dt, float carry = 0)
        {
            if (dt <= 0) return;
            var c = profile;
            elapsed += dt;
            // Compensate observation latency without advancing the physical rig twice.
            float responseDt = dt + carry;
            if (tracked)
            {
                if (MissingSeconds > HoldSec) recovery = RecoverySec;
                MissingSeconds = 0;
                var target = Clamp(angles, c.headMinDeg, c.headMaxDeg);
                var travel = Clamp(position, c.positionMinM, c.positionMaxM);
                var diff = (target - filteredHead) * Follow(responseDt, c.headTauSec + recovery);
                filteredHead += diff * Math.Min(1, c.headSpeedDegPerSec * responseDt / Math.Max(.00001f, diff.Length()));
                filteredPosition = Vector3.Lerp(filteredPosition, travel, Follow(responseDt, c.positionTauSec + recovery));
                recovery = Math.Max(0, recovery - responseDt);
            }
            else
            {
                MissingSeconds += responseDt;
                float release = Clamp(MissingSeconds - HoldSec, 0, responseDt);
                float keep = 1 - Follow(release, ReleaseSec);
                filteredHead *= keep;
                filteredPosition *= keep;
            }

            torsoAngles = Vector3.Lerp(torsoAngles, filteredHead, Follow(dt, c.torsoTauSec));
            var p = filteredPosition;
            var a = torsoAngles;
            // Discount retreat caused by rotating the head before inferring hip bend.
            float retreat = Math.Min(0, p.Z + c.retreatPitchMPerDeg2 * a.X * a.X + c.retreatYawMPerDeg2 * a.Y * a.Y);
            float forward = Clamp(p.Z / c.forwardM, 0, 1);
            float bend = c.forwardBendDeg * forward + c.retreatBendDegPerM * retreat;
            float tilt = Clamp(c.tiltRoll * a.Z - c.tiltDegPerM * p.X, -c.tiltLimitDeg, c.tiltLimitDeg);
            float twist = c.twistYaw * a.Y;
            Breath = (float)Math.Sin(elapsed * 2 * Math.PI / breathPeriod);

            Shift = new Vector3(p.X * c.shiftScale[0], p.Y * c.shiftScale[1], p.Z * c.shiftScale[2]);
            Hips = new Vector3(c.hipsScale[0] * bend, c.hipsScale[1] * twist, c.hipsScale[2] * tilt);
            Spine = new Vector3(c.spineScale[0] * bend + c.spinePitch * a.X, c.spineScale[1] * twist, c.spineScale[2] * tilt);
            Chest = new Vector3(bend + c.chestPitch * a.X - c.chestBreathDeg * Breath, twist, tilt);

            // Share extension across the pelvis and lumbar links during retreat.
            float arch = Math.Min(0, Spine.X - Hips.X) * Clamp(-p.Z / c.archRetreatM, 0, 1);
            Hips.X += c.archHips * arch;
            Spine.X -= c.archSpine * arch;

            Tuck = c.tuckDeg * forward * Clamp(-p.Y / c.tuckDropM, 0, 1);
            Head = filteredHead;
            Head.X = Math.Min(c.tuckedPitchMaxDeg, Head.X + Tuck);
            Neck = Vector3.Lerp(Chest, Head, c.neckFollow);
            Neck.X = Clamp(Neck.X + c.neckForwardDeg * forward, c.neckPitchDeg[0], c.neckPitchDeg[1]);

            armAngles = Vector3.Lerp(armAngles, Chest, Follow(dt, c.armTauSec));
            Left.Solve(this, forward);
            Right.Solve(this, forward);
        }

        internal sealed class Arm
        {
            readonly int side;
            internal Vector3 Shoulder, Upper, Lower;
            internal Arm(int worldXSign) { side = worldXSign; }

            internal void Solve(BodyMotion pose, float forward)
            {
                var c = pose.profile;
                var chest = pose.Chest;
                var lag = pose.armAngles;
                float roll = pose.torsoAngles.Z;
                // Lift the opposite clavicle and keep the inside elbow clear of the torso.
                float lift = c.shoulderRoll * roll + side * (c.shoulderLift * Math.Abs(roll) +
                    c.shoulderForwardLiftDeg * forward + c.shoulderBreathDeg * pose.Breath);
                Shoulder = chest + new Vector3(0, -side * c.shoulderForwardYawDeg * forward, lift);
                float clearance = side * Math.Max(0, side * chest.Z) * c.elbowClearance;
                Upper = new Vector3(c.upperArmScale[0] * lag.X, c.upperArmScale[1] * lag.Y, c.upperArmScale[2] * lag.Z + clearance);
                Lower = new Vector3(c.lowerArmScale[0] * lag.X - c.lowerArmForwardPitchDeg * forward,
                    c.lowerArmScale[1] * lag.Y, c.lowerArmScale[2] * lag.Z + clearance + side * c.lowerArmForwardRollDeg * forward);
            }
        }
    }
}
