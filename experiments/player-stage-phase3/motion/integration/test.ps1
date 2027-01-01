# In-memory CPU exercise of the real StageMotion, input DTOs and body/face drivers.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot/../../../..").Path
$stage = "$root/apps/player-3d/Unity/Assets/Stage"
$format = "$root/packages/stage3d-format/Runtime"
Add-Type -CompilerOptions '/define:STAGE_MOTION_REPLAY' -Path @(
    "$format/StageModel.cs"
    "$format/Motion/StageMotionProfile.cs"
    "$stage/Input/StageInputFrame.cs"
    "$stage/Motion/StageMotion.cs"
    "$stage/Motion/Body/BodyDriver.cs"
    "$stage/Motion/Body/BodyMotion.cs"
    "$stage/Motion/Face/FaceDriver.cs"
    "$stage/Motion/Face/FaceResponse.cs"
    "$stage/Motion/Face/ExpressionDriver.cs"
    "$stage/Motion/Face/ExpressionResponse.cs"
    "$PSScriptRoot/StandIns.cs"
    "$PSScriptRoot/StageMotionTests.cs"
)
$profile = Get-Content "$PSScriptRoot/../profile/motion.json" -Raw -Encoding UTF8 | ConvertFrom-Json
[StageMotionTests]::Run([RiggingLab.Stage3D.Format.StageMotionProfile]$profile)
