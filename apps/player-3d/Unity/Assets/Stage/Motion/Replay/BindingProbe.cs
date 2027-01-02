#if STAGE_MOTION_REPLAY
using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Format;
using RiggingLab.Stage3D.Input;
using RiggingLab.Stage3D.Runtime;
using UnityEngine;

namespace RiggingLab.Stage3D.Motion
{
    // Exercise the production bindings and input switch without a live socket or a recorded clip.
    internal static class BindingProbe
    {
        static void CheckWeights(StageAvatar avatar, StageCalibrationBindings calibration)
        {
            var required = new Dictionary<string, Transform>(avatar.Bindings.Fingers);
            if (avatar.Model.motion.version == 1)
                foreach (var role in StageFormat.TrackingLegRoles)
                    if (avatar.Bindings.Bones.TryGetValue(role, out var bone)) required.Add(role, bone);
            if (calibration != null)
                foreach (var leg in calibration.Legs) required[leg.Key] = leg.Value;
            if (required.Count == 0) return;
            var weighted = new HashSet<Transform>();
            foreach (var skin in avatar.Actor.GetComponentsInChildren<SkinnedMeshRenderer>(true))
            {
                var bones = skin.bones;
                foreach (var w in skin.sharedMesh.boneWeights)
                {
                    if (w.weight0 > 0) weighted.Add(bones[w.boneIndex0]);
                    if (w.weight1 > 0) weighted.Add(bones[w.boneIndex1]);
                    if (w.weight2 > 0) weighted.Add(bones[w.boneIndex2]);
                    if (w.weight3 > 0) weighted.Add(bones[w.boneIndex3]);
                }
            }
            foreach (var role in required)
                if (!weighted.Contains(role.Value)) throw new Exception("Missing skin weight: " + role.Key);
            Debug.Log($"[BindingProbe] positive skin weights on {required.Count} finger/leg roles");
        }

        static void CheckTrackingLegs(StageAvatar avatar, StageMotion motion)
        {
            var b = avatar.Bindings;
            var bones = b.Bones;
            var basis = avatar.Actor.transform.rotation;
            var feet = PlantedFeet.ForTracking(b, basis);
            if (feet == null)
            {
                if (StageFormat.TrackingLegRoles.Any(bones.ContainsKey))
                    throw new Exception("Incomplete tracking legs");
                Debug.Log("[BindingProbe] no tracking legs, legacy path");
                return;
            }
            var rest = StageFormat.TrackingLegRoles.Select(role => bones[role])
                .Select(t => (bone: t, position: t.localPosition, rotation: t.localRotation)).ToArray();
            float worst = 0;
            foreach (var sign in new[] { -1, 1 })
            {
                bones["Hips"].position += basis * new Vector3(sign * .04f, 0, 0);
                float error = feet.Plant();
                if (!(error < 1)) throw new Exception($"Foot drift {error} mm");
                worst = Mathf.Max(worst, error);
                foreach (var joint in rest)
                {
                    joint.bone.localRotation *= Quaternion.Euler(10, 0, 0);
                    joint.bone.localPosition += Vector3.up * .01f;
                }
                motion.Reset();
                foreach (var joint in rest)
                    if (joint.bone.localPosition != joint.position ||
                        Quaternion.Angle(joint.bone.localRotation, joint.rotation) > .1f)
                        throw new Exception("Leg restoration failed: " + joint.bone.name);
            }
            Debug.Log($"[BindingProbe] restored both shins and feet, max anchor error {worst} mm");
        }

        static StageHandFrame RaisedHands()
        {
            object Point(int x, int y) => new { x, y, score = 1 };
            object Side(int sign) => new {
                held = false, lastDetectedUs = 1000000,
                arm = new[] { Point(640 + sign * 120, 360), Point(640 + sign * 200, 460), Point(640 + sign * 225, 300) },
                hand = Enumerable.Range(0, 21).Select(i => i == 0 ? Point(640 + sign * 225, 300) :
                    Point(640 + sign * (205 + (i - 1) / 4 * 10), 270 - (i - 1) % 4 * 12)).ToArray()
            };
            var sample = new StageHandObservation(JObject.FromObject(new {
                version = 1, generation = 1, seq = 1, captureUs = 1000000, ageUs = 0,
                width = 1280, height = 720, left = Side(1), right = Side(-1)
            }));
            return new StageHandFrame(HandInputState.Fresh, sample, true, false, 0);
        }

        internal static IEnumerable Run(string root, StageAvatar avatar, StageMotion motion)
        {
            const float dt = 1f / 60;
            var b = avatar.Bindings;
            var profile = Path.Combine(root, "profile.json");
            var calibration = File.Exists(profile) ? StageFormat.BindCalibration(
                StageFormat.ParseCalibration(File.ReadAllText(profile)), avatar.Model, avatar.Actor.transform, b) : null;
            Debug.Log($"[BindingProbe] shapes={b.Shapes.Count} fingers={b.Fingers.Count} sleeves={b.Sleeves.Count} " +
                      $"legs={calibration?.Legs.Count ?? 0} chin={calibration?.HasChinRight ?? false}");
            CheckWeights(avatar, calibration);
            if (avatar.Model.motion.version == 1) CheckTrackingLegs(avatar, motion);

            float Weight(string role) => b.ShapeRenderers[role].GetBlendShapeWeight(b.Shapes[role]);
            void Set(string role, float value) => b.ShapeRenderers[role].SetBlendShapeWeight(b.Shapes[role], value);
            void Expect(string role, float value)
            {
                if (!(Mathf.Abs(Weight(role) - value) < .001f))
                    throw new Exception($"Expected {role}={value}, got {Weight(role)}");
            }
            var arm = b.Bones["UpperArm.R"];
            var rest = arm.localRotation;
            var zero = Vector3.zero;
            var sample = new StageInputSample(1, 0, true, zero, zero, zero, zero,
                new Dictionary<string, float> { ["eyeBlink_L"] = 1, ["eyeBlink_R"] = 1 },
                new StageInputCalibration(1, true, zero, zero, zero, zero));
            var frame = new StageInputFrame(StageInputState.Tracking, true, 0, sample);
            var hands = RaisedHands();
            motion.TickAutonomous(1, 0, dt);
            motion.Tick(frame, hands, dt);
            if (!(Weight("Blink") > 0 && Quaternion.Angle(rest, arm.localRotation) > .1f))
                throw new Exception("Expected tracking to drive eyelids and arms");
            bool expressions = b.Shapes.ContainsKey("Startled");
            if (expressions) Expect("Startled", 0);
            motion.ActivateAutonomous();
            motion.ObserveHands(hands);
            motion.Tick(frame, hands, dt);
            Expect("Blink", 0);
            if (Quaternion.Angle(rest, arm.localRotation) > .1f)
                throw new Exception("Stale arm tracking");
            motion.TickAutonomous(1, 0, dt);
            if (expressions)
            {
                using var camera = new ReplayCamera(false, true);
                Directory.CreateDirectory(Path.Combine(root, "frames"));
                Expect("Startled", 100);
                Expect("MouthFlat", 100);
                yield return null;
                camera.Capture(root, "startled");
                motion.TickAutonomous(0, 1, dt);
                Expect("WrySmile", 100);
                Expect("Startled", 0);
                Expect("MouthFlat", 0);
                yield return null;
                camera.Capture(root, "wry");
                Set("Blink", 50);
                Set("EyeSmile", 20);
                Set("MouthSmile", 25);
                Set("Mouth_A", 30);
                Set("Mouth_O", 10);
                motion.TickAutonomous(1, 1, dt);
                Expect("Startled", 20);
                Expect("WrySmile", 20);
                Expect("MouthFlat", 22.5f);
                motion.TickAutonomous(0, 0, dt);
                Expect("Startled", 0);
                Expect("WrySmile", 0);
                Expect("MouthFlat", 0);
            }
            Debug.Log($"[BindingProbe] tracking and autonomous isolation OK, expressions={expressions}");
        }
    }
}
#endif
