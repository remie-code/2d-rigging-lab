# Query only the supplied normal Player root and the two configured TCP ports.
param(
    [Parameter(Mandatory)][int]$PlayerId,
    [Parameter(Mandatory)][int]$BrowserPort,
    [Parameter(Mandatory)][int]$ControlPort
)
$ErrorActionPreference = 'Stop'
$code = 1
$state = 0
$endpoint = 0
try {
    if ($PlayerId -le 0 -or $BrowserPort -ne 17309 -or $ControlPort -ne 17310) { throw 'Invalid input' }
    $code = 2
    $counts = & (Join-Path $PSScriptRoot '../processes.ps1') | ConvertFrom-Json
    if ($counts.obs -ne 0) { $code = 3; throw 'Occupied' }
    if ($counts.cockpitScript -ne 0) { $code = 4; throw 'Occupied' }
    if ($counts.unreadableNode -ne 0) { $code = 5; throw 'Unreadable' }
    $code = 6
    $target = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../../apps/runtime-player/dist/win-unpacked/Runtime Player.exe'))
    $app = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId=$PlayerId" -Property ExecutablePath,CommandLine,CreationDate
    $code = 7
    if ($app.ExecutablePath -ne $target -or $app.CommandLine -notmatch '\s--role=autonomousHost(?:\s|$)' -or
        $app.CommandLine -match '\s--(?:type|profile|user-data-dir|remote-debugging-port)(?:=|\s|$)') { throw 'Wrong process' }
    $created = $app.CreationDate.ToUniversalTime().Ticks.ToString()
    $code = 8
    $ports = @($BrowserPort, $ControlPort)
    $filter = "LocalPort=$BrowserPort OR LocalPort=$ControlPort OR RemotePort=$BrowserPort OR RemotePort=$ControlPort"
    $tcp = @(Get-CimInstance -Namespace root/StandardCimv2 -ClassName MSFT_NetTCPConnection -Filter $filter)
    $clients = @()
    foreach ($port in $ports) {
        $endpoint++
        $state = 0
        $code = 9
        $rows = @($tcp | Where-Object LocalPort -eq $port)
        $listener = @($rows | Where-Object State -eq 2)
        if ($listener.Count -ne 1 -or $listener[0].LocalAddress -ne '127.0.0.1' -or
            $listener[0].OwningProcess -ne $PlayerId) { throw 'Wrong listener' }
        foreach ($row in $rows) {
            # LISTEN, TIME_WAIT, CLOSED and DELETE_TCB are not live clients.
            if ($row.State -in @(2, 11, 1, 12)) { continue }
            $code = 10
            $state = [int]$row.State
            if ($row.OwningProcess -ne $PlayerId -or
                $row.LocalAddress -ne '127.0.0.1' -or $row.RemoteAddress -ne '127.0.0.1') { throw 'Unexpected client' }
            $code = 11
            $peer = @($tcp | Where-Object {
                $_.RemotePort -eq $port -and $_.LocalPort -eq $row.RemotePort -and
                $_.LocalAddress -eq '127.0.0.1' -and $_.RemoteAddress -eq '127.0.0.1'
            })
            if ($peer.Count -ne 1) { throw 'Unmatched TCP peer' }
            # Node verifies both states and the reverse PID together before any retry.
            $clients += [pscustomobject]@{ browser = $port -eq $BrowserPort; pid = [int]$peer[0].OwningProcess
                port = [int]$peer[0].LocalPort; state = $state; peerState = [int]$peer[0].State }
        }
    }
    $code = 12
    [pscustomobject]@{ created = $created; clients = $clients } |
        ConvertTo-Json -Compress -Depth 3
} catch {
    if ($state -lt 1 -or $state -gt 12) { $state = 0 }
    [Console]::Error.WriteLine("owner-$code-$endpoint-$state")
    exit 1
}
