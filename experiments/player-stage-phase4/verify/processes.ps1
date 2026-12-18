# Point-in-time counts only. No inference about sessions, ports or output.
$ErrorActionPreference = 'Stop'
try {
    $processes = Get-CimInstance -ClassName Win32_Process -Property Name,CommandLine
    if (-not $processes) { throw 'Unavailable' }
    $nodes = @($processes | Where-Object Name -eq 'node.exe')
    [pscustomobject]@{
        obs = @($processes | Where-Object Name -In @('obs64.exe', 'obs32.exe')).Count
        player = @($processes | Where-Object Name -eq 'Runtime Player.exe').Count
        cockpitScript = @($nodes | Where-Object {
            $_.CommandLine -match '(^|[\\/\s"])cockpit\.mjs([\s"]|$)'
        }).Count
        unreadableNode = @($nodes | Where-Object { -not $_.CommandLine }).Count
    } | ConvertTo-Json -Compress
} catch {
    [Console]::Error.WriteLine('Process inventory unavailable.')
    exit 1
}
