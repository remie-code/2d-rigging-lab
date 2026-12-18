param([string]$EditorData = 'C:/Program Files/Unity/Hub/Editor/2022.3.22f1/Editor/Data')
$ErrorActionPreference = "Stop"
$lib = "$EditorData/MonoBleedingEdge/lib/mono/4.5"
$mono = "$EditorData/MonoBleedingEdge/bin/mono.exe"
$project = "$PSScriptRoot/../../Unity/Assets/Stage"
$out = New-Item -ItemType Directory -Path "$PSScriptRoot/../../local/host" -Force
$engine = "$EditorData/Managed/UnityEngine"
& $mono "$lib/csc.exe" -nologo -langversion:preview -warnaserror -define:STAGE_HOST "-out:$out/WheelTests.exe" `
    "-r:$lib/Facades/netstandard.dll" "-r:$engine/UnityEngine.CoreModule.dll" `
    "$project/Runtime/StageWheel.cs" "$project/Contract/StageFrame.cs" "$PSScriptRoot/WheelTests.cs"
if ($LASTEXITCODE) { throw "Wheel tests did not compile" }
$old = $env:MONO_PATH
try {
    $env:MONO_PATH = "$engine"
    & $mono "$out/WheelTests.exe"
    if ($LASTEXITCODE) { throw "Wheel tests failed" }
} finally { $env:MONO_PATH = $old }
