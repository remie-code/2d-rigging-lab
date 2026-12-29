param(
    [string]$EditorData = 'C:\Program Files\Unity\Hub\Editor\2022.3.22f1\Editor\Data',
    [string]$JsonDll = "$EditorData/Managed/Newtonsoft.Json.dll",
    [string]$OutputDirectory = "$PSScriptRoot/../../local/transport"
)
$ErrorActionPreference = 'Stop'
$mono = Join-Path $EditorData 'MonoBleedingEdge/bin/mono.exe'
$lib = Join-Path $EditorData 'MonoBleedingEdge/lib/mono/4.5'
$engine = Join-Path $EditorData 'Managed/UnityEngine'
$json = (Resolve-Path -LiteralPath $JsonDll).Path
$stage = "$PSScriptRoot/../../Unity/Assets/Stage"
$format = "$PSScriptRoot/../../../../packages/stage3d-format/Runtime"
$out = (New-Item -ItemType Directory -Force -Path $OutputDirectory).FullName
# Independent reviews may compile and run another variant in this same workspace.
$testExe = Join-Path $out ("TransportTests-" + [Guid]::NewGuid().ToString("N") + ".exe")
$source = (Get-ChildItem -LiteralPath "$stage/Input", "$stage/Transport" -Filter '*.cs').FullName
& $mono "$lib/csc.exe" -nologo -warnaserror -define:STAGE_ISOLATED "-out:$testExe" `
    "-r:$lib/Facades/netstandard.dll" "-r:$engine/UnityEngine.CoreModule.dll" "-r:$json" `
    "$format/StageJson.cs" @source "$PSScriptRoot/TransportTests.cs"
if ($LASTEXITCODE) { throw 'Transport compilation failed' }
$previous = $env:MONO_PATH
try {
    $env:MONO_PATH = "$engine;$(Split-Path -Parent $json)"
    & $mono $testExe
    if ($LASTEXITCODE) { throw 'Transport tests failed' }
} finally {
    $env:MONO_PATH = $previous
}
