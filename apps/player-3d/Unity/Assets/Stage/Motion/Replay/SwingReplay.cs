#if STAGE_MOTION_REPLAY
using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using RiggingLab.Stage3D.Input;
using RiggingLab.Stage3D.Runtime;
using UnityEngine;

namespace RiggingLab.Stage3D.Motion
{
    // Offline only. Compare a trusted 3D performance with exactly the same
    // body and facial curves, replacing all authored secondary motion.
    internal static class SwingReplay
    {
        internal static IEnumerable Run(string root, StageAvatar avatar, StageMotion motion)
        {
            var bindings = avatar.Bindings;
            var settings = avatar.Model.motion.swings;
            var joints = settings.Select(s => bindings.Bones[s.role]).ToArray();
            var neutral = joints.Select(j => j.localRotation).ToArray();
            var bundle = AssetBundle.LoadFromFile(Path.Combine(root, "review.bundle"));
            if (!bundle) throw new InvalidDataException("Missing review clip");
            try
            {
                var clip = bundle.LoadAsset<AnimationClip>("performance");
                if (!clip || clip.frameRate <= 0 || clip.length > 60) throw new InvalidDataException("Invalid performance");
                using var camera = new ReplayCamera(false, true);
                // Exercise the calibrated input route before direct animation.
                foreach (var step in Probe(avatar, motion, camera, root)) yield return step;
                // The exported FBX can omit its Animator. Unity player builds
                // require one to sample generic clips, even without a controller.
                if (!avatar.Actor.TryGetComponent<Animator>(out var player))
                    player = avatar.Actor.AddComponent<Animator>();
                player.enabled = false;
                int frames = Mathf.RoundToInt(clip.length * clip.frameRate);
                foreach (string mode in new[] { "fixed", "live" })
                {
                    bool live = mode == "live";
                    var dir = Path.Combine(root, mode);
                    Directory.CreateDirectory(Path.Combine(dir, "frames"));
                    motion.Reset();
                    var initialHead = bindings.Bones["Head"].rotation;
                    float headTurn = 0, swingMax = 0;
                    using var data = new StreamWriter(Path.Combine(dir, "swing.csv"));
                    data.WriteLine("frame," + string.Join(",", settings.Select(s => s.role)));
                    for (int i = 0; i < frames; i++)
                    {
                        clip.SampleAnimation(avatar.Actor, i / clip.frameRate);
                        headTurn = Mathf.Max(headTurn, Quaternion.Angle(initialHead, bindings.Bones["Head"].rotation));
                        for (int j = 0; j < joints.Length; j++) joints[j].localRotation = neutral[j];
                        if (live) motion.ApplyDynamics(1 / clip.frameRate);
                        data.Write(i);
                        for (int j = 0; j < joints.Length; j++)
                        {
                            float angle = Quaternion.Angle(neutral[j], joints[j].localRotation);
                            if (!(angle <= settings[j].limitDeg + .05f)) throw new Exception(settings[j].role);
                            swingMax = Mathf.Max(swingMax, angle);
                            data.Write("," + angle.ToString("F4"));
                        }
                        data.WriteLine();
                        yield return null;
                        camera.Capture(dir, i.ToString("D4"));
                    }
                    Debug.Log($"[MotionReplay] {mode} head={headTurn} swing={swingMax}");
                    if (!(headTurn > 1) || (live && settings.Length > 0 && !(swingMax > .1f)))
                        throw new InvalidDataException("Review clip did not animate the loaded avatar");
                }
            }
            finally { bundle.Unload(true); }
        }

        static IEnumerable Probe(StageAvatar avatar, StageMotion motion, ReplayCamera camera, string root)
        {
            var b = avatar.Bindings;
            var zero = Vector3.zero;
            var calibration = new StageInputCalibration(1, true, zero, zero, zero, zero);
            float fullBlink = 100 * Mathf.Clamp01(avatar.Model.motion.face.blinkSensitivity);
            float Weight(string role) => b.ShapeRenderers[role].GetBlendShapeWeight(b.Shapes[role]);
            var dir = Path.Combine(root, "tracking");
            Directory.CreateDirectory(Path.Combine(dir, "frames"));
            var channels = new[] { "jawOpen", "mouthFunnel", "mouthPucker", "mouthClose", "mouthSmile",
                "mouthStretch", "mouthLowerDown", "mouthUpperUp" };
            for (int i = 0; i < 310; i++)
            {
                var w = new Dictionary<string,float>();
                if (i < 40) w["eyeBlink_L"] = w["eyeBlink_R"] = 1;
                else if (i < 85) w["mouthSmile_L"] = w["mouthSmile_R"] = .85f;
                else
                {
                    // jawOpen alone is ambiguous. Test each authored vowel with all eight observations.
                    int row = (i - 85) / 45;
                    for (int c = 0; c < channels.Length; c++)
                    {
                        float value = avatar.Model.motion.face.vowelReferences[row * 8 + c];
                        if (c < 4) w[channels[c]] = value;
                        else w[channels[c]+"_L"] = w[channels[c]+"_R"] = value;
                    }
                }
                var eye = new Vector3(-9, 12, 0);
                var sample = new StageInputSample(i+1, i*1000d/60, true, new Vector3(4,16,12),
                    zero, eye, eye, w, calibration, i >= 130);
                motion.Tick(new StageInputFrame(StageInputState.Tracking, true, 0, sample), 1f/60);
                foreach (var vowel in "AIUEO")
                    if (Weight("Ink_"+vowel) != Weight("Mouth_"+vowel)) throw new Exception("Outline mismatch");
                if (i == 39 && (Weight("Blink") < .9f * fullBlink || Weight("Blink") > fullBlink + .001f) ||
                    i == 84 && (Weight("EyeSmile") < 90 || Weight("MouthSmile") < 90) ||
                    i == 129 && Weight("GazeRight") < 10 ||
                    i == 174 && (Weight("GazeLeft") < 10 || Weight("GazeRight") > .1f))
                    throw new Exception($"Tracking probe at {i}: gaze={Weight("GazeLeft")}/{Weight("GazeRight")}, blink={Weight("Blink")}, smile={Weight("EyeSmile")}");
                bool vowelEnd = i >= 129 && (i - 129) % 45 == 0;
                if (vowelEnd && Weight("Mouth_" + "AIUEO"[(i-129)/45]) < 20)
                    throw new Exception("Vowel response failed at " + i);
                if (i == 39 || i == 84 || vowelEnd)
                {
                    yield return null;
                    camera.Capture(dir, i.ToString("D4"));
                }
            }
            motion.Tick(new StageInputFrame(StageInputState.Disconnected,false,2,null),2);
            motion.Reset();
            if (b.Shapes.Keys.Any(key => Mathf.Abs(Weight(key)) > .001f)) throw new Exception("Stale shape");
            Debug.Log("[MotionReplay] blink, smile, vowels, ink, gaze, mirror and reset OK");
        }
    }
}
#endif
