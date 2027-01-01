using System;
using System.Collections.Generic;
using UnityEngine;

namespace RiggingLab.Stage3D.Format
{
    [Serializable]
    public sealed class StageModel
    {
        public int schemaVersion;
        public string modelId, displayName, unityVersion, target, bundle, asset, sha256;
        public StageCamera camera;
        public RolePath[] bones, renderers, fingers, sleeves;
        public ShapeBinding[] shapes;
        public StageMotionProfile motion;
    }

    [Serializable]
    public sealed class StageCamera
    {
        public float heightM, distanceM, verticalFovDeg;
    }

    [Serializable]
    public sealed class RolePath
    {
        public string role, path;
    }

    [Serializable]
    public sealed class ShapeBinding
    {
        public string role, renderer, name;
    }

    // Instance references are rebuilt for every load and never stored in the manifest.
    [Serializable]
    public sealed class StageBindings
    {
        internal Transform Root { get; set; }
        internal string ModelId { get; set; }
        internal string BundleSha256 { get; set; }
        public readonly Dictionary<string, Transform> Bones = new Dictionary<string, Transform>();
        public readonly Dictionary<string, Transform> Fingers = new Dictionary<string, Transform>();
        public readonly Dictionary<string, Transform> Sleeves = new Dictionary<string, Transform>();
        public readonly Dictionary<string, SkinnedMeshRenderer> Renderers = new Dictionary<string, SkinnedMeshRenderer>();
        public readonly Dictionary<string, int> Shapes = new Dictionary<string, int>();
        public readonly Dictionary<string, SkinnedMeshRenderer> ShapeRenderers = new Dictionary<string, SkinnedMeshRenderer>();
    }
}
