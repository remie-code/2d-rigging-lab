using System;
using System.IO;

namespace RiggingLab.Stage3D.Format
{
    [Serializable]
    public sealed class StageMotionProfile
    {
        public int version;
        public StageBodyProfile body;
        public StageFaceProfile face;
        public StageHairProfile hair;
        public StageTieProfile tie;
        public StageSwing[] swings;

        public void Validate()
        {
            if (version != 1 && version != 2) throw new InvalidDataException("Expected motion.version 1 or 2");
            if (body == null) throw new InvalidDataException("Missing motion.body");
            if (face == null) throw new InvalidDataException("Missing motion.face");
            body.Validate();
            face.Validate();
            if (version == 2)
            {
                if (hair != null || tie != null || swings == null || swings.Length > 32)
                    throw new InvalidDataException("Invalid motion.version 2 swings");
                foreach (var swing in swings)
                {
                    if (swing == null) throw new InvalidDataException("Null swing");
                    swing.Validate();
                }
                return;
            }
            if (swings != null) throw new InvalidDataException("Unexpected motion.swings for version 1");
            if (hair == null) throw new InvalidDataException("Missing motion.hair");
            if (tie == null) throw new InvalidDataException("Missing motion.tie");
            hair.Validate();
            tie.Validate();
        }
    }

    // A single deforming pivot on a driven joint. Tip direction in the
    // neutral model's axes, independent of the DCC's joint roll.
    [Serializable]
    public sealed class StageSwing
    {
        public string role, parent;
        public float lengthM, frequencyHz, damping, inertia, gravity, limitDeg;
        public bool upward;

        internal void Validate()
        {
            var check = new MotionLimits("swings");
            check.Require(!string.IsNullOrWhiteSpace(role) && role.Length <= 64 &&
                System.Text.RegularExpressions.Regex.IsMatch(role, @"\A[A-Za-z][A-Za-z0-9_.-]*\z"), "invalid role");
            check.Require(parent == "Head" || parent == "Chest" || parent == "Hips", "invalid parent");
            check.Range(nameof(lengthM), lengthM, .01f, 1);
            check.Range(nameof(frequencyHz), frequencyHz, .25f, 8);
            check.Range(nameof(damping), damping, .05f, 1);
            check.Range(nameof(inertia), inertia, 0, 1);
            check.Range(nameof(gravity), gravity, 0, 1);
            check.Range(nameof(limitDeg), limitDeg, .1f, 45);
        }
    }

    [Serializable]
    public sealed class StageBodyProfile
    {
        // Vectors use X, Y, Z. Neck pitch is a [minimum, maximum] interval.
        public float[] headMinDeg;
        public float[] headMaxDeg;
        public float[] positionMinM;
        public float[] positionMaxM;
        public float headSpeedDegPerSec;
        public float headTauSec;
        public float positionTauSec;
        public float torsoTauSec;
        public float armTauSec;
        public float retreatPitchMPerDeg2;
        public float retreatYawMPerDeg2;
        public float forwardM;
        public float forwardBendDeg;
        public float retreatBendDegPerM;
        public float tiltRoll;
        public float tiltDegPerM;
        public float tiltLimitDeg;
        public float twistYaw;
        public float breathPeriodSec;
        public float chestBreathDeg;
        public float shoulderBreathDeg;
        public float[] shiftScale;
        public float[] hipsScale;
        public float[] spineScale;
        public float spinePitch;
        public float chestPitch;
        public float archRetreatM;
        public float archHips;
        public float archSpine;
        public float tuckDeg;
        public float tuckDropM;
        public float tuckedPitchMaxDeg;
        public float neckFollow;
        public float neckForwardDeg;
        public float[] neckPitchDeg;
        public float shoulderRoll;
        public float shoulderLift;
        public float shoulderForwardLiftDeg;
        public float shoulderForwardYawDeg;
        public float elbowClearance;
        public float[] upperArmScale;
        public float[] lowerArmScale;
        public float lowerArmForwardPitchDeg;
        public float lowerArmForwardRollDeg;

        internal void Validate()
        {
            var check = new MotionLimits("body");
            check.Array(nameof(headMinDeg), headMinDeg, 3, -180, 0);
            check.Array(nameof(headMaxDeg), headMaxDeg, 3, 0, 180);
            check.Array(nameof(positionMinM), positionMinM, 3, -10, 0);
            check.Array(nameof(positionMaxM), positionMaxM, 3, 0, 10);
            check.Range(nameof(headSpeedDegPerSec), headSpeedDegPerSec, 0.001f, 3600);
            check.Range(nameof(headTauSec), headTauSec, 0.0001f, 60);
            check.Range(nameof(positionTauSec), positionTauSec, 0.0001f, 60);
            check.Range(nameof(torsoTauSec), torsoTauSec, 0.0001f, 60);
            check.Range(nameof(armTauSec), armTauSec, 0.0001f, 60);
            check.Range(nameof(retreatPitchMPerDeg2), retreatPitchMPerDeg2, 0, 1);
            check.Range(nameof(retreatYawMPerDeg2), retreatYawMPerDeg2, 0, 1);
            check.Range(nameof(forwardM), forwardM, 0.0001f, 10);
            check.Range(nameof(forwardBendDeg), forwardBendDeg, 0, 180);
            check.Range(nameof(retreatBendDegPerM), retreatBendDegPerM, 0, 3600);
            check.Range(nameof(tiltRoll), tiltRoll, 0, 1);
            check.Range(nameof(tiltDegPerM), tiltDegPerM, 0, 3600);
            check.Range(nameof(tiltLimitDeg), tiltLimitDeg, 0, 180);
            check.Range(nameof(twistYaw), twistYaw, 0, 1);
            check.Range(nameof(breathPeriodSec), breathPeriodSec, 0.0001f, 60);
            check.Range(nameof(chestBreathDeg), chestBreathDeg, 0, 180);
            check.Range(nameof(shoulderBreathDeg), shoulderBreathDeg, 0, 180);
            check.Array(nameof(shiftScale), shiftScale, 3, 0, 4);
            check.Array(nameof(hipsScale), hipsScale, 3, 0, 4);
            check.Array(nameof(spineScale), spineScale, 3, 0, 4);
            check.Range(nameof(spinePitch), spinePitch, 0, 1);
            check.Range(nameof(chestPitch), chestPitch, 0, 1);
            check.Range(nameof(archRetreatM), archRetreatM, 0.0001f, 10);
            check.Range(nameof(archHips), archHips, 0, 1);
            check.Range(nameof(archSpine), archSpine, 0, 1);
            check.Range(nameof(tuckDeg), tuckDeg, 0, 180);
            check.Range(nameof(tuckDropM), tuckDropM, 0.0001f, 10);
            check.Range(nameof(tuckedPitchMaxDeg), tuckedPitchMaxDeg, 0, 180);
            check.Range(nameof(neckFollow), neckFollow, 0, 1);
            check.Range(nameof(neckForwardDeg), neckForwardDeg, 0, 180);
            check.Interval(nameof(neckPitchDeg), neckPitchDeg, -180, 180);
            check.Range(nameof(shoulderRoll), shoulderRoll, 0, 1);
            check.Range(nameof(shoulderLift), shoulderLift, 0, 1);
            check.Range(nameof(shoulderForwardLiftDeg), shoulderForwardLiftDeg, 0, 180);
            check.Range(nameof(shoulderForwardYawDeg), shoulderForwardYawDeg, 0, 180);
            check.Range(nameof(elbowClearance), elbowClearance, 0, 1);
            check.Array(nameof(upperArmScale), upperArmScale, 3, 0, 4);
            check.Array(nameof(lowerArmScale), lowerArmScale, 3, 0, 4);
            check.Range(nameof(lowerArmForwardPitchDeg), lowerArmForwardPitchDeg, 0, 180);
            check.Range(nameof(lowerArmForwardRollDeg), lowerArmForwardRollDeg, 0, 180);

            for (int i = 0; i < 3; ++i)
            {
                check.Require(headMinDeg[i] < headMaxDeg[i], $"headMinDeg[{i}] must be below headMaxDeg[{i}]");
                check.Require(positionMinM[i] < positionMaxM[i], $"positionMinM[{i}] must be below positionMaxM[{i}]");
            }
            check.Require(Math.Abs(archHips + archSpine - 1) <= 1e-5f, "archHips and archSpine must sum to one");
        }
    }

    [Serializable]
    public sealed class StageFaceProfile
    {
        // Rows A, I, U, E, O, rest. Each row holds jawOpen, funnel, pucker, close,
        // smile, stretch, lowerDown and upperUp. Grin weights follow the same vowel order.
        public float[] vowelReferences;
        public float[] activityRange;
        public float vowelSoftness;
        public float[] grinRange;
        public float[] grinLowerDownRange;
        public float[] grinVowels;
        public float eyeTauSec;
        public float lipTauSec;
        public float closeTauSec;
        public float openTauSec;
        public float[] smileRange;
        public float[] blinkRange;
        // Model expression gain after per-eye input calibration. Existing v1/v2
        // manifests omit this field and do not need to be exported again.
        public float blinkSensitivity = 1.15f;
        public float smileRelease;
        public float[] gazeFadeRange;
        public float pitchLimitDeg;
        public float yawLimitDeg;
        public float pitchScaleDeg;
        public float yawScaleDeg;

        internal void Validate()
        {
            var check = new MotionLimits("face");
            check.Array(nameof(vowelReferences), vowelReferences, 48, 0, 1);
            check.Interval(nameof(activityRange), activityRange, 0, 3);
            check.Range(nameof(vowelSoftness), vowelSoftness, 0.0001f, 60);
            check.Interval(nameof(grinRange), grinRange, 0, 1);
            check.Interval(nameof(grinLowerDownRange), grinLowerDownRange, 0, 1);
            check.Array(nameof(grinVowels), grinVowels, 5, 0, 1);
            check.Range(nameof(eyeTauSec), eyeTauSec, 0.0001f, 60);
            check.Range(nameof(lipTauSec), lipTauSec, 0.0001f, 60);
            check.Range(nameof(closeTauSec), closeTauSec, 0.0001f, 60);
            check.Range(nameof(openTauSec), openTauSec, 0.0001f, 60);
            check.Interval(nameof(smileRange), smileRange, 0, 1);
            check.Interval(nameof(blinkRange), blinkRange, 0, 1);
            check.Range(nameof(blinkSensitivity), blinkSensitivity, 0, 2);
            check.Range(nameof(smileRelease), smileRelease, 0, 1);
            check.Interval(nameof(gazeFadeRange), gazeFadeRange, 0, 1);
            check.Range(nameof(pitchLimitDeg), pitchLimitDeg, 0.0001f, 180);
            check.Range(nameof(yawLimitDeg), yawLimitDeg, 0.0001f, 180);
            check.Range(nameof(pitchScaleDeg), pitchScaleDeg, 0.0001f, 180);
            check.Range(nameof(yawScaleDeg), yawScaleDeg, 0.0001f, 180);

            float total = 0;
            for (int i = 0; i < grinVowels.Length; ++i)
            {
                total += grinVowels[i];
                // Activity excludes smile. A resting mouth must remain distinguishable
                // from each vowel even if their smile coefficients differ.
                bool distinct = false;
                for (int j = 0; j < 8; ++j)
                    if (j != 4 && vowelReferences[i * 8 + j] != vowelReferences[40 + j]) distinct = true;
                check.Require(distinct, $"vowelReferences row {i} matches rest");
            }
            check.Require(total <= 1.000001f, "grinVowels weights exceed one");
        }
    }

    [Serializable]
    public sealed class StageHairProfile
    {
        // Arrays follow Fall, Lock, Flick except response (X, Y, Z). Bangs follow the head.
        public float endLengthRatio;
        public float middleLengthRatio;
        public float[] endDamping;
        public float middleDamping;
        public float[] swingLimitM;
        public float[] response;
        public float bendLimitRatio;
        public float bendGain;
        public float[] hang;
        public float[] headFollow;
        public float[] headFalloff;
        public float bangsOmega;
        public float bangsDamping;
        public float bangsInertia;
        public float bangsLimitM;
        public float backZM;
        public float backSlope;
        public float backMinDeltaYM;
        public float backYM;
        public float frontZM;
        public float frontRiseM;
        public float frontYM;
        public float frontSpanM;
        public float waistInsetM;
        public float waistYM;
        public float waistSpanM;
        public float shoulderXM;
        public float shoulderRadiusM;
        public float shoulderYM;
        public float shoulderTopM;
        public float depthRatio;

        internal void Validate()
        {
            var check = new MotionLimits("hair");
            check.Range(nameof(endLengthRatio), endLengthRatio, 0.0001f, 1);
            check.Range(nameof(middleLengthRatio), middleLengthRatio, 0.0001f, 1);
            check.Array(nameof(endDamping), endDamping, 3, 0, 1);
            check.Range(nameof(middleDamping), middleDamping, 0, 1);
            check.Array(nameof(swingLimitM), swingLimitM, 3, 0.0001f, 10);
            check.Array(nameof(response), response, 3, 0, 10);
            check.Range(nameof(bendLimitRatio), bendLimitRatio, 0.0001f, 1);
            check.Range(nameof(bendGain), bendGain, 0, 10);
            check.Array(nameof(hang), hang, 3, 0, 1);
            check.Array(nameof(headFollow), headFollow, 3, 0, 1);
            check.Array(nameof(headFalloff), headFalloff, 3, 0, 1);
            check.Range(nameof(bangsOmega), bangsOmega, 0.0001f, 1000);
            check.Range(nameof(bangsDamping), bangsDamping, 0, 0.9999f);
            check.Range(nameof(bangsInertia), bangsInertia, 0, 1);
            check.Range(nameof(bangsLimitM), bangsLimitM, 0.0001f, 10);
            check.Range(nameof(backZM), backZM, -10, 10);
            check.Range(nameof(backSlope), backSlope, -10, 10);
            check.Range(nameof(backMinDeltaYM), backMinDeltaYM, -10, 0);
            check.Range(nameof(backYM), backYM, -10, 10);
            check.Range(nameof(frontZM), frontZM, -10, 10);
            check.Range(nameof(frontRiseM), frontRiseM, 0, 10);
            check.Range(nameof(frontYM), frontYM, -10, 10);
            check.Range(nameof(frontSpanM), frontSpanM, 0.0001f, 10);
            check.Range(nameof(waistInsetM), waistInsetM, 0, 10);
            check.Range(nameof(waistYM), waistYM, -10, 10);
            check.Range(nameof(waistSpanM), waistSpanM, 0.0001f, 10);
            check.Range(nameof(shoulderXM), shoulderXM, 0, 10);
            check.Range(nameof(shoulderRadiusM), shoulderRadiusM, 0.0001f, 10);
            check.Range(nameof(shoulderYM), shoulderYM, -10, 10);
            check.Range(nameof(shoulderTopM), shoulderTopM, -10, 10);
            check.Range(nameof(depthRatio), depthRatio, 0.0001f, 0.9999f);

            check.Require(middleLengthRatio < endLengthRatio, "middleLengthRatio must be below endLengthRatio");
            for (int i = 0; i < 3; ++i)
                check.Require(headFalloff[i] <= headFollow[i], $"headFalloff[{i}] exceeds headFollow[{i}]");
            check.Require(backZM < frontZM, "backZM must be behind frontZM");
            check.Require(waistYM < frontYM, "waistYM must be below frontYM");
            check.Require(shoulderYM < shoulderTopM, "shoulderYM must be below shoulderTopM");
        }
    }

    [Serializable]
    public sealed class StageTieProfile
    {
        // Vectors use X, Y, Z. Lengths run from knot to tip. Lateral limits are sines
        // for upper and lower sections. Radii apply above the waist, front offsets below.
        public float[] localAxis;
        public float[] endOffsetM;
        public float[] pendulumM;
        public float[] radiusM;
        public float[] frontM;
        public float[] lateralSin;
        public float angleLimitRad;
        public float velocityTauSec;
        public float impulseRatio;
        public float dragPerSec;
        public float speedLimitPerSec;

        internal void Validate()
        {
            var check = new MotionLimits("tie");
            check.Array(nameof(localAxis), localAxis, 3, -1, 1);
            check.Array(nameof(endOffsetM), endOffsetM, 3, -10, 10);
            check.Array(nameof(pendulumM), pendulumM, 4, 0.0001f, 10);
            check.Array(nameof(radiusM), radiusM, 2, 0.0001f, 10);
            check.Array(nameof(frontM), frontM, 2, 0, 10);
            check.Array(nameof(lateralSin), lateralSin, 2, 0, 0.9999f);
            check.Range(nameof(angleLimitRad), angleLimitRad, 0.0001f, 1.5707963f);
            check.Range(nameof(velocityTauSec), velocityTauSec, 0.0001f, 60);
            check.Range(nameof(impulseRatio), impulseRatio, 0, 1);
            check.Range(nameof(dragPerSec), dragPerSec, 0, 120);
            check.Range(nameof(speedLimitPerSec), speedLimitPerSec, 0.0001f, 1000);

            check.Require(Math.Abs(SquaredLength(localAxis) - 1) <= 1e-5f, "localAxis must be a unit vector");
            check.Require(SquaredLength(endOffsetM) > 1e-10f, "endOffsetM must have nonzero length");
            for (int i = 1; i < pendulumM.Length; ++i)
                check.Require(pendulumM[i] > pendulumM[i - 1], $"pendulumM[{i}] must increase toward the tip");
            check.Require(lateralSin[0] <= lateralSin[1], "lateralSin must not decrease toward the tip");
        }

        static float SquaredLength(float[] v) => v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
    }

    // Limits bound computations in metres, degrees and seconds. They do not
    // supply missing authoring settings or silently clamp invalid profiles.
    internal sealed class MotionLimits
    {
        readonly string prefix;
        internal MotionLimits(string section) => prefix = "motion." + section + ".";

        internal void Require(bool valid, string reason)
        {
            if (!valid) throw new InvalidDataException(prefix + reason);
        }

        internal void Range(string field, float value, float min, float max)
        {
            // The positive comparisons also reject NaN and infinities.
            if (!(value >= min && value <= max))
                throw new InvalidDataException($"{prefix}{field} must be finite and in [{min}, {max}]");
        }

        internal void Array(string field, float[] values, int length, float min, float max)
        {
            if (values == null || values.Length != length)
                throw new InvalidDataException($"{prefix}{field} must contain {length} values");
            for (int i = 0; i < length; ++i)
                Range($"{field}[{i}]", values[i], min, max);
        }

        internal void Interval(string field, float[] values, float min, float max)
        {
            Array(field, values, 2, min, max);
            Require(values[0] < values[1], field + " must be an increasing interval");
        }
    }
}
