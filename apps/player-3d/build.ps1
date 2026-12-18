param(
    [string]$Editor = "C:\Program Files\Unity\Hub\Editor\2022.3.22f1\Editor\Unity.exe",
    [string]$SpoutRoot = $env:SPOUT2_ROOT,
    [switch]$Isolated,
    [switch]$Replay
)
$ErrorActionPreference = "Stop"
if ($Isolated -and $Replay) { throw "Select only one build variant." }
$variant = if ($Replay) { "replay" } elseif ($Isolated) { "isolated" } else { "production" }
$suffix = if ($variant -eq "production") { "" } else { "-$variant" }
$local = Join-Path $PSScriptRoot "local"
$null = New-Item -ItemType Directory -Force -Path $local
$log = Join-Path $local "build$suffix.log"
$target = Join-Path $local "build$suffix"
if (!$Replay) {
    & "$PSScriptRoot/native/build.ps1" -Isolated:$Isolated -SpoutRoot $SpoutRoot
}
$started = [DateTime]::UtcNow
$build = Start-Process -FilePath $Editor -PassThru -WindowStyle Hidden -Wait -ArgumentList @(
    "-batchmode", "-quit", "-force-d3d11", "-buildTarget", "Win64",
    "-projectPath", ('"{0}\Unity"' -f $PSScriptRoot), "-logFile", ('"{0}"' -f $log),
    "-executeMethod", "StageBuild.Run", "-stageBuild", $variant
)
if ($build.ExitCode -ne 0 -or (Get-Item -LiteralPath $log).LastWriteTimeUtc -lt $started -or
    !(Select-String -LiteralPath $log -SimpleMatch "[Stage3D] BUILT" -Quiet) -or
    (Select-String -LiteralPath $log -Pattern "Shader error in " -Quiet) -or
    !(Test-Path -LiteralPath "$target\Stage3D.exe")) {
    throw "Stage3D build failed. See $log"
}
Select-String -LiteralPath $log -SimpleMatch "[Stage3D]"
$data = Join-Path $target "Stage3D_Data"
$assemblies = Get-Content -LiteralPath "$data/ScriptingAssemblies.json" -Raw | ConvertFrom-Json
if ("Assembly-CSharp.dll" -notin $assemblies.names -or
    !(Select-String -LiteralPath "$data/RuntimeInitializeOnLoads.json" -SimpleMatch '"StagePlayer"' -Quiet)) {
    throw "Stage3D entry point missing from build"
}
if (!$Replay) {
    $plugins = Join-Path $data "Plugins/x86_64"
    $null = New-Item -ItemType Directory -Force -Path $plugins
    Copy-Item -LiteralPath "$local/native$suffix/StageSpout.dll" -Destination $plugins
    Copy-Item -LiteralPath "$local/native$suffix/Spout2-LICENSE.txt" -Destination $target
}
