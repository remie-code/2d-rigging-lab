#if STAGE_HOST
using System;
using RiggingLab.Stage3D.Format;
using RiggingLab.Stage3D.Input;
using UnityEngine;

namespace RiggingLab.Stage3D.Motion
{
    internal sealed class AutonomousDriver : IDisposable
    {
        static readonly string[] Mouth = { "Mouth_A", "Mouth_I", "Mouth_U", "Mouth_E", "Mouth_O" };
        static readonly string[] Ink = { "Ink_A", "Ink_I", "Ink_U", "Ink_E", "Ink_O" };
        readonly StageBindings bindings;
        readonly StageMotion motion;
        readonly AutonomousIdle idle;
        internal readonly AutonomousBody Body;
        internal readonly AutonomousGaze Reflex = new AutonomousGaze();
        // Retain the actual mix, including an interrupted fade. Live mouth weights stay independent.
        readonly float[] displayed = new float[9], origin = new float[9];
        long lastPlay;
        StageClip previous;
        bool sampled;
        double fadeStart, fadeMs;
#if STAGE_ISOLATED
        readonly AutonomousTrace trace;
        internal void CompleteTrace() => trace?.Complete();
#endif

        internal AutonomousDriver(StageBindings bindings, StageMotionProfile profile, StageMotion motion,
            StageCalibrationBindings calibration, Transform root, System.Random random)
        {
            this.bindings = bindings;
            this.motion = motion;
            idle = new AutonomousIdle(random);
            Body = new AutonomousBody(bindings, calibration, root);
#if STAGE_ISOLATED
            trace = AutonomousTrace.Open(bindings, profile);
#endif
        }

        void Set(string role, float weight)
        {
            if (bindings.Shapes.TryGetValue(role, out int shape))
                bindings.ShapeRenderers[role].SetBlendShapeWeight(shape, weight * 100);
        }

        internal void Apply(AutonomousFrame frame, double nowMs, float dt, StageClip speech, double speechMs, long playSeq,
            StageClip pose, double poseMs, StageClip gesture, double gestureMs, bool interrupted = false)
        {
            idle.Advance(nowMs);
            var active = speech ?? pose;
            double timeMs = speech != null ? speechMs : poseMs;
            bool changed = lastPlay != playSeq || active != previous || interrupted;
            if (changed)
            {
                Array.Copy(displayed, origin, displayed.Length);
                fadeStart = nowMs;
                fadeMs = sampled ? active?.FaceMs ?? 220 : 0;
                lastPlay = playSeq;
                previous = active;
            }
            sampled = true;
            float weight = active != null && active.HasTarget("gaze.weight") ? active.GazeWeight(timeMs)
                : speech != null && speech.HasTarget("gaze.xy") ? 1 : 0;
            float priority = Mathf.Clamp01(weight + (gesture?.GazeWeight(gestureMs) ?? 0));
            Reflex.Advance(frame?.Gaze, nowMs, dt, priority, Body.Contact);
            Body.Apply(active, timeMs, changed, dt, idle.Pitch, idle.Yaw, gesture, gestureMs, Reflex.Pitch, Reflex.Yaw);
            float t = fadeMs > 0 ? Mathf.Clamp01((float)((nowMs - fadeStart) / fadeMs)) : 1;
            float blend = t * t * (3 - 2 * t);
            float Mix(int channel, float target) =>
                displayed[channel] = origin[channel] + blend * (target - origin[channel]);
            float open = 0;
            for (int i = 0; i < Mouth.Length; i++)
            {
                // The parent's vowel weights already sum to the opening.
                float value = frame?.Vowels[i] ?? 0;
                Set(Mouth[i], value);
                Set(Ink[i], value);
                open += value;
            }
            float Face(string role, string target, float fallback = 0)
            {
                if (speech != null && speech.HasTarget(target)) return speech.Face(role, speechMs);
                float value = pose != null && pose.HasTarget(target) ? pose.Face(role, poseMs) : fallback;
                return Mathf.Clamp01(value + (gesture?.Face(role, gestureMs) ?? 0));
            }
            float smile = Mix(0, Face("EyeSmile", "face.EyeSmile"));
            float blink = Mathf.Max(idle.Blink, Mix(1, Face("Blink", "face.Blink"))) * (1 - smile);
            float visible = Mathf.Clamp01(1 - smile - blink);
            Set("EyeSmile", smile);
            Set("Blink", blink);
            Set("Wink.L", Mix(2, Face("Wink.L", "face.Wink.L")) * visible);
            Set("Wink.R", Mix(3, Face("Wink.R", "face.Wink.R")) * visible);
            float startled = Face("Startled", "face.Startled");
            float corners = (.11f + .1f * open) * (1 - startled);
            Set("MouthSmile", Mix(4, Face("MouthSmile", "face.MouthSmile", corners)));

            // Blend signed gaze before splitting it into the four mutually opposing shapes.
            var gaze = active?.Gaze(timeMs) ?? default;
            var delta = gesture?.Gaze(gestureMs) ?? default;
            float gain = speech != null ? weight : 1;
            float Signed(float value) => Math.Max(-1, Math.Min(1, value));
            float x = Mix(5, Signed(gain * gaze.x + delta.x + Reflex.X)) * visible;
            float y = Mix(6, Signed(gain * gaze.y + delta.y + Reflex.Y)) * visible;
            Set("GazeRight", Mathf.Max(0, x));
            Set("GazeLeft", Mathf.Max(0, -x));
            Set("GazeUp", Mathf.Max(0, y));
            Set("GazeDown", Mathf.Max(0, -y));
            motion.TickAutonomous(Mix(7, startled), Mix(8, Face("WrySmile", "face.WrySmile")), dt);
#if STAGE_ISOLATED
            trace?.Write(nowMs, frame?.Sequence ?? -1, speech?.Id, pose?.Id, gesture?.Id, playSeq, speechMs, Body);
#endif
        }

        public void Dispose()
        {
#if STAGE_ISOLATED
            trace?.Dispose();
#endif
        }
    }
}
#endif
