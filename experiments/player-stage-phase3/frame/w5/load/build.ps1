$ErrorActionPreference = 'Stop'
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$vs) { throw 'Missing MSVC x64 build tools' }
$obj = New-Item -ItemType Directory -Force -Path "$PSScriptRoot\local"
Push-Location -LiteralPath $obj.FullName
try {
    & $env:ComSpec /d /c "call `"$vs\VC\Auxiliary\Build\vcvars64.bat`" && cl /nologo /std:c++17 /EHsc /O2 /MT /DNOMINMAX ..\load.cpp /Fe:load.exe /link psapi.lib gdi32.lib"
    if ($LASTEXITCODE -ne 0) { throw 'Load monitor build failed' }
    & $env:ComSpec /d /c "call `"$vs\VC\Auxiliary\Build\vcvars64.bat`" && cl /nologo /std:c++17 /EHsc /O2 /MT /DNOMINMAX ..\calibrate.cpp /Fe:calibrate.exe /link pdh.lib gdi32.lib"
    if ($LASTEXITCODE -ne 0) { throw 'GPU calibration build failed' }
} finally { Pop-Location }
