param([Parameter(Mandatory)][string]$Run, [switch]$Check)
. "$PSScriptRoot\gate.ps1"
Assert-GateAccess $job -Protected
foreach ($path in $data,"$data\slots",$slot,"$slot\input-preferences.json","$slot\hand-tracking.json",
        $electron,"$player\out\main\main.js","$build\Stage3D.exe","$camera\rtmw-camera.exe",$model) {
    Assert-GateAccess $path
}
if ((Get-FileHash -LiteralPath $model).Hash -ne '68db326c5c6f3273456f803eae0faf5440478369f2c3ee67258d2f36512e8d76') {
    throw 'Unexpected local model'
}
$face = Get-Content -Raw -LiteralPath "$slot\input-preferences.json" | ConvertFrom-Json
if ($face.version -ne 1 -or $face.autoReceive -isnot [bool]) { throw 'Unknown connection settings' }
if ($Check) {
    $hand = Get-Content -Raw -LiteralPath "$slot\hand-tracking.json" | ConvertFrom-Json
    if ($face.autoReceive -or $hand.enabled -ne $false -or $null -ne $hand.cameraId) { throw 'Use pristine settings for the check' }
    foreach ($name in 'browser','spout2') {
        $output = Get-Content -Raw -LiteralPath "$slot\outputs\$name.json" | ConvertFrom-Json
        if ($output.enabled -ne $false) { throw 'Check requires inactive outputs' }
    }
}
Set-GateEnvironment
if ($Check) {
    & node "$PSScriptRoot\smoke.mjs" $Run
    if ($LASTEXITCODE) { throw 'Player check failed' }
} else {
    # These are the two interactive windows for the gate, not a helper process.
    $process = Start-Process -PassThru -FilePath $electron -WorkingDirectory $job -ArgumentList @(
        $player, "--user-data-dir=$data", '--profile=hand-gate', '--role=trackingHost', '--disable-background-networking'
    )
    Write-Output "Player PID $($process.Id)"
}
