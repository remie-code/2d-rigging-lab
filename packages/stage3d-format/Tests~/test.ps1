param(
    [string]$EditorData = 'C:\Program Files\Unity\Hub\Editor\2022.3.22f1\Editor\Data',
    [string]$JsonDll = "$EditorData/Managed/Newtonsoft.Json.dll",
    [switch]$Distribution
)
$ErrorActionPreference = 'Stop'
$mono = Join-Path $EditorData 'MonoBleedingEdge/bin/mono.exe'
$lib = Join-Path $EditorData 'MonoBleedingEdge/lib/mono/4.5'
$csc = Join-Path $lib 'csc.exe'
$engine = Join-Path $EditorData 'Managed/UnityEngine'
$json = (Resolve-Path -LiteralPath $JsonDll).Path
$out = Join-Path $PSScriptRoot 'local'
$null = New-Item -ItemType Directory -Force -Path $out
$source = (Get-ChildItem -LiteralPath "$PSScriptRoot/../Runtime" -Filter '*.cs' -Recurse).FullName

# Compile against the actual engine API first, then run against CPU-only scene doubles.
& $mono $csc -nologo -warnaserror -target:library "-out:$out/RiggingLab.Stage3D.Format.dll" `
    "-r:$engine/UnityEngine.CoreModule.dll" "-r:$engine/UnityEngine.AnimationModule.dll" `
    "-r:$lib/Facades/netstandard.dll" "-r:$json" @source
if ($LASTEXITCODE) { throw 'Compilation against UnityEngine failed' }
& $mono $csc -nologo -warnaserror "-out:$out/FormatTests.exe" "-r:$lib/Facades/netstandard.dll" "-r:$json" @source `
    "$PSScriptRoot/SceneDoubles.cs" "$PSScriptRoot/FormatTests.cs" "$PSScriptRoot/CalibrationTests.cs" "$PSScriptRoot/MotionLibraryTests.cs" `
    "$PSScriptRoot/DistributionTests.cs"
if ($LASTEXITCODE) { throw 'Test compilation failed' }
$previousPath = $env:MONO_PATH
try {
    $env:MONO_PATH = Split-Path -Parent $json
    & $mono "$out/FormatTests.exe" "$PSScriptRoot/valid.stage3d.json"
    if ($LASTEXITCODE) { throw 'Format test failed' }
    if ($Distribution) {
        & node "$PSScriptRoot/distribution.mjs" $mono "$out/FormatTests.exe"
        if ($LASTEXITCODE) { throw 'Distributed Stage3D motion test failed' }
    }
} finally {
    $env:MONO_PATH = $previousPath
}
