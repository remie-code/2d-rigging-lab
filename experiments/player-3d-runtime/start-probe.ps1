# Hidden unmarked replay for an external receiver. No OBS automation.
param([Parameter(Mandatory=$true)][ValidateRange(1,1800)][int]$Seconds)
$ErrorActionPreference = 'Stop'
$local = Join-Path $PSScriptRoot 'local'
$id = 'plain-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff')
$folder = New-Item -Path "$local\bench\$id" -ItemType Directory
$process = Start-Process -FilePath "$local\build-bench\RemieBench.exe" -WindowStyle Hidden -PassThru -ArgumentList @(
    '-batchmode', '-force-d3d11', '-screen-width', '320', '-screen-height', '240',
    '-logFile', ('"{0}\player.log"' -f $folder.FullName), '-bench-id', $id,
    '-bench-seconds', $Seconds, '-bench-mode', 'plain'
)
Write-Output ("RiggingLab-Pendulum-Probe {0} s PID {1} output {2}" -f $Seconds, $process.Id, $folder.FullName)
$process.WaitForExit()
if ($process.ExitCode -ne 0 -or !(Select-String "$folder\sender.csv" -Pattern '^closed,' -Quiet)) {
    throw "Sender did not close cleanly. See $folder"
}
