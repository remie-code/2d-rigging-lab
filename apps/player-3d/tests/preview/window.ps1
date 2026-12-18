param(
    [Parameter(Mandatory)][ValidateRange(1, 2147483647)][int]$PlayerProcessId,
    [Parameter(Mandatory)][string]$Executable,
    [Parameter(Mandatory)][string]$Session,
    [Parameter(Mandatory)][ValidateSet("Inspect", "Drag", "Wheel")][string]$Action,
    [ValidateRange(-4096, 4096)][int]$DeltaX = 48,
    [ValidateRange(-4096, 4096)][int]$DeltaY = 24,
    [ValidateRange(-4096, 4096)][int]$OffsetX = 0,
    [ValidateRange(-4096, 4096)][int]$OffsetY = 0,
    [ValidateRange(-10, 10)][int]$Notches = 1
)
$ErrorActionPreference = "Stop"
if ($Session -cnotmatch '^[0-9a-f]{32}$') { throw "Invalid session" }
if (![IO.Path]::IsPathFullyQualified($Executable) -or [IO.Path]::GetFileName($Executable) -cne "Stage3D.exe") {
    throw "Expected absolute Stage3D.exe path"
}
Add-Type -Path "$PSScriptRoot/Window.cs"
$actionName = switch ($Action) { "Drag" { "Drag" } "Wheel" { "Wheel" } "Inspect" { "Inspect" } }
[PreviewWindow]::Run($PlayerProcessId, $Executable, $Session, $actionName, $OffsetX, $OffsetY, $DeltaX, $DeltaY, $Notches) |
    ConvertTo-Json -Compress
