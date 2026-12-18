using System;
using System.IO;
using System.Security.Cryptography;
using RiggingLab.Stage3D.Contract;
using RiggingLab.Stage3D.Format;
using UnityEngine;
using Object = UnityEngine.Object;

namespace RiggingLab.Stage3D.Runtime
{
    public sealed class StageAvatar : IDisposable
    {
        public StageModel Model { get; }
        public GameObject Actor { get; }
        public StageBindings Bindings { get; }

        readonly AssetBundle bundle;

        public StageAvatar(string path, string modelId, string sha256)
        {
            Model = StageManifest.Read(path, modelId, sha256);
            if (Model.unityVersion != Application.unityVersion)
                throw new InvalidDataException("Incompatible Unity version");
            try
            {
                // Load the verified bytes without holding a file lock during later re-exports.
                var bytes = File.ReadAllBytes(Path.Combine(Path.GetDirectoryName(path), Model.bundle));
                using var hash = SHA256.Create();
                string actual = BitConverter.ToString(hash.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant();
                if (actual != Model.sha256) throw new InvalidDataException("Bundle hash mismatch");
                bundle = AssetBundle.LoadFromMemory(bytes);
                if (!bundle) throw new InvalidDataException("Invalid or incompatible avatar.bundle");
                var assets = bundle.GetAllAssetNames();
                if (assets.Length != 1 || assets[0] != Model.asset)
                    throw new InvalidDataException("Expected single avatar asset");
                var prefab = bundle.LoadAsset<GameObject>(Model.asset);
                if (!prefab || !prefab.activeSelf) throw new InvalidDataException("Missing or inactive avatar prefab");
                foreach (var component in prefab.GetComponentsInChildren<Component>(true))
                {
                    if (!component || !(component is Transform || component is SkinnedMeshRenderer ||
                        component is Animator animator && !animator.enabled))
                        throw new InvalidDataException("Unexpected avatar component: " + component);
                }
                Actor = Object.Instantiate(prefab);
                Bindings = StageFormat.Bind(Model, Actor.transform);
                foreach (var skin in Actor.GetComponentsInChildren<SkinnedMeshRenderer>(true))
                    foreach (var mat in skin.sharedMaterials)
                        Debug.Log($"[Stage3D] SKIN {skin.name} shader={mat.shader.name} texture={mat.mainTexture.name} bones={skin.bones.Length}");
            }
            catch
            {
                Dispose();
                throw;
            }
        }

        public void Dispose()
        {
            if (Actor)
            {
                Actor.SetActive(false);
                Object.Destroy(Actor);
            }
            if (bundle) bundle.Unload(true);
        }
    }
}
