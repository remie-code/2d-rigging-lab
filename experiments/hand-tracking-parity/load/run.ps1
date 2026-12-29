param([Parameter(Mandatory)][string]$Run,
      [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{32}$')][string]$Stage,
      [switch]$Smoke,
      [ValidatePattern('^[a-f0-9]{32}$')][string]$Companion)
. "$PSScriptRoot\..\player\gate.ps1"
Assert-GateAccess $job -Protected
foreach ($file in 'wave.rgb','face.json') { Assert-GateAccess "$job\$file" }
if (!(Get-Process -Name obs64 -ErrorAction SilentlyContinue)) { throw 'Expected OBS' }
$trial = Join-Path $job ([guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $trial,"$trial\native" | Out-Null
Assert-GateAccess $trial
$env:TEMP = $env:TMP = $trial
$replay = "$base\A\w4\rtmw-replay.exe"
foreach ($file in 'DirectML.dll','onnxruntime.dll','onnxruntime_providers_shared.dll') {
    Copy-Item -LiteralPath "$base\A\w4\$file" -Destination "$trial\native"
}
Copy-Item -LiteralPath $replay -Destination "$trial\native\rtmw-camera.exe"
if ((Get-FileHash "$trial\native\rtmw-camera.exe").Hash -ne (Get-FileHash $replay).Hash) { throw 'Unexpected replay child' }
$env:RUNTIME_PLAYER_HAND_DIR = "$trial\native"
$env:RUNTIME_PLAYER_HAND_MODEL = $model
$env:HAND_REPLAY_RGB = "$job\wave.rgb"
$env:HAND_REPLAY_STATS = "$trial\estimate.json"
$env:HAND_REPLAY_ORIGIN = "$trial\origin.txt"
$env:STAGE_TEST_FRAME_TIMES = "$trial\timings"
if ($env:STAGE_TEST_CAPTURE_DIR) { throw 'Unexpected capture' }
Write-Output $trial
if ($Companion) {
    if ($Smoke) { throw 'Choose one trial mode' }
    Assert-GateAccess "$private\$Companion" -Protected
    node "$PSScriptRoot\paired.mjs" $trial $Stage $Companion
} else {
    node --experimental-transform-types "$PSScriptRoot\measure.mjs" $trial $Stage $(if ($Smoke) { 'smoke' } else { 'full' })
}
if ($LASTEXITCODE) { throw 'Measurement failed' }
& 'C:\workspace\remie\private\hand-tracking\B\gpu\venv\Scripts\python.exe' -B "$PSScriptRoot\report.py" $trial
if ($LASTEXITCODE) { throw 'Report failed' }
