param(
    [string] $SpoutRoot = 'C:\workspace\remie\code\avator-player\apps\desktop\third_party\spout2',
    [switch] $SyncSender
)
$ErrorActionPreference = 'Stop'
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$vs) { throw 'Install Visual Studio C++ x64 build tools and a Windows SDK.' }
$sdk = (Resolve-Path -LiteralPath $SpoutRoot).Path
$target = if ($SyncSender) { 'probe-sync' } else { 'watch' }
$source = if ($SyncSender) { '/DSPOUT_WAIT_FOR_UPLOAD ..\..\probe.cpp' } else { '..\..\watch.cpp' }
$out = New-Item -ItemType Directory -Force -Path "$PSScriptRoot\out\$target-build"
Push-Location -LiteralPath $out.FullName
try {
    $sources = 'SpoutCopy', 'SpoutDirectX', 'SpoutFrameCount', 'SpoutSenderNames', 'SpoutSharedMemory', 'SpoutUtils' |
        ForEach-Object { '"{0}\SpoutGL\{1}.cpp"' -f $sdk, $_ }
    $command = @(
        "call `"$vs\VC\Auxiliary\Build\vcvars64.bat`" && cl /nologo /std:c++17 /EHsc /O2 /MT /source-charset:.1252"
        '/DSPOUT_BUILD_STATIC /DNOMINMAX /DWIN32 /D_WINDOWS /wd4244 /wd4267 /wd4996'
        "/I`"$sdk\SpoutDX`" /I`"$sdk\SpoutGL`" $source `"$sdk\SpoutDX\SpoutDX.cpp`""
        $sources
        "/Fe:..\$target.exe /link d3d11.lib dxgi.lib dxguid.lib d3d9.lib opengl32.lib winmm.lib"
        'comctl32.lib psapi.lib shell32.lib user32.lib advapi32.lib gdi32.lib ole32.lib'
    ) -join ' '
    & $env:ComSpec /d /c $command
    if ($LASTEXITCODE -ne 0) { throw "Spout $target build failed ($LASTEXITCODE)." }
    Copy-Item -LiteralPath "$sdk\LICENSE" -Destination "..\$target-Spout2-LICENSE.txt"
} finally {
    Pop-Location
}
