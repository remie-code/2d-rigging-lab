param(
    [Parameter(Mandatory)][string]$AppDir,
    [Parameter(Mandatory)][int]$PlayerId,
    [Parameter(Mandatory)][string]$SlotPath,
    [Parameter(Mandatory)][string]$Role,
    [int]$BrowserPort,
    [int]$ChannelPort
)
$ErrorActionPreference = 'Stop'
$step = 'slot'
try {
    $exe = Join-Path $AppDir 'Runtime Player.exe'
    $slot = Split-Path -Leaf $SlotPath
    $data = Split-Path -Parent (Split-Path -Parent $SlotPath)
    $owner = Get-Content -LiteralPath (Join-Path $SlotPath 'slot.lock') -Raw | ConvertFrom-Json
    if ($owner.pid -ne $PlayerId -or $owner.role -ne $Role) { throw 'Slot owner changed' }
    $step = 'root'
    $all = @(Get-CimInstance -ClassName Win32_Process -Property ProcessId,ParentProcessId,ExecutablePath,CommandLine)
    $player = @($all | Where-Object ProcessId -eq $PlayerId)
    if ($player.Count -ne 1 -or $player[0].ExecutablePath -ne $exe) { throw 'Root mismatch' }
    $step = 'args'
    foreach ($arg in @("--profile=$slot", "--user-data-dir=$data", "--role=$Role")) {
        if ($player[0].CommandLine -notmatch ('(?:^|\s)"?' + [regex]::Escape($arg) + '"?(?:$|\s)')) { throw 'Unexpected argument' }
    }
    $ids = @($PlayerId)
    for ($i = 0; $i -lt $ids.Count; $i++) {
        foreach ($item in $all) {
            if ($item.ParentProcessId -ne $ids[$i]) { continue }
            $step = if (!$item.ExecutablePath) { 'unreadable' } elseif ($item.ExecutablePath -eq (Join-Path $env:SystemRoot 'System32/conhost.exe')) { 'console' } else { 'foreign' }
            if ($item.ProcessId -in $ids -or !$item.ExecutablePath) { throw 'Foreign child' }
            if ($step -eq 'console') {
                # The console host is a Windows child of the private sender.
                # Keep its PID for CPU and exit checks. No other system host qualifies.
                $parent = @($all | Where-Object ProcessId -eq $item.ParentProcessId)
                if ($parent.Count -ne 1 -or $parent[0].ParentProcessId -ne $PlayerId -or
                    $parent[0].ExecutablePath -ne (Join-Path $AppDir 'resources/spout2/spout2-sender.exe')) { throw 'Foreign console' }
            } elseif (!$item.ExecutablePath.StartsWith("$AppDir\", [StringComparison]::OrdinalIgnoreCase)) { throw 'Foreign child' }
            if ($item.ExecutablePath -eq (Join-Path $AppDir 'resources/stage3d/Stage3D.exe')) {
                $step = 'unitylog'
                $log = Join-Path $SlotPath 'stage3d.log'
                if ($item.CommandLine -notmatch ('\s-logFile\s+"?' + [regex]::Escape($log) + '"?(?:$|\s)')) { throw 'Unexpected log path' }
            }
            $ids += [int]$item.ProcessId
        }
    }
    $step = 'ports'
    if ($BrowserPort -or $ChannelPort) {
        foreach ($port in @($BrowserPort, $ChannelPort)) {
            if ($port -lt 51000 -or $port -gt 65535) { throw 'Invalid port' }
            $rows = @(Get-CimInstance -Namespace root/StandardCimv2 -ClassName MSFT_NetTCPConnection -Filter "LocalPort=$port AND State=2")
            if ($rows.Count -ne 1 -or $rows[0].OwningProcess -ne $PlayerId -or $rows[0].LocalAddress -ne '127.0.0.1') { throw 'Foreign listener' }
        }
    }
    ConvertTo-Json -InputObject $ids -Compress
} catch {
    [Console]::Error.WriteLine("ownership-$step")
    exit 1
}
