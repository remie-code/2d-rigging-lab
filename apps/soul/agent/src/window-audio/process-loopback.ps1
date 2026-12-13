param([int]$TargetPid, [long]$Hwnd, [long]$ProcessStartedAt)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
try {
    Add-Type -Path (Join-Path $PSScriptRoot 'process-loopback.cs')
    [ChappyProcessLoopback]::Run($TargetPid, $Hwnd, $ProcessStartedAt)
} catch {
    [Console]::Error.WriteLine($_.Exception.GetBaseException().Message)
    exit 1
}
