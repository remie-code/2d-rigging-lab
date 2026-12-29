[CmdletBinding(SupportsShouldProcess)]
param(
    [ValidateSet('start', 'status', 'stop')]
    [string] $Action = 'status'
)

$ErrorActionPreference = 'Stop'
$port = 4179
$entry = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'main.mjs')).Path
$url = "http://127.0.0.1:$port/"

function Get-IntuitionListener {
    $listeners = @(Get-NetTCPConnection -State Listen | Where-Object {
        $_.LocalPort -eq $port -and $_.LocalAddress -in '127.0.0.1', '0.0.0.0', '::'
    })
    if ($listeners.Count -eq 0) { return }
    if ($listeners.Count -ne 1 -or $listeners[0].LocalAddress -ne '127.0.0.1') {
        throw "Port $port is in use. No process was changed."
    }

    # Hold the process handle while checking its identity and stopping it.
    $process = Get-Process -Id $listeners[0].OwningProcess
    $null = $process.Handle
    $details = Get-CimInstance Win32_Process -Filter "ProcessId=$($process.Id)"
    $expected = '"{0}" "{1}"' -f $process.Path, $entry
    if ($process.HasExited -or $process.ProcessName -ne 'node' -or $details.CommandLine -ne $expected) {
        throw "The listener on port $port does not match this background server. No process was changed."
    }
    return $process
}

$service = Get-IntuitionListener
if ($Action -eq 'start' -and !$service) {
    if (!$PSCmdlet.ShouldProcess($entry, 'Start hidden loopback server')) { return }
    $node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
    $started = Start-Process -FilePath $node -ArgumentList ('"{0}"' -f $entry) -WindowStyle Hidden -PassThru `
        -WorkingDirectory (Split-Path -Parent $PSScriptRoot)
    for ($attempt = 0; $attempt -lt 10 -and !$service -and !$started.HasExited; $attempt++) {
        Start-Sleep -Milliseconds 300
        $service = Get-IntuitionListener
    }
    if (!$service -or $service.Id -ne $started.Id) { throw "Server did not start on $url" }
}

if (!$service) {
    Write-Output "Stopped: $url"
} elseif ($Action -eq 'stop') {
    if ($PSCmdlet.ShouldProcess("$entry (PID $($service.Id))", 'Stop background server')) {
        Stop-Process -InputObject $service
        if (!$service.WaitForExit(5000)) { throw 'Server has not exited yet.' }
        Write-Output "Stopped: $url"
    }
} else {
    Write-Output "Running: $url (PID $($service.Id))"
}
