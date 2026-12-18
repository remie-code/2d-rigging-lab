$ErrorActionPreference = 'Stop'

# Inspect the existing pin without saving or launching it. Never emit arguments.
$pin = Join-Path $env:APPDATA 'Microsoft/Internet Explorer/Quick Launch/User Pinned/TaskBar/Runtime Player.lnk'
$app = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../apps/runtime-player/dist/win-unpacked'))
if (-not [IO.File]::Exists($pin)) { throw 'Missing taskbar pin' }
$link = (New-Object -ComObject WScript.Shell).CreateShortcut($pin)
if ($link.TargetPath -ne (Join-Path $app 'Runtime Player.exe') -or
    $link.Arguments -cne '' -or $link.WorkingDirectory -ne $app) {
    'pin-mismatch'
    return
}

# Get-Process alone can see this shell but miss the user's desktop apps.
# Require an independent system inventory before reporting idle.
try {
    $local = @(Get-Process)
    $system = @(Get-CimInstance -ClassName Win32_Process -Property Name,ProcessId -ErrorAction Stop)
    if ($PID -notin $local.Id -or $PID -notin $system.ProcessId -or 4 -notin $system.ProcessId) {
        throw 'Incomplete process query'
    }
} catch {
    'unknown'
    return
}
$targets = 'Runtime Player', 'electron', 'Stage3D', 'spout2-sender', 'obs', 'obs32', 'obs64'
foreach ($name in @($local.ProcessName) + ($system.Name -replace '\.exe$', '')) {
    if ($name -in $targets) {
        'busy'
        return
    }
}
'idle'
