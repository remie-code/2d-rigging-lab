param([switch]$ReleaseRecheck)
$ErrorActionPreference = 'Stop'
$root = 'C:\workspace\remie\private\hand-tracking\product\A'
$out = Join-Path $root 'w4'
if ($ReleaseRecheck) { $out = Join-Path $root 'w5\build\w4' }
. "$PSScriptRoot/check-output.ps1"
# Instrument only the external build copy. Fail on any change to the reviewed source
# (except Windows checkout line endings) or disagreement about the Run boundary.
$source = [IO.File]::ReadAllText("$PSScriptRoot\rtmw.cpp").Replace([string][char]13 + [char]10, [string][char]10)
$sha = [System.Security.Cryptography.SHA256]::Create()
$hash = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($source))).Replace('-', '')
$sha.Dispose()
if ($hash -ne '8656D8931527F90DC1C378146C89DF254201FDC5F44CD83EEAD5239202E360DC') {
    throw 'Review the estimator before updating the replay counters'
}
$before = '        return image.decode(session.Run(Ort::RunOptions{nullptr}, inputs, &input, 1, outputs, 2));'
$after = @"
        replayBeforeRun = live::nowUs();
        auto outputsForReplay = session.Run(Ort::RunOptions{nullptr}, inputs, &input, 1, outputs, 2);
        replayAfterRun = live::nowUs();
        return image.decode(outputsForReplay);
"@
$prefix = @"
#include "live.hpp"
namespace hand { extern Id replayBeforeRun, replayAfterRun; }
"@
if ([regex]::Matches($source, [regex]::Escape($before)).Count -ne 1) { throw 'Unexpected Run boundary' }
$modified = $source.Replace($before, $after)
if ([regex]::Matches($modified, [regex]::Escape($after)).Count -ne 1 -or
    $modified.Replace($after, $before) -cne $source) { throw 'Unexpected instrumentation' }
[IO.File]::WriteAllText("$out\rtmw-timed.cpp", $prefix + [Environment]::NewLine + $modified)
& "$PSScriptRoot\build-replay.cmd" $out
if ($LASTEXITCODE) { throw 'Replay build failed' }
& python.exe -I -B "$PSScriptRoot\test_replay.py" $out
if ($LASTEXITCODE) { throw 'Replay tests failed' }
