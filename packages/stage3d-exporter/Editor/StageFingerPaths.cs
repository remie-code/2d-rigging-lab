using System.Collections.Generic;
using System.IO;
using System.Linq;
using RiggingLab.Stage3D.Format;
using UnityEngine;

namespace RiggingLab.Stage3D.Exporter
{
    // Call from StageExporter.Export's configure callback with the clone's transforms.
    public static class StageFingerPaths
    {
        public static RolePath[] FromRig(Transform root, IReadOnlyDictionary<string, Transform> joints) =>
            FromRoles(root, joints, StageFormat.FingerRoles);

        public static RolePath[] SleevesFromRig(Transform root, IReadOnlyDictionary<string, Transform> joints) =>
            FromRoles(root, joints, StageFormat.SleeveRoles);

        public static RolePath[] LegsFromRig(Transform root, IReadOnlyDictionary<string, Transform> joints) =>
            FromRoles(root, joints, StageFormat.TrackingLegRoles);

        static RolePath[] FromRoles(Transform root, IReadOnlyDictionary<string, Transform> joints, IEnumerable<string> roles)
        {
            if (!root || joints == null || joints.Count != roles.Count())
                throw new InvalidDataException("Expected a complete optional rig");

            RolePath PathFor(string role)
            {
                if (!joints.TryGetValue(role, out var node) || !node || node == root || !node.IsChildOf(root))
                    throw new InvalidDataException("Missing or foreign joint: " + role);
                var path = new Stack<string>();
                for (; node != root; node = node.parent)
                {
                    if (string.IsNullOrWhiteSpace(node.name) || node.name.Contains("/"))
                        throw new InvalidDataException("Invalid joint path segment: " + role);
                    path.Push(node.name);
                }
                return new RolePath { role = role, path = string.Join("/", path) };
            }

            // Export validates uniqueness, topology and skin membership on the clone and saved prefab.
            return roles.Select(PathFor).ToArray();
        }
    }
}
