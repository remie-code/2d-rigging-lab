$ErrorActionPreference = 'Stop'
try {
    Add-Type -Path (Join-Path $PSScriptRoot 'cpu.cs')
    [ReplayCpu]::Run()
} catch {
    # Neither exception details nor command lines are part of the evidence.
    [Console]::Error.WriteLine('CPU measurement failed.')
    exit 1
}
