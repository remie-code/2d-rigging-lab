param(
    [Parameter(Mandatory)][ValidateSet('Idle', 'Encode', 'VerifyOld', 'Verify')][string]$Action
)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../apps/runtime-player/local/Phase3'))
if ($Action -eq 'Idle') {
    # Include this PowerShell process as a positive control for the CIM query.
    $filter = "ProcessId=$PID OR Name='Runtime Player.exe' OR Name='Stage3D.exe' OR Name='spout2-sender.exe' OR Name='UnityCrashHandler64.exe'"
    $items = @(Get-CimInstance -ClassName Win32_Process -Filter $filter -Property ProcessId,ExecutablePath)
    if ($PID -notin $items.ProcessId) { throw 'Incomplete process query' }
    foreach ($item in $items) {
        if ([string]::IsNullOrWhiteSpace($item.ExecutablePath)) { throw 'Unknown process location' }
        if ($item.ExecutablePath.StartsWith($root + '\', [StringComparison]::OrdinalIgnoreCase)) {
            throw 'Phase3 process still running'
        }
    }
    'idle'
    return
}

# Only the Node caller publishes a shortcut, using exclusive creation.
$shell = New-Object -ComObject WScript.Shell
$exe = Join-Path $root 'versions/device-switch-fix/win-unpacked/Runtime Player.exe'
$arguments = '"--user-data-dir=' + (Join-Path $root 'data') + '" --profile=remie-phase3 --role=trackingHost'
if ($Action -eq 'Encode') {
    $temp = Join-Path ([IO.Path]::GetTempPath()) (([guid]::NewGuid().ToString()) + '.lnk')
    $shortcut = $shell.CreateShortcut($temp)
    $shortcut.TargetPath = $exe
    $shortcut.Arguments = $arguments
    $shortcut.WorkingDirectory = $root
    $shortcut.Save()
    try {
        [Convert]::ToBase64String([IO.File]::ReadAllBytes($temp))
    } finally {
        Remove-Item -LiteralPath $temp
    }
    return
}
foreach ($name in 'Remie Stage', 'Remie Stage Fix') {
    if ($Action -eq 'VerifyOld' -and $name -eq 'Remie Stage Fix') { break }
    $path = Join-Path $root ($name + '.lnk')
    if (-not [IO.File]::Exists($path)) { throw 'Missing shortcut' }
    $saved = $shell.CreateShortcut($path)
    $target = if ($name -eq 'Remie Stage') { Join-Path $root 'win-unpacked/Runtime Player.exe' } else { $exe }
    if ($saved.TargetPath -ne $target -or $saved.Arguments -cne $arguments -or $saved.WorkingDirectory -ne $root) {
        throw 'Unexpected shortcut destination or arguments'
    }
}
'verified'
