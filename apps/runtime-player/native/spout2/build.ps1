param(
    [string] $SpoutRoot = $env:SPOUT2_ROOT,
    [switch] $Isolated
)
$ErrorActionPreference = 'Stop'
if (!$SpoutRoot) { throw 'Specify -SpoutRoot or SPOUT2_ROOT (Spout2 2.007.017).' }
$sdk = (Resolve-Path -LiteralPath $SpoutRoot).Path
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$vs) { throw 'Install Visual Studio C++ x64 build tools and a Windows SDK.' }

$variant = if ($Isolated) { 'isolated' } else { 'production' }
$target = if ($Isolated) { 'spout2-sender-isolated.exe' } else { 'spout2-sender.exe' }
$out = New-Item -ItemType Directory -Force -Path "$PSScriptRoot\out\$variant"
$obj = New-Item -ItemType Directory -Force -Path "$PSScriptRoot\out\obj-$variant"
Push-Location -LiteralPath $obj.FullName
try {
    $names = "$sdk\SpoutGL\SpoutSenderNames.cpp"
    $registry = @('SpoutSenderNames', 'ActiveSenderName')
    $privateRegistry = @('RiggingLabPhase2SenderList', 'RiggingLabPhase2Active')
    $encoding = [Text.Encoding]::GetEncoding(28591)
    if ($Isolated) {
        # Patch only the ignored translation unit used by this test build.
        $code = [IO.File]::ReadAllText($names, $encoding)
        foreach ($call in 'm_senderNames.Create("SpoutSenderNames",', 'm_activeSender.Create("ActiveSenderName",', 'm_activeSender.Open("ActiveSenderName")') {
            if ([regex]::Matches($code, [regex]::Escape($call)).Count -ne 1) {
                throw "Unexpected SDK shared memory access. Check $names"
            }
        }
        for ($i = 0; $i -lt 2; $i++) {
            $code = $code.Replace('"' + $registry[$i] + '"', '"' + $privateRegistry[$i] + '"')
        }
        $names = Join-Path $obj.FullName 'SpoutSenderNames.cpp'
        [IO.File]::WriteAllText($names, $code, $encoding)
    }
    $options = @(
        '/nologo /std:c++17 /EHsc /O2 /MT /source-charset:.1252'
        '/DSPOUT_BUILD_STATIC /DNOMINMAX /DWIN32 /D_WINDOWS /wd4244 /wd4267 /wd4996'
        if ($Isolated) { '/DRIGGINGLAB_ISOLATED' }
        "/I`"$sdk\SpoutDX`" /I`"$sdk\SpoutGL`" ..\..\sender.cpp `"$sdk\SpoutDX\SpoutDX.cpp`" `"$names`""
        foreach ($unit in 'SpoutCopy', 'SpoutDirectX', 'SpoutFrameCount', 'SpoutSharedMemory', 'SpoutUtils') {
            "`"$sdk\SpoutGL\$unit.cpp`""
        }
        "/Fe:$target /link /MANIFEST:EMBED d3d11.lib dxgi.lib dxguid.lib d3d9.lib opengl32.lib winmm.lib"
        'comctl32.lib psapi.lib shell32.lib user32.lib advapi32.lib gdi32.lib ole32.lib'
    )
    $options | Set-Content -LiteralPath 'build.rsp' -Encoding Unicode
    & $env:ComSpec /d /c "call `"$vs\VC\Auxiliary\Build\vcvars64.bat`" && cl @build.rsp"
    if ($LASTEXITCODE -ne 0) { throw "Spout $variant build failed ($LASTEXITCODE)." }
    $binary = [IO.File]::ReadAllText((Join-Path $obj.FullName $target), $encoding)
    foreach ($key in $registry + $privateRegistry) {
        if ($binary.Contains($key + [char]0) -ne (($key -in $privateRegistry) -eq $Isolated.IsPresent)) {
            throw "Unexpected $variant shared memory key check for $key"
        }
    }
    Copy-Item -LiteralPath "$sdk\LICENSE" -Destination (Join-Path $out.FullName 'Spout2-LICENSE.txt')
    Copy-Item -LiteralPath $target -Destination $out.FullName
} finally {
    Pop-Location
}
