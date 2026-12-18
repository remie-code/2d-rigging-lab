param([switch]$Motion, [switch]$Dynamics, [switch]$Live, [switch]$Hair, [switch]$Pendulum)
$ErrorActionPreference = 'Stop'
if (($Motion -and $Dynamics) -or ($Live -and ($Motion -or $Dynamics))) { throw 'Choose a single build target.' }
if ($Hair -and !($Live -or $Dynamics)) { throw 'Use -Hair with -Dynamics or -Live.' }
if ($Pendulum -and ($Hair -or !($Live -or $Dynamics))) { throw 'Use -Pendulum with -Dynamics or -Live.' }
$unity = 'C:\Program Files\Unity\Hub\Editor\2022.3.22f1\Editor\Unity.exe'
$local = Join-Path $PSScriptRoot 'local'
if ($Pendulum) { python "$PSScriptRoot\prepare.py" --skip-reference }
else { python "$PSScriptRoot\prepare.py" }
if ($LASTEXITCODE -ne 0) { throw "Could not stage Wave 1 assets." }
$method = if ($Dynamics) { 'BuildWave1.Dynamics' } elseif ($Motion) { 'BuildWave1.Motion' } else { 'BuildWave1.Run' }
$log = if ($Dynamics) { "$local\build-dynamics.log" } elseif ($Motion) { "$local\build-motion.log" } else { "$local\build.log" }
if ($Live -and !$Hair -and !$Pendulum) {
    python "$PSScriptRoot\motion.py" live-input
    if ($LASTEXITCODE -ne 0) { throw "Could not stage recorded samples." }
    $method = 'BuildWave1.Live'
    $log = "$local\build-live.log"
}
if (($Hair -or $Pendulum) -and $Live) {
    if (!(Test-Path "$local\live-input\input.csv") -or !(Test-Path "$local\live-input\neutral.csv")) {
        throw 'Missing recorded data. Prepare it once with python motion.py live-input.'
    }
    $method = if ($Pendulum) { 'BuildWave1.LivePendulum' } else { 'BuildWave1.LiveHair' }
    $log = if ($Pendulum) { "$local\build-live-pendulum.log" } else { "$local\build-live-hair.log" }
} elseif ($Pendulum) {
    $method = 'BuildWave1.DynamicsPendulum'
    $log = "$local\build-dynamics-pendulum.log"
} elseif ($Hair) {
    $method = 'BuildWave1.DynamicsHair'
    $log = "$local\build-dynamics-hair.log"
}
$process = Start-Process -FilePath $unity -WindowStyle Hidden -PassThru -Wait -ArgumentList @(
    '-batchmode', '-quit', '-force-d3d11', '-projectPath', ('"{0}\Unity"' -f $local),
    '-logFile', ('"{0}"' -f $log), '-executeMethod', $method
)
if ($process.ExitCode -ne 0 -or (Select-String -Path $log -Pattern 'Shader error in ' -Quiet)) {
    throw "Build or shader compilation failed. See $log"
}
if ($Live -and $Pendulum) { Get-Item "$local\build-live-pendulum\RemieLive.exe" }
elseif ($Pendulum) { Get-Item "$local\build-dynamics-pendulum\RemieDynamics.exe" }
elseif ($Live -and $Hair) { Get-Item "$local\build-live-hair\RemieLive.exe" }
elseif ($Hair) { Get-Item "$local\build-dynamics-hair\RemieDynamics.exe" }
elseif ($Live) { Get-Item "$local\build-live\RemieLive.exe" }
elseif ($Dynamics) { Get-Item "$local\build-dynamics\RemieDynamics.exe" }
elseif ($Motion) { Get-Item "$local\build-motion\RemieMotion.exe" }
else { Get-Item "$local\build\Remie3D.exe" }
