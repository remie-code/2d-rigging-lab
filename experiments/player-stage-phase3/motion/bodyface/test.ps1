# Run in a fresh pwsh process. Compile both pure solvers into one in-memory assembly.
param([string]$EyeReference)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot/../../../..").Path
$motion = "$root/apps/player-3d/Unity/Assets/Stage/Motion"
$original = "$root/experiments/player-3d-runtime"
Add-Type -Path @(
    "$root/packages/stage3d-format/Runtime/Motion/StageMotionProfile.cs"
    "$root/packages/stage3d-format/Tests~/SceneDoubles.cs"
    "$motion/../Input/StageInputFrame.cs"
    "$original/Assets/Body/BodyMotion.cs"
    "$original/Assets/Face/FaceResponse.cs"
    "$motion/Body/BodyMotion.cs"
    "$motion/Face/FaceResponse.cs"
    "$PSScriptRoot/Compare.cs"
)
$profile = Get-Content "$PSScriptRoot/../profile/motion.json" -Raw -Encoding UTF8 | ConvertFrom-Json
if ($EyeReference) {
    [Compare]::Eyes((Resolve-Path -LiteralPath $EyeReference).Path, [RiggingLab.Stage3D.Format.StageMotionProfile]$profile)
}
[Compare]::Run("$original/local/dynamics-pendulum", [RiggingLab.Stage3D.Format.StageMotionProfile]$profile)
