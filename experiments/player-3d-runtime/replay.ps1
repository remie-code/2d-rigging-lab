param([switch]$Dynamics, [switch]$StillsOnly, [switch]$Hair, [switch]$Pendulum, [switch]$Hold)
$ErrorActionPreference = 'Stop'
if ($StillsOnly -and !$Dynamics) { throw 'Use -StillsOnly with -Dynamics.' }
if ($Hair -and !$Dynamics) { throw 'Use -Hair with -Dynamics.' }
if ($Pendulum -and (!$Dynamics -or $Hair)) { throw 'Use -Pendulum with -Dynamics.' }
if ($Hold -and (!$Pendulum -or $StillsOnly)) { throw 'Use -Hold with -Pendulum, without -StillsOnly.' }
$local = Join-Path $PSScriptRoot 'local'
$mode = if ($Hair) { 'dynamics-hair' } elseif ($Dynamics) { 'dynamics' } else { 'motion' }
if ($Pendulum) { $mode = if ($Hold) { 'pendulum-hold' } else { 'dynamics-pendulum' } }
if ($StillsOnly) { $mode += '-preview' }
python "$PSScriptRoot\motion.py" $mode
if ($LASTEXITCODE -ne 0) { throw "Recording preparation failed" }
$log = "$local\$mode\player.log"
$exe = if ($Hair) { "$local\build-dynamics-hair\RemieDynamics.exe" } elseif ($Dynamics) { "$local\build-dynamics\RemieDynamics.exe" } else { "$local\build-motion\RemieMotion.exe" }
if ($Pendulum) { $exe = "$local\build-dynamics-pendulum\RemieDynamics.exe" }
$player = Start-Process -WindowStyle Hidden -FilePath $exe -PassThru -ArgumentList @(
    '-batchmode', '-force-d3d11', '-screen-width', '320', '-screen-height', '240',
    '-logFile', ('"{0}"' -f $log), "-$mode"
)
$null = $player.Handle
$player.PriorityClass = 'BelowNormal'
if (!$player.WaitForExit(120000)) {
    $player.Kill()
    throw "Offline replay timed out. See $log"
}
$completion = if ($Dynamics) { '[Wave3] completed' } else { '[Wave2] completed' }
if ($player.ExitCode -ne 0 -or !(Select-String -Path $log -SimpleMatch $completion -Quiet) -or
    (Select-String -Path $log -Pattern 'Exception|Shader error|Releasing render texture' -Quiet)) {
    throw "Replay failed. See $log"
}
if ($Pendulum) { python "$PSScriptRoot\review_pendulum.py" $mode }
elseif ($Hair) { python "$PSScriptRoot\review_hair.py" $mode }
elseif ($Dynamics) { python "$PSScriptRoot\review_dynamics.py" $mode }
else { python "$PSScriptRoot\review_motion.py" }
if ($LASTEXITCODE -ne 0) { throw "Motion checks failed" }
