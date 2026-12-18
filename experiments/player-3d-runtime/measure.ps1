$ErrorActionPreference = 'Stop'
$local = Join-Path $PSScriptRoot 'local'
$log = "$local\player-$([DateTime]::Now.ToString('yyyyMMdd-HHmmss')).log"
$player = Start-Process -WindowStyle Hidden -FilePath "$local\build\Remie3D.exe" -PassThru -ArgumentList @(
    '-force-d3d11', '-wave1Seconds', '30', '-logFile', ('"{0}"' -f $log)
)
try {
    # Retain a process handle so ExitCode is still available after exit.
    $null = $player.Handle
    $deadline = [DateTime]::UtcNow.AddSeconds(45)
    while (!(Test-Path $log) -or !(Select-String -Path $log -SimpleMatch '[Wave1] captured' -Quiet)) {
        if ($player.HasExited -or [DateTime]::UtcNow -gt $deadline) { throw "No new capture. See $log" }
        Start-Sleep -Milliseconds 250
    }
    Start-Sleep -Milliseconds 500
    python "$PSScriptRoot\receiver\verify.py"
    if ($LASTEXITCODE -ne 0) { throw "Check receiver/out and $log" }
} finally {
    if (!$player.WaitForExit(45000)) { Write-Warning "Check Wave 1 process $($player.Id)" }
}
Write-Output "Remie3D exit code $($player.ExitCode)"
if ($player.ExitCode -ne 0 -or (Select-String -Path $log -Pattern 'Exception|Shader error|supported=False|Releasing render texture' -Quiet)) {
    throw "Unexpected player result. See $log"
}
Select-String -Path $log -SimpleMatch '[Wave1]'
