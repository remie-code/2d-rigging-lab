param(
    [string]$EditorData = 'C:\Program Files\Unity\Hub\Editor\2022.3.22f1\Editor\Data',
    [string]$JsonDll = "$EditorData/Managed/Newtonsoft.Json.dll"
)
$ErrorActionPreference = 'Stop'
$mono = Join-Path $EditorData 'MonoBleedingEdge/bin/mono.exe'
$lib = Join-Path $EditorData 'MonoBleedingEdge/lib/mono/4.5'
$engine = Join-Path $EditorData 'Managed/UnityEngine'
$json = (Resolve-Path -LiteralPath $JsonDll).Path
$source = Join-Path $PSScriptRoot '../../../apps/player-3d/Unity/Assets/Stage/Input'
$exe = Join-Path ([IO.Path]::GetTempPath()) ("StageInputTests-" + [Guid]::NewGuid() + ".exe")
$previousPath = $env:MONO_PATH
try {
    & $mono "$lib/csc.exe" -nologo -warnaserror "-out:$exe" `
        "-r:$engine/UnityEngine.CoreModule.dll" "-r:$lib/Facades/netstandard.dll" "-r:$json" `
        "$source/StageInputFrame.cs" "$source/StageInputInbox.cs" "$PSScriptRoot/StageInputTests.cs"
    if ($LASTEXITCODE) { throw 'Input test compilation failed' }
    $env:MONO_PATH = "$engine;" + (Split-Path -Parent $json)
    & $mono $exe
    if ($LASTEXITCODE) { throw 'Input test failed' }
} finally {
    $env:MONO_PATH = $previousPath
    if (Test-Path -LiteralPath $exe) { Remove-Item -LiteralPath $exe }
}
