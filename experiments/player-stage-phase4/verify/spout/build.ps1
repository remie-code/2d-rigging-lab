$ErrorActionPreference = 'Stop'
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$vs) { throw 'Install Visual Studio C++ x64 build tools and Windows SDK.' }
$root = [IO.Path]::GetFullPath("$PSScriptRoot/../../../../apps/runtime-player/local/Phase4/verify")
if (-not (Test-Path -LiteralPath $root -PathType Container)) { throw 'Missing verification root' }
for ($p = Get-Item -LiteralPath $root; $p; $p = $p.Parent) {
    if ($p.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Indirect verification root' }
}
$id = [Guid]::NewGuid().ToString()
$out = New-Item -ItemType Directory -Path "$root/$id/build"
$oldTemp = $env:TEMP
$oldTmp = $env:TMP
Push-Location -LiteralPath $out.FullName
try {
    $env:TEMP = $env:TMP = $out.FullName
    $command = @(
        "call `"$vs\VC\Auxiliary\Build\vcvars64.bat`" && cl /nologo /std:c++17 /O2 /EHsc /MT /W4 /WX"
        "`"$PSScriptRoot\receiver.cpp`" /Fe:receiver.exe /link d3d11.lib"
    ) -join ' '
    & $env:ComSpec /d /c $command
    if ($LASTEXITCODE -ne 0) { throw 'Receiver build failed' }
    & .\receiver.exe --test
    if ($LASTEXITCODE -ne 0) { throw 'CPU row tests failed' }
    [pscustomobject]@{id=$id; sha=(Get-FileHash -Algorithm SHA256 -LiteralPath 'receiver.exe').Hash.ToLowerInvariant()} | ConvertTo-Json -Compress
} finally {
    Pop-Location
    $env:TEMP = $oldTemp
    $env:TMP = $oldTmp
}
