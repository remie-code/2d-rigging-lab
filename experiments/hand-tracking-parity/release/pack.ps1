param([Parameter(Mandatory)][string]$Run,
      [Parameter(Mandatory)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$CameraSha)
. "$PSScriptRoot\..\player\gate.ps1"
Assert-GateAccess $job -Protected
$env:TEMP = $env:TMP = "$job\temp"
$env:HAND_TRACKING_RELEASE_DIR = "$base\A\w5\release\hand-tracking"
Assert-GateAccess $env:HAND_TRACKING_RELEASE_DIR
if ((Get-FileHash "$env:HAND_TRACKING_RELEASE_DIR\rtmw-camera.exe").Hash -ne $CameraSha) {
    throw 'Unexpected camera release'
}
if (Test-Path "$job\win-unpacked") { throw 'Use a new pack output' }
$root = "$repo\apps\runtime-player"
if ((Get-Content "$root\package.json" -Raw | ConvertFrom-Json).build.afterPack -notlike '*check-hand-resources.mjs') {
    throw 'Missing hand packaging checks'
}
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'
& pnpm.cmd --dir $root run build
if ($LASTEXITCODE) { throw 'Runtime Player build failed' }
& pnpm.cmd --dir $root exec electron-builder --dir --x64 "--config.directories.output=$job"
if ($LASTEXITCODE) { throw 'Runtime Player pack failed' }
& node "$PSScriptRoot\verify.mjs" "$job\win-unpacked" $CameraSha
if ($LASTEXITCODE) { throw 'Runtime Player verification failed' }
Write-Output "Ready: $job\win-unpacked"
