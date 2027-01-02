using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using UnityEngine;

namespace RiggingLab.Stage3D.Format
{
    // Optional, separately installed data for one specific exported bundle.
    [Serializable]
    public sealed class StageCalibration
    {
        public int version;
        public string modelId, sha256;
        public float heightM;
        public StageRestRotation[] rest;
        public RolePath[] legs;
        public StageContacts contacts;
    }

    [Serializable]
    public sealed class StageRestRotation
    {
        public string role;
        public float[] rotation;
    }

    [Serializable]
    public sealed class StageContacts
    {
        public StageChinContact chinRight;
    }

    [Serializable]
    public sealed class StageChinContact
    {
        public float[] headPointM, handPointM, wristRotation, elbowDirection;
    }

    public sealed class StageCalibrationBindings
    {
        public readonly StageCalibration Calibration;
        public readonly IReadOnlyDictionary<string, Transform> Legs;
        public bool HasPlantedFeet => Legs.Count == 4;
        public readonly bool HasChinRight;

        internal StageCalibrationBindings(StageCalibration calibration, Dictionary<string, Transform> legs, bool fingers)
        {
            Calibration = calibration;
            Legs = legs;
            HasChinRight = fingers && calibration.contacts?.chinRight != null;
        }
    }

    public static partial class StageFormat
    {
        static readonly Dictionary<string, string> LegParents = new Dictionary<string, string> {
            { "LowerLeg.L", "UpperLeg.L" }, { "Foot.L", "LowerLeg.L" },
            { "LowerLeg.R", "UpperLeg.R" }, { "Foot.R", "LowerLeg.R" }
        };

        public static StageCalibration ParseCalibration(string text)
        {
            var calibration = Decode<StageCalibration>(text);
            ValidateCalibration(calibration);
            return calibration;
        }

        static void ValidateCalibration(StageCalibration calibration)
        {
            if (calibration == null || calibration.version != 1)
                throw new InvalidDataException("Expected calibration version 1");
            ValidateIdentity(calibration.modelId, calibration.sha256);
            if (!Finite(calibration.heightM) || calibration.heightM <= 0)
                throw new InvalidDataException("Invalid calibration heightM");

            void CheckVector(float[] values, string name, int size)
            {
                if (values == null || values.Length != size || !values.All(Finite))
                    throw new InvalidDataException("Invalid calibration " + name);
                double norm = values.Sum(v => (double)v * v);
                if (size == 4 && Math.Abs(norm - 1) > 1e-4)
                    throw new InvalidDataException("Expected unit quaternion for " + name);
            }

            if (calibration.legs != null)
                ValidatePaths("legs", calibration.legs, LegParents.Keys, new HashSet<string>());
            if (calibration.rest == null) throw new InvalidDataException("Missing calibration rest");
            var available = new HashSet<string>(BoneParents(Array.Empty<StageSwing>()).Keys);
            available.UnionWith(FingerRoles);
            if (calibration.legs != null) available.UnionWith(LegParents.Keys);
            foreach (var entry in calibration.rest)
            {
                if (entry == null || !available.Remove(entry.role))
                    throw new InvalidDataException("Unknown or duplicate rest role: " + entry?.role);
                CheckVector(entry.rotation, "rest.rotation", 4);
            }
            if (calibration.contacts == null) return;
            var chin = calibration.contacts.chinRight ?? throw new InvalidDataException("Missing chinRight");
            CheckVector(chin.headPointM, nameof(chin.headPointM), 3);
            CheckVector(chin.handPointM, nameof(chin.handPointM), 3);
            CheckVector(chin.wristRotation, nameof(chin.wristRotation), 4);
            CheckVector(chin.elbowDirection, nameof(chin.elbowDirection), 3);
            double lengthSquared = chin.elbowDirection.Sum(v => (double)v * v);
            if (lengthSquared < 1e-10 || lengthSquared > float.MaxValue)
                throw new InvalidDataException("Invalid elbowDirection");
        }

        // No transform is modified. If this fails the caller can continue with the original bindings.
        public static StageCalibrationBindings BindCalibration(StageCalibration calibration, StageModel model,
            Transform root, StageBindings bindings)
        {
            ValidateCalibration(calibration);
            if (!root || model == null || bindings == null || bindings.Root != root ||
                bindings.ModelId != model.modelId || bindings.BundleSha256 != model.sha256 ||
                calibration.modelId != model.modelId || calibration.sha256 != model.sha256)
                throw new InvalidDataException("Calibration does not match the bound modelId or sha256");

            var legs = new Dictionary<string, Transform>();
            if (calibration.legs != null)
            {
                var used = new HashSet<Transform>(bindings.Bones.Values.Concat(bindings.Fingers.Values)
                    .Concat(bindings.Sleeves.Values).Concat(bindings.Renderers.Values.Select(r => r.transform)));
                foreach (var entry in calibration.legs)
                {
                    var node = Resolve(root, entry);
                    if (bindings.Bones.TryGetValue(entry.role, out var tracked)
                        ? tracked != node : !used.Add(node))
                        throw new InvalidDataException("Duplicate leg binding: " + entry.role);
                    legs.Add(entry.role, node);
                }
                var skinned = new HashSet<Transform>(root.GetComponentsInChildren<Component>(true)
                    .OfType<SkinnedMeshRenderer>().SelectMany(skin => skin.bones));
                foreach (var pair in legs)
                {
                    var parent = LegParents[pair.Key];
                    CheckJoint(pair.Key, pair.Value, parent,
                        legs.TryGetValue(parent, out var joint) ? joint : bindings.Bones[parent]);
                    if (!skinned.Contains(pair.Value)) throw new InvalidDataException("Leg absent from skin bones: " + pair.Key);
                }
            }
            foreach (var entry in calibration.rest)
                if (!legs.ContainsKey(entry.role) && !(FingerParents.ContainsKey(entry.role)
                    ? bindings.Fingers.ContainsKey(entry.role) : bindings.Bones.ContainsKey(entry.role)))
                    throw new InvalidDataException("Unbound rest role: " + entry.role);
            return new StageCalibrationBindings(calibration, legs, bindings.Fingers.Count == FingerParents.Count);
        }
    }
}
