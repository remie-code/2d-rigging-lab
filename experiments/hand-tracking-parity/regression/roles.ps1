param([Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{32}$')][string]$Run,
      [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$MockSha)
$ErrorActionPreference = 'Stop'
$folder = Join-Path 'C:\workspace\remie\private\hand-tracking\product\D' $Run
. "$PSScriptRoot\..\..\..\..\hand-tracking\experiments\player-hand-tracking\avatar\render-storage.ps1"
Assert-RenderAccess $folder
$env:W3_D_CACHE = Join-Path $folder ([guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $env:W3_D_CACHE | Out-Null
$env:TEMP = $env:TMP = $env:W3_D_CACHE
$env:W3_D_RUN = $Run
$env:W3_D_MOCK_SHA = $MockSha.ToLowerInvariant()
& .\node_modules\.bin\vitest.cmd run --config "$PSScriptRoot\vitest.config.ts" --configLoader runner --no-cache
exit $LASTEXITCODE
