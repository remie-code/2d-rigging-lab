param(
    [Parameter(Mandatory)][ValidateRange(1,2147483647)][int]$ParentId,
    [Parameter(Mandatory)][string]$Executable,
    [Parameter(Mandatory)][string]$Log,
    [Parameter(Mandatory)][ValidateSet("Inspect","Drag","Wheel","Close","Absent")][string]$Action
)
$ErrorActionPreference = "Stop"
# Limit the query to the isolated Player's child. Never print the command line or session.
$children = @(Get-CimInstance -ClassName Win32_Process -Filter "ParentProcessId=$ParentId AND Name='Stage3D.exe'" -Property ProcessId,ExecutablePath,CommandLine)
if ($Action -eq "Absent") {
    if ($children.Count -ne 0) { throw "A 3D child is still running" }
    return
}
if ($children.Count -ne 1 -or $children[0].ExecutablePath -ne $Executable) { throw "Unexpected stage process" }
$command = $children[0].CommandLine
if (!$command.Contains($Log) -or $command -cnotmatch ' -stageSession ([0-9a-f]{32})$') { throw "Invalid isolated session" }
$session = $Matches[1]
$id = $children[0].ProcessId
$tool = Join-Path $PSScriptRoot "../../../apps/player-3d/tests/preview/window.ps1"
$request = if ($Action -eq "Close") { "Inspect" } else { $Action }
$extra = if ($Action -eq "Wheel") { @{OffsetX = 16; OffsetY = -12} } else { @{} }
$window = & $tool -PlayerProcessId $id -Executable $Executable -Session $session -Action $request @extra
if ($Action -eq "Close") {
    $owner = [Diagnostics.Process]::GetProcessById($id)
    try {
        if ($owner.MainModule.FileName -ne $Executable -or !($window | ConvertFrom-Json).visible -or
            !$owner.CloseMainWindow()) { throw "Could not close the preview" }
    } finally { $owner.Dispose() }
}
$window
