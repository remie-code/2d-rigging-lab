using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using UnityEngine;

namespace RiggingLab.Stage3D.Format
{
    public static partial class StageFormat
    {
        static readonly Dictionary<string, string> Parents = BoneParents();
        static readonly Dictionary<string, string> FingerParents = BuildFingerParents();

        public static IEnumerable<string> SleeveRoles => new[] { "Sleeve.L", "SleeveEnd.L", "Sleeve.R", "SleeveEnd.R" };
        public static IEnumerable<string> TrackingLegRoles => LegParents.Keys.ToArray();
        public static IEnumerable<string> FingerRoles => FingerParents.Keys.ToArray();

        static Dictionary<string, string> BuildFingerParents()
        {
            var parents = new Dictionary<string, string>();
            foreach (var side in new[] { ".L", ".R" })
            foreach (var digit in new[] { "Thumb", "Index", "Middle", "Ring", "Little" })
            {
                string parent = "Hand" + side;
                for (int i = 1; i <= 3; i++)
                {
                    string role = digit + i + side;
                    parents.Add(role, parent);
                    parent = role;
                }
            }
            return parents;
        }

        static readonly string[] RendererRoles = { "Portrait", "Garment" };
        static readonly string[] ShapeRoles = { "Blink", "EyeSmile", "Mouth_A", "Mouth_I", "Mouth_U", "Mouth_E", "Mouth_O" };
        static readonly string[] FaceRoles = ShapeRoles.Concat(new[] {
            "GazeLeft", "GazeRight", "GazeUp", "GazeDown", "Wink.L", "Wink.R", "MouthSmile",
            "Ink_A", "Ink_I", "Ink_U", "Ink_E", "Ink_O"
        }).ToArray();

        public static IEnumerable<string> RequiredShapes(StageMotionProfile profile) =>
            (profile?.version == 2 ? FaceRoles : ShapeRoles).ToArray();

        // Version 2 can add these three Portrait shapes as one optional set.
        static readonly string[] ExpressionRoles = { "Startled", "WrySmile", "MouthFlat" };

        public static IEnumerable<string> ExpressionShapes(StageMotionProfile profile) =>
            profile?.version == 2 ? ExpressionRoles.ToArray() : Array.Empty<string>();

        static IEnumerable<string> ExpectedShapes(StageModel model)
        {
            var extra = ExpressionShapes(model.motion);
            var required = RequiredShapes(model.motion);
            return model.shapes != null && model.shapes.Any(s => extra.Contains(s?.role))
                ? required.Concat(extra) : required;
        }

        public static IEnumerable<string> RequiredBones(StageMotionProfile profile) =>
            ParentsFor(profile).Keys.ToArray();

        static Dictionary<string, string> ParentsFor(StageMotionProfile profile) =>
            profile?.version == 2 ? BoneParents(profile.swings ?? Array.Empty<StageSwing>()) : Parents;

        // Logical roles describe the required topology, independent of asset names.
        static Dictionary<string, string> BoneParents(StageSwing[] swings = null)
        {
            var result = new Dictionary<string, string>();
            void Chain(string parent, params string[] roles)
            {
                foreach (var role in roles)
                {
                    result.Add(role, parent);
                    parent = role;
                }
            }
            Chain(null, "Hips", "Spine", "Chest", "Neck", "Head");
            foreach (var side in new[] { ".L", ".R" })
            {
                Chain("Hips", "UpperLeg" + side);
                Chain("Chest", "Shoulder" + side, "UpperArm" + side, "LowerArm" + side, "Hand" + side);
                if (swings == null) Chain("Head", "Eye" + side);
            }
            if (swings != null)
            {
                foreach (var swing in swings)
                {
                    if (result.ContainsKey(swing.role) || swing.role == "TieChest")
                        throw new InvalidDataException("Duplicate or reserved swing role: " + swing.role);
                    Chain(swing.parent, swing.role);
                }
                return result;
            }
            Chain("Chest", "TieChest");
            Chain("Chest", "TieRoot", "Tie01", "Tie02", "Tie03", "Tie04");
            void Strand(string prefix, int links)
            {
                var roles = Enumerable.Range(1, links).Select(i => prefix + "_" + i).ToList();
                roles.Add(prefix + "_End");
                Chain("Head", roles.ToArray());
            }
            for (int i = 0; i < 5; i++) Strand("Fall" + i, 6);
            foreach (var side in new[] { "L", "R" })
            {
                Strand("Lock" + side, 4);
                Strand("Flick" + side, 3);
            }
            for (int i = 0; i < 3; i++) Strand("Bangs" + i, 2);
            return result;
        }

        static bool Finite(float value) => !float.IsNaN(value) && !float.IsInfinity(value);
        static bool Finite(Vector3 v) => Finite(v.x) && Finite(v.y) && Finite(v.z);

        public static void Validate(StageModel model)
        {
            model?.motion?.Validate();
            ValidateMetadata(model);
            if (model.motion == null) throw new InvalidDataException("Missing motion");
        }

        static void ValidateIdentity(string modelId, string sha256)
        {
            if (!Regex.IsMatch(modelId ?? "", @"\A[A-Za-z0-9][A-Za-z0-9_.-]{0,127}\z"))
                throw new InvalidDataException("Invalid modelId");
            if (!Regex.IsMatch(sha256 ?? "", @"\A[0-9a-f]{64}\z")) throw new InvalidDataException("Invalid sha256");
        }

        static void ValidateMetadata(StageModel model)
        {
            if (model == null) throw new InvalidDataException("Missing stage model");
            if (model.schemaVersion != 1) throw new InvalidDataException("Expected schemaVersion 1");
            ValidateIdentity(model.modelId, model.sha256);
            var name = model.displayName;
            // Stage's String.trim() also treats U+FEFF as whitespace.
            if (string.IsNullOrEmpty(name) || name.Length > 128 || name != name.Trim() ||
                name[0] == '\uFEFF' || name[name.Length - 1] == '\uFEFF' || name.Any(char.IsControl))
                throw new InvalidDataException("Invalid displayName");
            if (model.unityVersion != "2022.3.22f1") throw new InvalidDataException("Expected unityVersion 2022.3.22f1");
            if (model.target != "StandaloneWindows64") throw new InvalidDataException("Expected target StandaloneWindows64");
            if (model.bundle != "avatar.bundle") throw new InvalidDataException("Expected bundle avatar.bundle");
            if (model.asset != "avatar") throw new InvalidDataException("Expected asset avatar");

            var camera = model.camera;
            if (camera == null) throw new InvalidDataException("Missing camera");
            if (!Finite(camera.heightM)) throw new InvalidDataException("Non-finite camera.heightM");
            if (!Finite(camera.distanceM) || camera.distanceM <= 0) throw new InvalidDataException("Invalid camera.distanceM");
            if (!Finite(camera.verticalFovDeg) || camera.verticalFovDeg <= 0 || camera.verticalFovDeg >= 180)
                throw new InvalidDataException("Invalid camera.verticalFovDeg");

            var paths = new HashSet<string>();
            var bones = RequiredBones(model.motion);
            if (model.motion?.version == 1 && model.bones != null &&
                model.bones.Any(b => b?.role != null && LegParents.ContainsKey(b.role)))
                bones = bones.Concat(TrackingLegRoles);
            ValidatePaths("bones", model.bones, bones, paths);
            if (model.fingers != null)
                ValidatePaths("fingers", model.fingers, FingerParents.Keys, paths);
            if (model.sleeves != null)
                ValidatePaths("sleeves", model.sleeves, SleeveRoles, paths);
            ValidatePaths("renderers", model.renderers, model.motion?.version == 2 ?
                new[] { "Portrait", "Garment", "Ink" } : RendererRoles, paths);

            var names = new HashSet<string>();
            CheckRoles("shapes", model.shapes, ExpectedShapes(model), s => s?.role);
            foreach (var shape in model.shapes)
            {
                var expected = shape.role.StartsWith("Ink_", StringComparison.Ordinal) ? "Ink" : "Portrait";
                if (shape.renderer != expected)
                    throw new InvalidDataException($"{shape.role} requires renderer {expected}");
                if (string.IsNullOrWhiteSpace(shape.name) || shape.name.Any(char.IsControl))
                    throw new InvalidDataException($"Invalid shape name for {shape.role}");
                if (!names.Add(shape.renderer + "/" + shape.name))
                    throw new InvalidDataException($"Duplicate shape name for {shape.role}: {shape.name}");
            }
        }

        static void CheckRoles<T>(string field, T[] entries, IEnumerable<string> required, Func<T, string> roleOf)
        {
            if (entries == null) throw new InvalidDataException($"Missing {field}");
            var missing = new HashSet<string>(required);
            for (int i = 0; i < entries.Length; i++)
            {
                string role = roleOf(entries[i]);
                if (string.IsNullOrEmpty(role)) throw new InvalidDataException($"Missing {field}[{i}].role");
                if (!missing.Remove(role)) throw new InvalidDataException($"Unknown or duplicate {field}[{i}].role: {role}");
            }
            if (missing.Count != 0) throw new InvalidDataException($"Missing {field} role: {missing.First()}");
        }

        static void ValidatePaths(string field, RolePath[] entries, IEnumerable<string> required, HashSet<string> paths)
        {
            CheckRoles(field, entries, required, e => e?.role);
            foreach (var entry in entries)
            {
                string path = entry.path;
                if (string.IsNullOrEmpty(path) || path.Contains("\\") || path.Any(char.IsControl) ||
                    path.Split('/').Any(s => string.IsNullOrWhiteSpace(s) || s == "." || s == ".."))
                    throw new InvalidDataException($"Invalid path for {entry.role}: {path}");
                if (!paths.Add(path)) throw new InvalidDataException($"Duplicate path for {entry.role}: {path}");
            }
        }

        static void CheckJoint(string role, Transform node, string parent, Transform expected)
        {
            var q = node.rotation;
            if (!Finite(node.position) || !Finite(node.lossyScale) ||
                !Finite(q.x) || !Finite(q.y) || !Finite(q.z) || !Finite(q.w))
                throw new InvalidDataException($"Non-finite transform for {role}");
            if (parent == null) return;
            if (node.parent != expected)
                throw new InvalidDataException($"Wrong parent for {role}, expected {parent}");
            float length = (node.position - node.parent.position).sqrMagnitude;
            if (!Finite(length) || length <= 0)
                throw new InvalidDataException($"Zero or invalid link length for {role} from {parent}");
        }

        public static StageBindings Bind(StageModel model, Transform root)
        {
            Validate(model);
            if (!root || !root.gameObject.activeSelf) throw new InvalidDataException("Missing or inactive avatar root");
            var bindings = new StageBindings { Root = root, ModelId = model.modelId, BundleSha256 = model.sha256 };
            var parents = ParentsFor(model.motion);
            foreach (var bone in model.bones)
                bindings.Bones.Add(bone.role, Resolve(root, bone));
            if (model.fingers != null)
                foreach (var finger in model.fingers)
                    bindings.Fingers.Add(finger.role, Resolve(root, finger));

            foreach (var pair in bindings.Bones)
            {
                if (!parents.TryGetValue(pair.Key, out var parent)) parent = LegParents[pair.Key];
                CheckJoint(pair.Key, pair.Value, parent, parent == null ? null : bindings.Bones[parent]);
            }
            foreach (var pair in bindings.Fingers)
            {
                string parent = FingerParents[pair.Key];
                CheckJoint(pair.Key, pair.Value, parent,
                    bindings.Fingers.TryGetValue(parent, out var joint) ? joint : bindings.Bones[parent]);
            }

            if (model.sleeves != null)
            {
                foreach (var entry in model.sleeves)
                    bindings.Sleeves.Add(entry.role, Resolve(root, entry));
                foreach (var side in new[] { ".L", ".R" })
                {
                    var sleeve = bindings.Sleeves["Sleeve" + side];
                    var end = bindings.Sleeves["SleeveEnd" + side];
                    CheckJoint("Sleeve" + side, sleeve, "LowerArm" + side, bindings.Bones["LowerArm" + side]);
                    float length = (end.position - sleeve.position).sqrMagnitude;
                    if (!end.IsChildOf(sleeve) || !Finite(length) || length < 1e-10f)
                        throw new InvalidDataException("Invalid sleeve end: " + side);
                }
            }

            foreach (var entry in model.renderers)
            {
                var skins = Resolve(root, entry).GetComponents<SkinnedMeshRenderer>();
                if (skins.Length != 1 || !skins[0] || !skins[0].sharedMesh)
                    throw new InvalidDataException($"Expected one SkinnedMeshRenderer with mesh for {entry.role}: {entry.path}");
                bindings.Renderers.Add(entry.role, skins[0]);
            }
            foreach (var shape in model.shapes)
            {
                var mesh = bindings.Renderers[shape.renderer].sharedMesh;
                int index = mesh.GetBlendShapeIndex(shape.name);
                if (index < 0 || mesh.GetBlendShapeName(index) != shape.name)
                    throw new InvalidDataException($"Missing {shape.role} on {shape.renderer}: {shape.name}");
                bindings.Shapes.Add(shape.role, index);
                bindings.ShapeRenderers.Add(shape.role, bindings.Renderers[shape.renderer]);
            }
            ValidateComponents(root, bindings);
            return bindings;
        }

        static void ValidateComponents(Transform root, StageBindings bindings)
        {
            var skinned = new HashSet<Transform>();
            // Include renderers without a motion role and inactive children.
            foreach (var component in root.GetComponentsInChildren<Component>(true))
            {
                if (!component || !(component is Transform || component is Animator || component is SkinnedMeshRenderer))
                    throw new InvalidDataException("Missing or unsupported component: " + component);
                if (component is Animator animator && (animator.enabled || animator.runtimeAnimatorController))
                    throw new InvalidDataException("Animator must be disabled without a controller: " + animator.name);
                if (component is SkinnedMeshRenderer skin)
                    ValidateSkin(root, skin, skinned);
            }
            // A sleeve end is a direction marker and need not deform the mesh.
            foreach (var pair in bindings.Sleeves)
                if (pair.Key.StartsWith("Sleeve.", StringComparison.Ordinal) && !skinned.Contains(pair.Value))
                    throw new InvalidDataException("Role absent from skin bones: " + pair.Key);
            // TieChest is a collision anchor, not a deforming bone.
            foreach (var pair in bindings.Bones.Concat(bindings.Fingers))
                if (pair.Key != "TieChest" && !skinned.Contains(pair.Value))
                    throw new InvalidDataException("Role absent from skin bones: " + pair.Key);
        }

        static void ValidateSkin(Transform root, SkinnedMeshRenderer skin, HashSet<Transform> skinned)
        {
            var mesh = skin.sharedMesh;
            if (!skin.enabled || !skin.updateWhenOffscreen || !mesh || mesh.vertexCount == 0 || mesh.subMeshCount == 0)
                throw new InvalidDataException("Missing mesh or invalid renderer: " + skin.name);
            for (var node = skin.transform; node; node = node.parent)
                if (!node.gameObject.activeSelf) throw new InvalidDataException("Inactive renderer: " + skin.name);
            var bones = skin.bones;
            if (!skin.rootBone || !skin.rootBone.IsChildOf(root) ||
                bones.Length == 0 || bones.Length != mesh.bindposeCount ||
                bones.Any(b => !b || !b.IsChildOf(root)) || bones.Distinct().Count() != bones.Length)
                throw new InvalidDataException("Invalid skin bone references: " + skin.name);
            skinned.UnionWith(bones);

            var materials = skin.sharedMaterials;
            if (materials.Length != mesh.subMeshCount)
                throw new InvalidDataException("Material count does not match submeshes: " + skin.name);
            foreach (var material in materials)
            {
                if (!material) throw new InvalidDataException("Missing or unsaved material: " + skin.name);
                var shader = material.shader;
                if (!shader || shader.name == "Hidden/InternalErrorShader" || !shader.isSupported)
                    throw new InvalidDataException("Unsupported shader: " + skin.name);
                if (!material.mainTexture) throw new InvalidDataException("Missing or unsaved main texture: " + skin.name);
            }
        }

        // Transform.Find silently selects the first of multiple identically named children.
        static Transform Resolve(Transform node, RolePath entry)
        {
            foreach (string segment in entry.path.Split('/'))
            {
                Transform match = null;
                for (int i = 0; i < node.childCount; i++)
                {
                    var child = node.GetChild(i);
                    if (child.name != segment) continue;
                    if (match) throw new InvalidDataException($"Ambiguous path for {entry.role}: {entry.path} at {segment}");
                    match = child;
                }
                if (!match) throw new InvalidDataException($"Missing path for {entry.role}: {entry.path} at {segment}");
                node = match;
            }
            return node;
        }
    }
}
