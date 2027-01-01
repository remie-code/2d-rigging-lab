using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json;
using RiggingLab.Stage3D.Format;
using RiggingLab.Stage3D.Motion;
using UnityEditor;
using UnityEngine;
using Q = UnityEngine.Quaternion;
using V = UnityEngine.Vector3;

// Editor only. The old poses and Link profiles come from the preserved partial class.
public static partial class Act34
{
    static float[] XYZ(V p) => new[] { p.x, p.y, p.z };
    static float[] XYZW(Q q) => new[] { q.x, q.y, q.z, q.w };

    static float[] VerticalRange(SkinnedMeshRenderer skin)
    {
        var mesh = new Mesh();
        skin.BakeMesh(mesh, false);
        var heights = mesh.vertices.Select(v => skin.transform.TransformPoint(v).y).ToArray();
        UnityEngine.Object.DestroyImmediate(mesh);
        return new[] { heights.Min(), heights.Max() };
    }

    static StageCalibration Calibrate()
    {
        var ranges = actor.GetComponentsInChildren<SkinnedMeshRenderer>()
            .ToDictionary(r => r.name, VerticalRange);
        File.WriteAllText(Out + "/heights.json", JsonConvert.SerializeObject(ranges));
        var legs = new[] { "LowerLeg.L", "Foot.L", "LowerLeg.R", "Foot.R" }
            .Select(role => new RolePath {
                role = role, path = AnimationUtility.CalculateTransformPath(rig[role], actor.transform)
            }).ToArray();

        // The model has a scaled armature. Store metres, not scaled Transform local units.
        Gesture(108 / 30f, 3);
        var tip = rig["Index3.R"].position;
        var head = rig["Head"];
        var hand = rig["Hand.R"];
        var root = actor.transform;
        var chin = new StageChinContact {
            headPointM = XYZ(Q.Inverse(head.rotation) * (tip - head.position)),
            handPointM = XYZ(Q.Inverse(hand.rotation) * (tip - hand.position)),
            wristRotation = XYZW(Q.Inverse(head.rotation) * hand.rotation),
            elbowDirection = XYZ(Q.Inverse(root.rotation) *
                (rig["LowerArm.R"].position - rig["UpperArm.R"].position).normalized)
        };
        var profile = new StageCalibration {
            version = 1, modelId = model.modelId, sha256 = model.sha256,
            heightM = ranges["Portrait"][1] - ranges.Values.Min(r => r[0]),
            rest = Array.Empty<StageRestRotation>(), legs = legs,
            contacts = new StageContacts { chinRight = chin }
        };
        var validated = StageFormat.BindCalibration(profile, model, root, binding);
        if (!validated.HasPlantedFeet || !validated.HasChinRight)
            throw new InvalidDataException("Missing feet or hand contact");
        return profile;
    }

    static void SampleAct(int number, Act act, int frames, int rate)
    {
        var response = new ExpressionResponse();
        var samples = new List<Dictionary<string, float[]>>();
        var fingers = binding.Fingers.Keys.Where(k => !k.StartsWith("Thumb")).OrderBy(k => k, StringComparer.Ordinal);
        float Read(string role) => Mathf.Clamp01(portrait.GetBlendShapeWeight(binding.Shapes[role]) / 100);
        for (int i = 0; i <= frames; i++)
        {
            float t = i / (float)rate;
            act.Sample(t);
            // WryTrio.WryShots and Links.LinkFrames. Capture pre-blink response only.
            if (number == 47)
            {
                if (i == 9) response.Set(0, .96f, .65f);
                if (i == 79) response.Set(0, .68f, .5f);
                if (i == 110) response.Set(0, .92f, .49f);
                if (i == 155) response.Set(0, .55f, 1);
                if (i == 203) response.Set(0, 0, 1.47f);
            }
            if (number == 34)
            {
                // The first 30 Hz key at/after the 1.47 s entry is frame 45.
                if (i == 45) response.Set(1, 0, .19f);
                if (i == 65) response.Set(.64f, 0, .44f);
                if (i == 86) response.Set(0, 0, .64f);
            }
            response.Advance(1f / rate);
            var sample = new Dictionary<string, float[]>();
            foreach (var name in new[] { "Hips", "Spine", "Chest", "Neck", "Head", "Shoulder.L",
                "Shoulder.R", "UpperArm.L", "LowerArm.L", "Hand.L", "UpperArm.R", "LowerArm.R", "Hand.R" })
                sample["rotation." + name] = XYZW(rig[name].rotation * Q.Inverse(rot[name]));
            foreach (var name in fingers)
                sample["finger." + name] = XYZW(rig[name].localRotation * Q.Inverse(local[name]));
            sample["position.Hips"] = XYZ(rig["Hips"].position - pos["Hips"]);
            sample["face.Blink"] = new[] { Read("Blink") };
            sample["face.EyeSmile"] = new[] { Read("EyeSmile") };
            sample["face.MouthSmile"] = new[] { Read("MouthSmile") };
            sample["gaze.xy"] = new[] { Read("GazeRight") - Read("GazeLeft"), Read("GazeUp") - Read("GazeDown") };
            if (number == 34) sample["face.Startled"] = new[] { response.Startled };
            if (number == 47) sample["face.WrySmile"] = new[] { response.WrySmile };
            if (act.atChin) sample["contact.chinRight"] = new[] { Hold(t, 2.5f, 2.84f, 5.37f, 5.70f) };
            samples.Add(sample);
        }
        var raw = new { number, rate, act.start, act.tempo, act.stance, act.hold, act.drop, samples };
        File.WriteAllText(Out + "/sample-" + number + ".json", JsonConvert.SerializeObject(raw));
    }

    public static void Author()
    {
        Start();
        if (actor.transform.rotation != Q.identity || binding.Fingers.Count != 30)
            throw new InvalidDataException("Expected the 35-lite reference rig and finger bindings");
        File.WriteAllText(Out + "/profile.json", JsonConvert.SerializeObject(Calibrate()));
        SampleAct(10, Partner, 240, 30);
        SampleAct(11, Lean, 240, 30);
        SampleAct(19, Amused, 300, 30);
        SampleAct(34, Startle, 240, 30);
        SampleAct(45, Think, 240, 30);
        // Take 47 has no historical Link. Start at its first frame with Lean's timing.
        SampleAct(47, new Act(t => WryPose(t, 47), 0, Lean.tempo, Lean.stance, Lean.hold, Lean.drop), 292, 40);
        Debug.Log("W3 sampled six performances");
    }
}
