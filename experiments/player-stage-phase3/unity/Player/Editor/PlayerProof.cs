using System;
using System.IO;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;

public static class PlayerProof
{
    public static void Run()
    {
        ProbeSettings.Apply("Player");
        PlayerSettings.fullScreenMode = FullScreenMode.Windowed;
        PlayerSettings.defaultScreenWidth = PlayerSettings.defaultScreenHeight = 256;
        PlayerSettings.runInBackground = true;
        var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
        const string path = "Assets/Empty.unity";
        if (scene.rootCount != 0 || !EditorSceneManager.SaveScene(scene, path))
            throw new IOException(path);
        if (AssetDatabase.FindAssets("t:Prefab", new[] { "Assets" }).Length != 0 ||
            Directory.Exists("Packages/jp.lilxyzw.liltoon"))
            throw new InvalidOperationException("Player project must be independent");
        var result = BuildPipeline.BuildPlayer(new[] { path }, "../build/BundleProof.exe",
            ProbeSettings.Target, BuildOptions.None);
        if (result.summary.result != BuildResult.Succeeded) throw new Exception("Player build failed");
        Debug.Log("[Proof] BUILT empty scene");
    }
}
