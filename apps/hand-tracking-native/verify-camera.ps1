$ErrorActionPreference = 'Stop'
$root = 'C:\workspace\remie\private\hand-tracking\product\A'
$out = Join-Path $root 'w2-camera'
. "$PSScriptRoot/check-output.ps1"
& "$PSScriptRoot/../../experiments/hand-tracking-native/verify.ps1" -CheckOnly
& "$PSScriptRoot\build-camera.cmd" $out
if ($LASTEXITCODE) { throw 'Build failed' }
& python.exe -I -B "$PSScriptRoot\test_live.py" $out
if ($LASTEXITCODE) { throw 'Live tests failed' }
& node.exe "$PSScriptRoot\test_bridge.cjs" $out
if ($LASTEXITCODE) { throw 'Bridge tests failed' }
