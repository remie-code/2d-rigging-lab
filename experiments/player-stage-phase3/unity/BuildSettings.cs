using System;
using UnityEditor;
using UnityEngine;
using UnityEngine.Rendering;

public static class ProbeSettings
{
    public const BuildTarget Target = BuildTarget.StandaloneWindows64;

    public static void Apply(string role)
    {
        if (Application.unityVersion != StageModel.Version || EditorUserBuildSettings.activeBuildTarget != Target)
            throw new InvalidOperationException("Unexpected Unity version or build target");
        PlayerSettings.companyName = "RiggingLabStage3Proof";
        PlayerSettings.productName = "Stage3Bundle" + role;
        PlayerSettings.SetApplicationIdentifier(BuildTargetGroup.Standalone, "lab.stage3proof.bundle" + role);
        PlayerSettings.colorSpace = ColorSpace.Linear;
        PlayerSettings.SetUseDefaultGraphicsAPIs(Target, false);
        PlayerSettings.SetGraphicsAPIs(Target, new[] { GraphicsDeviceType.Direct3D11 });
    }
}
