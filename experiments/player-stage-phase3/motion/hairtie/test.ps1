# Standalone Mono with Unity's managed API references. No Unity process or graphics device.
param([string]$EditorData = 'C:\Program Files\Unity\Hub\Editor\2022.3.22f1\Editor\Data')
$ErrorActionPreference = 'Stop'
$mono = "$EditorData/MonoBleedingEdge/bin/mono.exe"
$lib = "$EditorData/MonoBleedingEdge/lib/mono/4.5"
$csc = "$lib/csc.exe"
$engine = "$EditorData/Managed/UnityEngine"
$json = "$EditorData/Managed/Newtonsoft.Json.dll"
$repo = (Resolve-Path "$PSScriptRoot/../../../..").Path
$format = "$repo/packages/stage3d-format/Runtime"
$profile = "$format/Motion/StageMotionProfile.cs"
$motion = "$repo/apps/player-3d/Unity/Assets/Stage/Motion"
$legacy = "$repo/experiments/player-3d-runtime"
$out = "$PSScriptRoot/local"
$null = New-Item -ItemType Directory -Force -Path $out
$refs = @("-r:$lib/System.Numerics.dll", "-r:$lib/Facades/netstandard.dll")
$drivers = (Get-ChildItem -LiteralPath "$motion/Hair","$motion/Tie" -Filter '*.cs').FullName
foreach ($configuration in 'STAGE_PLAYER', 'STAGE_MOTION_REPLAY') {
    & $mono $csc -nologo -warnaserror -target:library "-define:$configuration" "-out:$out/$configuration.dll" `
        @refs "-r:$engine/UnityEngine.CoreModule.dll" "-r:$engine/UnityEngine.AnimationModule.dll" `
        "$format/StageModel.cs" $profile @drivers
    if ($LASTEXITCODE) { throw "$configuration compilation failed" }
}

& $mono $csc -nologo -warnaserror "-out:$out/HairTieTests.exe" @refs "-r:$json" $profile `
    "$legacy/Assets/Hair/HairMotion.cs" "$legacy/Assets/Tie/TieMotion.cs" `
    "$motion/Hair/HairMotion.cs" "$motion/Tie/TieMotion.cs" "$PSScriptRoot/HairTieTests.cs"
if ($LASTEXITCODE) { throw 'Test compilation failed' }
$previousPath = $env:MONO_PATH
try {
    $env:MONO_PATH = Split-Path -Parent $json
    & $mono "$out/HairTieTests.exe" "$PSScriptRoot/../profile/motion.json" "$legacy/local/dynamics-pendulum/samples.csv"
    if ($LASTEXITCODE) { throw 'Hair and tie comparison failed' }
} finally {
    $env:MONO_PATH = $previousPath
}
