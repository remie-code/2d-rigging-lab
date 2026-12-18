# Point-in-time interlock. During a round, accept only the Player roots whose
# lock files have been checked, their children and this Node process's receiver.
param(
    [string]$AppDir,
    [int]$RunnerId = 0,
    [int]$Tracking = 0,
    [int]$Autonomous = 0
)
$ErrorActionPreference = 'Stop'
try {
    $counts = & (Join-Path $PSScriptRoot '../processes.ps1') | ConvertFrom-Json
    foreach ($key in 'obs', 'cockpitScript', 'unreadableNode') {
        if ($counts.$key -ne 0) { throw 'Occupied' }
    }
    $expected = @($Tracking, $Autonomous | Where-Object { $_ -gt 0 })
    if (-not $expected.Count -and $counts.player -ne 0) { throw 'Occupied' }
    $filter = "Name='Runtime Player.exe' OR Name='Stage3D.exe' OR Name='spout2-sender.exe' OR Name='spout2-sender-isolated.exe' OR Name='monitor-isolated.exe'"
    $active = @(Get-CimInstance -ClassName Win32_Process -Filter $filter -Property Name,ProcessId,ParentProcessId,ExecutablePath,CommandLine)
    foreach ($owner in $expected) {
        if ($owner -notin $active.ProcessId) { throw 'Missing Player' }
    }
    foreach ($item in $active) {
        if (-not $AppDir -or -not $RunnerId) { throw 'Occupied' }
        switch ($item.Name) {
            'Runtime Player.exe' {
                if ($item.ExecutablePath -ne (Join-Path $AppDir 'Runtime Player.exe') -or
                    ($item.ProcessId -notin $expected -and $item.CommandLine -notmatch '\s--type=')) { throw 'Foreign Player' }
            }
            'monitor-isolated.exe' {
                if ($item.ParentProcessId -ne $RunnerId) { throw 'Foreign monitor' }
            }
            default {
                if (-not $Tracking -or $item.ParentProcessId -ne $Tracking) { throw 'Foreign sender' }
            }
        }
    }
    'true'
} catch {
    [Console]::Error.WriteLine('Unable to establish idle state.')
    exit 1
}
