# Build the Phase 4 read-only receiver for this run's randomly assigned sender only.
param([Parameter(Mandatory)][Guid]$RunId, [ValidateSet('w2','w3','w5','w6')][string]$Wave = 'w2', [switch]$Continuous)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath("$PSScriptRoot/../../../apps/runtime-player/local/chappy-$Wave/$RunId")
$source = Get-Content -Raw -Encoding utf8 -LiteralPath "$PSScriptRoot/../../player-stage-phase4/verify/spout/receiver.cpp"
$original = 'RiggingLab-Stage-tracking-default'
if ([regex]::Matches($source, $original).Count -ne 1) { throw 'Unexpected receiver source' }
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$vs) { throw 'Visual Studio x64 tools not found' }
$build = New-Item -ItemType Directory -Path "$root/receiver"
Push-Location -LiteralPath $build.FullName
try {
    $suffix = if ($Wave -ne 'w2') { $RunId.ToString('N').Substring(0, 16) } else { $RunId.ToString() }
    $source = $source.Replace($original, "RiggingLab-Stage-test-$suffix")
    if ($Continuous) {
        if ($Wave -eq 'w2') { throw 'Unexpected wave for continuous receiver' }
        $source.Substring(0, $source.IndexOf('int main(')) | Set-Content -Encoding utf8 reader.hpp
        Copy-Item -LiteralPath "$PSScriptRoot/continuous.cpp" -Destination receiver.cpp
    } else {
        $source | Set-Content -Encoding utf8 receiver.cpp
    }
    $env:TEMP = $env:TMP = $build.FullName
    $command = 'call "{0}\VC\Auxiliary\Build\vcvars64.bat" && cl /nologo /std:c++17 /O2 /EHsc /MT /W4 /WX receiver.cpp /Fe:receiver.exe /link d3d11.lib' -f $vs
    & $env:ComSpec /d /c $command
    if ($LASTEXITCODE -ne 0) { throw 'Receiver build failed' }
    & .\receiver.exe --test
    if ($LASTEXITCODE -ne 0) { throw 'Receiver CPU tests failed' }
} finally {
    Pop-Location
}
