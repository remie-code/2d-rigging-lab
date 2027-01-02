param(
    [string]$EditorData = 'C:/Program Files/Unity/Hub/Editor/2022.3.22f1/Editor/Data',
    [string]$OutputDirectory = "$PSScriptRoot/../../local/body",
    [int]$ExpectedSpeechCount = 0
)
$ErrorActionPreference = 'Stop'
$mono = "$EditorData/MonoBleedingEdge/bin/mono.exe"
$lib = "$EditorData/MonoBleedingEdge/lib/mono/4.5"
$engine = "$EditorData/Managed/UnityEngine"
$format = "$PSScriptRoot/../../../../packages/stage3d-format/Runtime"
$out = New-Item -ItemType Directory -Force -Path $OutputDirectory
$runtime = (Get-ChildItem -LiteralPath $format -Recurse -Filter '*.cs').FullName
$body = (Get-ChildItem -LiteralPath "$PSScriptRoot/../../Unity/Assets/Stage/Motion/Autonomous" -Filter '*.cs').FullName
$argsCommon = @('-nologo', '-warnaserror', '-define:STAGE_HOST', "-r:$lib/Facades/netstandard.dll", "-r:$EditorData/Managed/Newtonsoft.Json.dll")
& $mono "$lib/csc.exe" @argsCommon -target:library "-out:$out/Body.dll" @body @runtime `
    "-r:$engine/UnityEngine.CoreModule.dll" "-r:$engine/UnityEngine.AnimationModule.dll"
if ($LASTEXITCODE) { throw 'Unity API compilation failed' }

$clips = (Get-ChildItem -LiteralPath "$format/Motion" -Filter 'StageClip*.cs').FullName
& $mono "$lib/csc.exe" @argsCommon "-out:$out/BodyTests.exe" "-r:$lib/System.Numerics.dll" @body @clips `
    "$format/StageModel.cs" "$format/Motion/StageMotionProfile.cs" "$PSScriptRoot/Rig.cs" `
    "$PSScriptRoot/Calibration.cs" "$PSScriptRoot/BodyTests.cs"
if ($LASTEXITCODE) { throw 'Body tests did not compile' }
$old = $env:MONO_PATH
try {
    $env:MONO_PATH = "$EditorData/Managed"
    & $mono "$out/BodyTests.exe" "$PSScriptRoot/../../../runtime-player/assets/stage3d-motions/speech" $ExpectedSpeechCount
    if ($LASTEXITCODE) { throw 'Body tests failed' }
} finally { $env:MONO_PATH = $old }
