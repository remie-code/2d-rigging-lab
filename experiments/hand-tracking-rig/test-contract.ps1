param([switch]$Temporary)
$ErrorActionPreference = 'Stop'
if ($Temporary) { $private = [IO.Path]::GetTempPath() }
else { . "$PSScriptRoot/private-root.ps1" }
$out = (New-Item -ItemType Directory -Path (Join-Path $private ("contract-" + [guid]::NewGuid().ToString('N')))).FullName
Write-Output $out
$root = "$PSScriptRoot/../.."
& "$root/experiments/player-stage-phase3/motion/integration/compile.ps1" -OutputDirectory $out
& "$root/apps/player-3d/tests/transport/test.ps1" -OutputDirectory $out
& "$root/apps/player-3d/tests/host/test.ps1" -OutputDirectory $out
$format = "$root/packages/stage3d-format"
$tests = "$format/Tests~"
$editor = 'C:\Program Files\Unity\Hub\Editor\2022.3.22f1\Editor\Data'
$mono = "$editor/MonoBleedingEdge/bin/mono.exe"
$lib = "$editor/MonoBleedingEdge/lib/mono/4.5"
$engine = "$editor/Managed/UnityEngine"
$json = "$editor/Managed/Newtonsoft.Json.dll"
$source = (Get-ChildItem -LiteralPath "$format/Runtime" -Recurse -Filter '*.cs').FullName
$source += "$root/packages/stage3d-exporter/Editor/StageFingerPaths.cs"
$source += "$root/apps/player-3d/Unity/Assets/Stage/Input/StageHandInbox.cs"
$compiler = @("$lib/csc.exe", '-nologo', '-warnaserror', "-r:$lib/Facades/netstandard.dll", "-r:$json")
& $mono @compiler -target:library "-out:$out/Contract.dll" `
    "-r:$engine/UnityEngine.CoreModule.dll" "-r:$engine/UnityEngine.AnimationModule.dll" @source
if ($LASTEXITCODE) { throw 'Unity API compilation failed' }
& $mono @compiler "-out:$out/Tests.exe" -main:ContractTests @source "$tests/SceneDoubles.cs" `
    "$tests/FormatTests.cs" "$PSScriptRoot/ContractTests.cs"
if ($LASTEXITCODE) { throw 'Test compilation failed' }
$previous = $env:MONO_PATH
try {
    $env:MONO_PATH = Split-Path -Parent $json
    & $mono "$out/Tests.exe" "$tests/valid.stage3d.json" "$root/discussion/runtime-player/architecture/hand-observation-v1.json" |
        Tee-Object -FilePath "$out/result.txt"
    if ($LASTEXITCODE) { throw 'Contract tests failed' }
} finally {
    $env:MONO_PATH = $previous
}
