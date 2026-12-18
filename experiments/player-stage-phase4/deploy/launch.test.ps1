# Synthetic process snapshots only. No access to Windows processes, pins or slots.
. (Join-Path $PSScriptRoot 'launch.ps1')
function Assert-LaunchRejected([scriptblock]$Probe, $Guard) {
    try { $null = & $Probe }
    catch {
        if ($_.Exception.Message -ceq "guard:$Guard") { return }
        throw
    }
    throw "Accepted invalid snapshot ($Guard)"
}

$started = [datetime]::UtcNow
$pickerToken = "10@$($started.AddSeconds(-1).Ticks)"
$pair = @(
    @{ Name = 'Runtime Player.exe'; ProcessId = 11; ExecutablePath = $playerExe; CreationDate = $started
       CommandLine = '"' + $playerExe + '" --role=autonomousHost' },
    @{ Name = 'Runtime Player.exe'; ProcessId = 12; ExecutablePath = $playerExe; CreationDate = $started
       CommandLine = '"' + $playerExe + '" --role=trackingHost' },
    @{ Name = 'Runtime Player.exe'; ProcessId = 13; ExecutablePath = $playerExe; ParentProcessId = 11
       CommandLine = '"' + $playerExe + '" --type=renderer' }
)
$two = @{ Name = 'spout2-sender.exe'; ProcessId = 14; ParentProcessId = 12
          ExecutablePath = Join-Path $appDir 'resources/spout2/spout2-sender.exe' }
$two.CommandLine = '"' + $two.ExecutablePath + '" send RiggingLab-Stage-tracking-default 1080 1280'
$watch = $two.Clone()
$watch.ProcessId = 16
$watch.CommandLine = '"' + $watch.ExecutablePath + '" inspect-live RiggingLab-Stage-tracking-default'
$three = @{ Name = 'Stage3D.exe'; ProcessId = 15; ParentProcessId = 12
            ExecutablePath = Join-Path $appDir 'resources/stage3d/Stage3D.exe' }
$single = @{ autonomousHost = @{ pid = 11; role = 'autonomousHost' } }
$both = $single + @{ trackingHost = @{ pid = 12; role = 'trackingHost' } }
$first = @{ autonomousHost = "11@$($started.Ticks)" }
$ids = $first + @{ trackingHost = "12@$($started.Ticks)" }

$null = Confirm-LaunchState @() @{} OpenPartner @{} ''
$a = Confirm-LaunchState @($pair[0]) $single Partner @{} $pickerToken
Assert-LaunchCondition ($a.autonomousHost -ceq $first.autonomousHost) 'partner'
$null = Confirm-LaunchState @($pair[0]) $single OpenTracking $first ''
$b = Confirm-LaunchState ($pair + $two) $both Both2D $first $pickerToken
Assert-LaunchCondition ($b.trackingHost -ceq $ids.trackingHost -and $b.sender -eq 14) '2d'
$c = Confirm-LaunchState ($pair + $three + $watch) $both Both3D $ids ''
Assert-LaunchCondition ($c.sender -eq 15 -and $c.inspector -eq 16) '3d'
$null = Confirm-LaunchState ($pair + $two) $both Both2D $ids ''
Assert-LaunchRejected { Confirm-LaunchState $pair @{} OpenPartner @{} '' } 'count'
Assert-LaunchRejected { Confirm-LaunchState @() $single Idle @{} '' } 'count'
Assert-LaunchRejected { Confirm-LaunchState @($pair[0]) $single OpenTracking @{} '' } 'identity'
Assert-LaunchRejected { Confirm-LaunchState @($pair[0]) $single Partner @{} "10@$($started.Ticks)" } 'picker-handoff'
Assert-LaunchRejected { Confirm-LaunchState ($pair + $two + $three) $both Both3D $ids '' } 'sender'
Assert-LaunchRejected { Confirm-LaunchState ($pair + $two) $both Both3D $ids '' } 'sender-count'
Assert-LaunchRejected { Confirm-LaunchState ($pair + $watch) $both Both2D $ids '' } 'sender'
Assert-LaunchRejected { Confirm-LaunchState ($pair + $three) $both Both3D $ids '' } 'sender-count'
Assert-LaunchRejected { Confirm-LaunchState ($pair + $three + $watch + $two) $both Both3D $ids '' } 'sender-count'
$watch.CommandLine += '-other'
Assert-LaunchRejected { Confirm-LaunchState ($pair + $three + $watch) $both Both3D $ids '' } 'sender'
$two.ParentProcessId = 11
Assert-LaunchRejected { Confirm-LaunchState ($pair + $two) $both Both2D $ids '' } 'sender'
$pair[2].ParentProcessId = 99
Assert-LaunchRejected { Confirm-LaunchState ($pair + $three) $both Both3D $ids '' } 'child'
$pair[0].CommandLine += ' --profile=other'
Assert-LaunchRejected { Confirm-LaunchState @($pair[0]) $single Partner $first '' } 'role'
$pair[0].ExecutablePath = 'other'
Assert-LaunchRejected { Confirm-LaunchState @($pair[0]) $single Partner $first '' } 'player'
$listener = @{ State = 'Listen'; LocalAddress = '127.0.0.1'; OwningProcess = 11 }
$retiredSocket = @{ State = 'TimeWait'; LocalAddress = '127.0.0.1'; RemoteAddress = '127.0.0.1' }
Assert-LaunchCondition ((Confirm-IdleChannel @($listener) 11) -eq 0) 'no-retired'
Assert-LaunchCondition ((Confirm-IdleChannel @($listener,$retiredSocket) 11) -eq 1) 'one-retired'
Assert-LaunchRejected { Confirm-IdleChannel @($listener,$listener) 11 } 'channel'
Assert-LaunchRejected { Confirm-IdleChannel @($listener) 12 } 'channel'
Assert-LaunchRejected { Confirm-IdleChannel @($retiredSocket) 11 } 'channel'
$retiredSocket.State = 'Established'
Assert-LaunchRejected { Confirm-IdleChannel @($listener,$retiredSocket) 11 } 'channel'
'Passed 8 nominal and 18 negative synthetic snapshots'
