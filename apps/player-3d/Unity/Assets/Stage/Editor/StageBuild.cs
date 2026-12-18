using System;
using System.Linq;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;

public static class StageBuild
{
    public static void Run()
    {
        const BuildTarget target = BuildTarget.StandaloneWindows64;
        const string scene = "Assets/Stage/Empty.unity";
        if (Application.unityVersion != "2022.3.22f1" || EditorUserBuildSettings.activeBuildTarget != target)
            throw new InvalidOperationException("Expected Unity 2022.3.22f1 Win64");
        if (EditorSceneManager.OpenScene(scene).rootCount != 0 || GraphicsSettings.currentRenderPipeline ||
            AssetDatabase.FindAssets("t:Prefab", new[] { "Assets" }).Length != 0 ||
            UnityEditor.PackageManager.PackageInfo.GetAllRegisteredPackages().Any(p => p.name.Contains("liltoon")))
            throw new InvalidOperationException("Stage requires an empty Built-in project without avatars or lilToon");
        PlayerSettings.companyName = "RiggingLab";
        PlayerSettings.productName = "Stage3D";
        PlayerSettings.SetApplicationIdentifier(NamedBuildTarget.Standalone, "lab.rigging.stage3d");
        PlayerSettings.SetScriptingBackend(NamedBuildTarget.Standalone, ScriptingImplementation.Mono2x);
        PlayerSettings.colorSpace = ColorSpace.Linear;
        PlayerSettings.SetUseDefaultGraphicsAPIs(target, false);
        PlayerSettings.SetGraphicsAPIs(target, new[] { GraphicsDeviceType.Direct3D11 });
        PlayerSettings.fullScreenMode = FullScreenMode.Windowed;
        PlayerSettings.resizableWindow = true;
        PlayerSettings.runInBackground = true;
        PlayerSettings.defaultScreenWidth = 540;
        PlayerSettings.defaultScreenHeight = 800;
        StageFrameTests.Run();
        var args = Environment.GetCommandLineArgs();
        int flag = Array.IndexOf(args, "-stageBuild");
        string variant = flag >= 0 ? args[flag + 1] : "production";
        var defines = variant switch
        {
            "replay" => new[] { "STAGE_MOTION_REPLAY" },
            "production" => new[] { "STAGE_HOST" },
            "isolated" => new[] { "STAGE_HOST", "STAGE_ISOLATED" },
            _ => throw new ArgumentException("Unknown Stage build variant")
        };
        string suffix = variant == "production" ? "" : "-" + variant;
        // Regenerate ScriptingAssemblies.json even when a new assembly was added since the last build.
        BuildReport result;
        try
        {
            // Keep Unity's per-player window preferences and logs separate during tests.
            PlayerSettings.productName = "Stage3D" + suffix;
            result = BuildPipeline.BuildPlayer(new BuildPlayerOptions {
                scenes = new[] { scene }, target = target, extraScriptingDefines = defines,
                locationPathName = $"../local/build{suffix}/Stage3D.exe", options = BuildOptions.CleanBuildCache
            });
        }
        finally { PlayerSettings.productName = "Stage3D"; }
        if (result.summary.result != BuildResult.Succeeded) throw new Exception("Stage3D build failed");
        Debug.Log("[Stage3D] BUILT " + result.summary.outputPath);
    }
}
