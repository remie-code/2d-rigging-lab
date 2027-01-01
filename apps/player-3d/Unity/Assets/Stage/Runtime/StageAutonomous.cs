#if STAGE_HOST
using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Format;
using RiggingLab.Stage3D.Input;
using RiggingLab.Stage3D.Motion;
using UnityEngine;

namespace RiggingLab.Stage3D.Runtime
{
    // One library per child. Until the last approval page the tracking path remains untouched.
    sealed class StageAutonomous : IDisposable
    {
        readonly Dictionary<string, StageClip> speech = new Dictionary<string, StageClip>();
        readonly Dictionary<string, StageClip> neutral = new Dictionary<string, StageClip>();
        readonly System.Random random;
        string root, profile;
        AutonomousDriver driver;
        long lastPlay;
        double offsetMs, settlingUntil = double.NegativeInfinity;
        StageClip pose, gesture;
        double poseStart, gestureStart;
        (long owner, long generation, long seq) selected = (-1, 0, -1);
        bool restorePose;

        internal bool Active => driver != null;
        internal long FrameSequence { get; private set; }
        internal long PlaySeq { get; private set; }
        internal double ClipMs { get; private set; }
        internal float Contact => driver.Body.Contact;
        internal float FootSlipMm => driver.Body.FootSlipMm;
        internal float WristErrorMm => driver.Body.WristErrorMm;
        internal string PoseId => PlaySeq == 0 ? pose?.Id : null;
        internal string GestureId => gesture?.Id;
        internal float ReflexX => driver.Reflex.X;
        internal float ReflexY => driver.Reflex.Y;
        internal float ReflexPitch => driver.Reflex.Pitch;
        internal float ReflexYaw => driver.Reflex.Yaw;
        internal float GazePriority => driver.Reflex.Priority;

        // A fixed seed lets offline captures use the same player on a repeatable clock.
        internal StageAutonomous(int? seed = null) =>
            random = seed.HasValue ? new System.Random(seed.Value) : new System.Random();

        internal JObject Activate(JObject approval, bool final, StageModel model, StageBindings bindings,
            Transform actor, StageMotion motion)
        {
            if (Active || root != null && (root != (string)approval["root"] || profile != (string)approval["profileSha256"]))
                throw new InvalidDataException("Unexpected activation page");
            var library = StageMotionLibrary.Load(approval, model, bindings, actor);
            root = (string)approval["root"];
            profile = (string)approval["profileSha256"];
            foreach (var pair in library.Speech) speech.Add(pair.Key, pair.Value);
            foreach (var pair in library.Neutral) neutral.Add(pair.Key, pair.Value);
            foreach (var issue in library.Issues) Debug.LogWarning("[Stage3D] " + issue);
            if (final)
            {
                motion.ActivateAutonomous();
                driver = new AutonomousDriver(bindings, model.motion, motion, library.Calibration, actor, random);
            }
            return library.Capabilities;
        }

        StageClip FindNeutral(string id, string kind) =>
            id != null && neutral.TryGetValue(id, out var clip) && clip.Kind == kind ? clip : null;

        JObject Select(AutonomousFrame frame, double nowMs, bool speaking, out bool interrupted)
        {
            interrupted = false;
            if (gesture != null && nowMs - gestureStart >= gesture.DurationMs) gesture = null;
            if (speaking) gesture = null;
            var selection = frame?.Neutral;
            if (selection == null)
            {
                interrupted = gesture != null;
                restorePose = frame == null && (pose != null || restorePose);
                pose = gesture = null;
                return null;
            }
            var next = ((long)selection["owner"], (long)selection["generation"], (long)selection["selectionSeq"]);
            // Sequence belongs to this child, including the return to standalone owner (0,0).
            int order = next.Item3.CompareTo(selected.seq);
            if (order < 0) return null;
            // A live frame after a stall may restore the held pose, never the previous gesture.
            if (order == 0 && (next != selected || !restorePose)) return null;
            restorePose = false;
            bool contextChanged = selected.owner != next.Item1 || selected.generation != next.Item2;
            selected = next;
            var nextPose = FindNeutral((string)selection["poseId"], "sustained");
            interrupted = gesture != null || contextChanged && pose != null;
            if (pose != nextPose || contextChanged) { pose = nextPose; poseStart = nowMs; }
            // Consume the selection even if speech won this render. A stale choice cannot
            // start later or notify the parent that an invisible gesture was performed.
            if (order == 0 || speaking) return null;
            gesture = FindNeutral((string)selection["gestureId"], "temporary");
            gestureStart = nowMs;
            if (gesture == null) return null;
            return new JObject {
                ["type"] = "autonomousGestureStarted", ["owner"] = selected.owner,
                ["generation"] = selected.generation, ["selectionSeq"] = selected.seq, ["gestureId"] = gesture.Id
            };
        }

        internal JObject Tick(StageAutonomousInbox inbox, double nowMs, float dt)
        {
            var (frame, clipId, elapsedMs, playSeq) = inbox.Read(nowMs);
            FrameSequence = frame?.Sequence ?? 0;
            StageClip clip = null;
            if (clipId != null && speech.TryGetValue(clipId, out var candidate))
            {
                if (lastPlay != playSeq)
                {
                    // A delayed play after begin can still interrupt the return to rest.
                    offsetMs = PlaySeq != 0 || pose != null || gesture != null || nowMs < settlingUntil ? candidate.CueMs : 0;
                    lastPlay = playSeq;
                }
                if (elapsedMs + offsetMs < candidate.DurationMs) clip = candidate;
            }
            if (PlaySeq != 0 && clip == null) settlingUntil = nowMs + AutonomousBody.IdleSettleMs;
            PlaySeq = clip == null ? 0 : playSeq;
            ClipMs = clip == null ? 0 : elapsedMs + offsetMs;
            var notification = Select(frame, nowMs, clip != null, out bool interrupted);
            driver.Apply(frame, nowMs, dt, clip, ClipMs, PlaySeq, clip == null ? pose : null,
                nowMs - poseStart, gesture, nowMs - gestureStart, clip == null && interrupted);
            return notification;
        }

#if STAGE_ISOLATED
        internal void CompleteTrace() => driver?.CompleteTrace();
#endif
        public void Dispose() => driver?.Dispose();
    }
}
#endif
