param(
    [string]$EditorData = 'C:/Program Files/Unity/Hub/Editor/2022.3.22f1/Editor/Data',
    [string]$OutputDirectory = "$PSScriptRoot/../../local/host",
    [switch]$Catalog
)
$ErrorActionPreference = "Stop"
$lib = "$EditorData/MonoBleedingEdge/lib/mono/4.5"
$mono = "$EditorData/MonoBleedingEdge/bin/mono.exe"
$project = "$PSScriptRoot/../../Unity/Assets/Stage"
$out = New-Item -ItemType Directory -Path $OutputDirectory -Force
$engine = "$EditorData/Managed/UnityEngine"
& $mono "$lib/csc.exe" -nologo -langversion:latest -warnaserror "-define:STAGE_HOST,STAGE_ISOLATED" "-out:$out/HostTests.exe" `
    "-r:$lib/Facades/netstandard.dll" "-r:$engine/UnityEngine.CoreModule.dll" "-r:$EditorData/Managed/Newtonsoft.Json.dll" `
    "$project/Runtime/StageHost.cs" "$project/Runtime/StageControls.cs" "$project/Contract/StageFrame.cs" `
    "$project/Runtime/StageEvidence.cs" "$project/Input/StageInputFrame.cs" "$project/Motion/Face/ExpressionResponse.cs" `
    "$project/Runtime/StageAutonomous.cs" "$project/Input/StageAutonomousInbox.cs" "$project/Motion/Face/AutonomousIdle.cs" `
    "$project/Runtime/AutonomousLogBuffer.cs" "$project/Motion/Face/AutonomousGaze.cs" "$PSScriptRoot/Doubles.cs" `
    "$PSScriptRoot/HostTests.cs" "$PSScriptRoot/AutonomousLifecycleTests.cs"
if ($LASTEXITCODE) { throw "Host tests did not compile" }
$root = (Resolve-Path "$PSScriptRoot/../../../..").Path
$format = "$root/packages/stage3d-format/Runtime"
$faces = (Get-ChildItem -LiteralPath "$project/Motion/Face" -Filter '*.cs').FullName
& $mono "$lib/csc.exe" -nologo -langversion:latest -warnaserror "-define:STAGE_HOST,STAGE_MOTION_REPLAY" "-out:$out/AutonomousFaceTests.exe" `
    "-r:$lib/Facades/netstandard.dll" "-r:$lib/System.Numerics.dll" "-r:$EditorData/Managed/Newtonsoft.Json.dll" `
    "$format/StageModel.cs" "$format/Motion/StageMotionProfile.cs" "$format/Motion/StageClip.cs" "$format/Motion/StageClip.Body.cs" `
    "$project/Input/StageInputFrame.cs" "$project/Input/StageAutonomousInbox.cs" "$project/Motion/StageMotion.cs" `
    "$project/Motion/Body/BodyDriver.cs" "$project/Motion/Body/BodyMotion.cs" @faces `
    "$project/Motion/Body/TrackedStance.cs" "$project/Motion/Autonomous/TwoBoneChain.cs" "$PSScriptRoot/../body/Rig.cs" `
    "$project/Motion/Body/StanceSupport.cs" `
    "$project/Runtime/StageAutonomous.cs" "$root/experiments/player-stage-phase3/motion/integration/StandIns.cs" `
    "$PSScriptRoot/AutonomousFaceTests.cs" "$PSScriptRoot/AutonomousCatalogTests.cs"
if ($LASTEXITCODE) { throw "Autonomous face tests did not compile" }
$old = $env:MONO_PATH
try {
    $env:MONO_PATH = "$engine;$EditorData/Managed"
    & $mono "$out/HostTests.exe"
    if ($LASTEXITCODE) { throw "Host tests failed" }
    & $mono "$out/AutonomousFaceTests.exe"
    if ($LASTEXITCODE) { throw "Autonomous face tests failed" }
    if ($Catalog) {
        $takes = "$root/experiments/chappy-stage3d-motion/catalog/takes.json"
        $rows = Get-Content -LiteralPath $takes -Raw -Encoding utf8 | ConvertFrom-Json
        if ($rows.Count -ne 52 -or ($rows.performanceId | Sort-Object -Unique).Count -ne 44 -or
            $rows.targets.Count -ne 63) { throw "Expected 44 performances, 52 clips, 63 attention pairs" }
        & $mono "$out/AutonomousFaceTests.exe" "$root/apps/runtime-player/assets/stage3d-motions/speech" $takes
        if ($LASTEXITCODE) { throw "Catalog playback failed" }
    }
} finally { $env:MONO_PATH = $old }
