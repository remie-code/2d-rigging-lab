param(
    [string]$EditorData = 'C:/Program Files/Unity/Hub/Editor/2022.3.22f1/Editor/Data',
    [string]$OutputDirectory = "$PSScriptRoot/../../local/host"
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
    "$project/Runtime/StageEvidence.cs" "$project/Input/StageInputFrame.cs" `
    "$PSScriptRoot/Doubles.cs" "$PSScriptRoot/HostTests.cs"
if ($LASTEXITCODE) { throw "Host tests did not compile" }
$old = $env:MONO_PATH
try {
    $env:MONO_PATH = "$engine;$EditorData/Managed"
    & $mono "$out/HostTests.exe"
    if ($LASTEXITCODE) { throw "Host tests failed" }
} finally { $env:MONO_PATH = $old }
