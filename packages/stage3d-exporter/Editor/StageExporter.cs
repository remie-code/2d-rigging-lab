using System;
using System.IO;
using System.Linq;
using RiggingLab.Stage3D.Format;
using UnityEditor;
using UnityEngine;
using UnityEngine.Rendering;
using Object = UnityEngine.Object;

namespace RiggingLab.Stage3D.Exporter
{
    public static class StageExporter
    {
        const BuildTarget Target = BuildTarget.StandaloneWindows64;

        static void CheckComponents(GameObject root)
        {
            if (!root || !root.activeSelf) throw new InvalidDataException("Missing or inactive avatar root");
            foreach (var component in root.GetComponentsInChildren<Component>(true))
                if (!component || !(component is Transform || component is Animator || component is SkinnedMeshRenderer))
                    throw new InvalidDataException("Missing or unsupported component: " + component);
        }

        public static void ValidateAvatar(GameObject root, StageModel model)
        {
            if (!root) throw new InvalidDataException("Missing avatar root");
            StageFormat.Bind(model, root.transform);
            foreach (var skin in root.GetComponentsInChildren<SkinnedMeshRenderer>(true))
            {
                if (!EditorUtility.IsPersistent(skin.sharedMesh))
                    throw new InvalidDataException("Unsaved mesh: " + skin.name);
                foreach (var material in skin.sharedMaterials)
                {
                    if (!EditorUtility.IsPersistent(material) || !EditorUtility.IsPersistent(material.mainTexture))
                        throw new InvalidDataException("Unsaved material or main texture: " + skin.name);
                    if (ShaderUtil.ShaderHasError(material.shader))
                        throw new InvalidDataException("Shader compile error: " + skin.name);
                }
            }
        }

        public static StageModel Export(GameObject prefab, Func<GameObject, StageModel> configure, string outputDirectory)
        {
            if (Application.unityVersion != "2022.3.22f1" || EditorUserBuildSettings.activeBuildTarget != Target ||
                PlayerSettings.colorSpace != ColorSpace.Linear || GraphicsSettings.currentRenderPipeline ||
                !PlayerSettings.GetGraphicsAPIs(Target).SequenceEqual(new[] { GraphicsDeviceType.Direct3D11 }))
                throw new InvalidOperationException("Expected Unity 2022.3.22f1, Win64, Linear, Built-in and D3D11");
            if (!prefab || !PrefabUtility.IsPartOfPrefabAsset(prefab) || prefab.transform.parent)
                throw new InvalidDataException("Expected a source prefab root");
            CheckComponents(prefab);
            var clone = Object.Instantiate(prefab);
            string path = AssetDatabase.GenerateUniqueAssetPath("Assets/Stage3DAvatar.prefab");
            try
            {
                foreach (var animator in clone.GetComponentsInChildren<Animator>(true))
                {
                    animator.enabled = false;
                    animator.runtimeAnimatorController = null;
                }
                foreach (var skin in clone.GetComponentsInChildren<SkinnedMeshRenderer>(true))
                    skin.updateWhenOffscreen = true;
                var model = configure(clone);
                ValidateAvatar(clone, model);

                var saved = PrefabUtility.SaveAsPrefabAsset(clone, path);
                if (!saved) throw new IOException("Could not save standalone prefab");
                ValidateAvatar(saved, model);
                foreach (string dependency in AssetDatabase.GetDependencies(path))
                    if (dependency.EndsWith(".cs", StringComparison.OrdinalIgnoreCase) ||
                        dependency.EndsWith(".dll", StringComparison.OrdinalIgnoreCase))
                        throw new InvalidDataException("Unexpected script dependency: " + dependency);

                const string work = "Library/Stage3DBundles";
                Directory.CreateDirectory(work);
                var build = new AssetBundleBuild {
                    assetBundleName = model.bundle, assetNames = new[] { path }, addressableNames = new[] { model.asset }
                };
                var result = BuildPipeline.BuildAssetBundles(work, new[] { build },
                    BuildAssetBundleOptions.ChunkBasedCompression | BuildAssetBundleOptions.StrictMode, Target);
                if (!result || !result.GetAllAssetBundles().SequenceEqual(new[] { model.bundle }) ||
                    result.GetAllDependencies(model.bundle).Length != 0)
                    throw new InvalidDataException("Expected one standalone bundle");

                StageOutput.Publish(outputDirectory, model, Path.Combine(work, model.bundle));
                return model;
            }
            finally
            {
                Object.DestroyImmediate(clone);
                AssetDatabase.DeleteAsset(path);
            }
        }
    }
}
