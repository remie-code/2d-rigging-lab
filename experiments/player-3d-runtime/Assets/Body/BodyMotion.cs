using System;
using System.Numerics;

// Metres, degrees, seconds. No Unity clock, segment IDs or generated gestures.
// All rotations below are cumulative world-space deltas from the relaxed pose.
internal sealed class BodyMotion
{
    internal Vector3 FilteredHead, FilteredPosition;
    internal Vector3 Hips, Spine, Chest, Neck, Head, Shift;
    internal float Breath, MissingSeconds, Tuck;
    internal readonly Arm Left = new Arm(-1), Right = new Arm(1);

    Vector3 torsoAngles, armAngles;
    float recovery;
    double elapsed;

    static float Clamp(float x, float low, float high) => Math.Max(low, Math.Min(x, high));
    static float Follow(float dt, float seconds) => 1 - (float)Math.Exp(-dt / seconds);

    // Inputs are already relative to the calibrated front. A tracker may keep
    // emitting the same *nonzero* values for seconds after losing the face.
    internal void Step(bool tracked, Vector3 angles, Vector3 position, float dt)
    {
        if (dt <= 0) return;
        elapsed += dt;
        if (tracked)
        {
            if (MissingSeconds > .25f) recovery = .18f;
            MissingSeconds = 0;
            var target = new Vector3(Clamp(angles.X, -32, 29), Clamp(angles.Y, -48, 48),
                                     Clamp(angles.Z, -38, 38));
            var travel = new Vector3(Clamp(position.X, -.18f, .18f), Clamp(position.Y, -.10f, .10f),
                                     Clamp(position.Z, -.16f, .27f));
            var diff = (target - FilteredHead) * Follow(dt, .036f + recovery);
            FilteredHead += diff * Math.Min(1, 260 * dt / Math.Max(.00001f, diff.Length()));
            FilteredPosition = Vector3.Lerp(FilteredPosition, travel, Follow(dt, .072f + recovery));
            recovery = Math.Max(0, recovery - dt);
        }
        else
        {
            MissingSeconds += dt;
            float release = Clamp(MissingSeconds - .25f, 0, dt);
            float keep = 1 - Follow(release, .40f);
            FilteredHead *= keep;
            FilteredPosition *= keep;
        }

        torsoAngles = Vector3.Lerp(torsoAngles, FilteredHead, Follow(dt, .068f));
        var p = FilteredPosition;
        var a = torsoAngles;
        // Looking up/down in take 4 also moves the tracked face away from
        // the phone. Discount this part of retreat before inferring hip bend.
        float retreat = Math.Min(0, p.Z + .00011f * a.X * a.X + .00002f * a.Y * a.Y);
        float forward = Clamp(p.Z / .25f, 0, 1);
        float bend = 22 * forward + 48 * retreat;
        float tilt = Clamp(.115f * a.Z - 47 * p.X, -12, 12);
        float twist = .25f * a.Y;
        Breath = (float)Math.Sin(elapsed * 2 * Math.PI / 4.6);

        // Pelvis translates slightly. The legs keep their resting world
        // orientation. Distribute lateral load over the lower back and ribs.
        Shift = new Vector3(p.X * .16f, p.Y * .11f, p.Z * .12f);
        Hips = new Vector3(.34f * bend, .22f * twist, .23f * tilt);
        Spine = new Vector3(1.30f * bend + .06f * a.X, .60f * twist, .73f * tilt);
        Chest = new Vector3(bend + .13f * a.X - .27f * Breath, twist, tilt);

        // Arching at the waistband exposes skin on retreat. Share extension
        // across the 66 mm pelvis and 118 mm lumbar links so the chest still
        // travels back by the same distance to first order. Leave flexion alone.
        float arch = Math.Min(0, Spine.X - Hips.X) * Clamp(-p.Z / .03f, 0, 1);
        Hips.X += .64f * arch;
        Spine.X -= .36f * arch;

        // Bring the base of the skull forward. A low approach (take 5,
        // first reach) also tucks the chin. Keep an upward look on the
        // second reach. Tuck is an estimated correction, logged separately.
        Tuck = 11 * forward * Clamp(-p.Y / .055f, 0, 1);
        Head = FilteredHead;
        Head.X = Math.Min(30, Head.X + Tuck);
        Neck = Vector3.Lerp(Chest, Head, .41f);
        Neck.X = Clamp(Neck.X + 34 * forward, -20, 53);

        armAngles = Vector3.Lerp(armAngles, Chest, Follow(dt, .085f));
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
            var chest = pose.Chest;
            var lag = pose.armAngles;
            float roll = pose.torsoAngles.Z;
            // Both clavicles rotate. The one opposite the tilt rises more.
            float lift = .16f * roll + side * (.065f * Math.Abs(roll) + 3 * forward + pose.Breath);
            Shoulder = chest + new Vector3(0, -side * 5 * forward, lift);
            // Let gravity carry the sleeves down instead of swinging them
            // rigidly backward with the ribcage. Preserve clearance on the
            // inside elbow as the torso bends sideways.
            float clearance = side * Math.Max(0, side * chest.Z) * .44f;
            Upper = new Vector3(.21f * lag.X, .8f * lag.Y, .55f * lag.Z + clearance);
            Lower = new Vector3(.09f * lag.X - 4 * forward, .6f * lag.Y,
                                .4f * lag.Z + clearance + side * 1.5f * forward);
        }
    }
}
