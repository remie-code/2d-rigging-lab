# Use only the managed reference assemblies and Mono compiler, without starting Unity.
param(
    [string]$EditorData = 'C:\Program Files\Unity\Hub\Editor\2022.3.22f1\Editor\Data',
    [string]$OutputDirectory = "$PSScriptRoot/local"
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot/../../../..").Path
$stage = "$root/apps/player-3d/Unity/Assets/Stage"
$format = "$root/packages/stage3d-format/Runtime"
$mono = "$EditorData/MonoBleedingEdge/bin/mono.exe"
$lib = "$EditorData/MonoBleedingEdge/lib/mono/4.5"
$engine = "$EditorData/Managed/UnityEngine"
$files = (Get-ChildItem "$stage/Motion" -Recurse -File -Filter '*.cs' |
    Where-Object { $_.Directory.Name -ne 'Replay' }).FullName
$out = $OutputDirectory
$null = New-Item -ItemType Directory -Force -Path $out
foreach ($config in 'STAGE_PLAYER', 'STAGE_MOTION_REPLAY') {
    & $mono "$lib/csc.exe" -nologo -warnaserror -target:library "-define:$config" "-out:$out/$config.dll" `
        "-r:$lib/System.Numerics.dll" "-r:$lib/Facades/netstandard.dll" `
        "-r:$engine/UnityEngine.CoreModule.dll" "-r:$engine/UnityEngine.AnimationModule.dll" `
        "-r:$EditorData/Managed/Newtonsoft.Json.dll" "$format/StageJson.cs" "$stage/Input/StageHandInbox.cs" `
        "$format/StageModel.cs" "$format/Motion/StageMotionProfile.cs" "$stage/Input/StageInputFrame.cs" @files
    if ($LASTEXITCODE) { throw "$config motion compilation failed" }
    Write-Output "PASS motion drivers + input and format DTOs ($config)"
}
