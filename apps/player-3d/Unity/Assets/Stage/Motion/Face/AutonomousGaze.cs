#if STAGE_HOST
using System;
using Newtonsoft.Json.Linq;

namespace RiggingLab.Stage3D.Motion
{
    // The parent already ages strength and clears stale targets. Only the visual
    // reaction delay and the different speeds of the eyes and face belong here.
    internal sealed class AutonomousGaze
    {
        bool tracking;
        long epoch;
        double selectedMs, releaseUntil = double.NegativeInfinity;
        float releasePitch, releaseYaw;
        float pointX, pointY, targetX, targetY, eyesX, eyesY, headX, headY;
        internal float X { get; private set; }
        internal float Y { get; private set; }
        internal float Pitch { get; private set; }
        internal float Yaw { get; private set; }
        internal float Priority { get; private set; }

        internal void Advance(JObject gaze, double nowMs, float dt, float priority, float contact)
        {
            Priority = priority;
            long next = (long?)gaze?["epoch"] ?? 0;
            if (gaze != null && next != epoch)
            {
                // The intermediate clear can be coalesced away on either side of the wire.
                // Keep just the visible head angle, never the target or its reaction clock.
                if (Pitch != 0 || Yaw != 0)
                {
                    releasePitch = Pitch;
                    releaseYaw = Yaw;
                    releaseUntil = nowMs + 360;
                }
                epoch = next;
                tracking = false;
                targetX = targetY = eyesX = eyesY = headX = headY = 0;
            }
            if (gaze == null || (float)gaze["strength"] <= 0 || priority >= 1)
            {
                tracking = false;
                targetX = targetY = 0;
                // A hidden target must never resurface after an authored fixation.
                if (priority >= 1)
                {
                    eyesX = eyesY = headX = headY = 0;
                    releaseUntil = double.NegativeInfinity;
                }
            }
            else
            {
                float x = (float)gaze["x"] * 2 - 1, y = (float)gaze["y"] * 2 - 1;
                if (!tracking || x != pointX || y != pointY)
                {
                    tracking = true;
                    pointX = x;
                    pointY = y;
                    selectedMs = nowMs;
                }
                if (nowMs - selectedMs >= 160)
                {
                    targetX = pointX * (float)gaze["strength"];
                    targetY = pointY * (float)gaze["strength"];
                }
            }

            double age = tracking ? nowMs - selectedMs : double.PositiveInfinity;
            // Convert the 30 Hz cinema prototype's response to elapsed seconds.
            float Follow(double factor) => (float)(1 - Math.Pow(1 - factor, 30 * dt));
            float eye = Follow(age < 360 ? .58 : .15);
            float head = Follow(age > 340 ? .075 : .008);
            eyesX += (targetX - eyesX) * eye;
            eyesY += (targetY - eyesY) * eye;
            headX += (targetX - headX) * head;
            headY += (targetY - headY) * head;
            float amount = 1 - priority;
            X = (-.79f * eyesX + .11f * headX) * amount;
            Y = (-.74f * eyesY + .10f * headY) * amount;
            float turn = amount * (1 - .78f * contact);
            Pitch = 6 * headY * turn;
            Yaw = -8 * headX * turn;
            if (nowMs < releaseUntil)
            {
                float u = (float)((releaseUntil - nowMs) / 360);
                float keep = u * u * (3 - 2 * u);
                Pitch += (releasePitch - Pitch) * keep;
                Yaw += (releaseYaw - Yaw) * keep;
            }
        }
    }
}
#endif
