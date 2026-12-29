$ErrorActionPreference = 'Stop'
$root = 'C:\workspace\remie\private\hand-tracking\product\A'
$out = Join-Path $root 'w1'
. "$PSScriptRoot/check-output.ps1"
& "$PSScriptRoot\build.cmd" $out
if ($LASTEXITCODE) { throw 'Build failed' }
& python.exe -I -B "$PSScriptRoot\test_stream.py" $out
if ($LASTEXITCODE) { throw 'Contract tests failed' }
