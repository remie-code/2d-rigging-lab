param([string] $SpoutRoot = 'C:\workspace\remie\code\avator-player\apps\desktop\third_party\spout2')
$ErrorActionPreference = 'Stop'
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$vs) { throw 'Install Visual Studio C++ x64 build tools and a Windows SDK.' }
$sdk = (Resolve-Path -LiteralPath $SpoutRoot).Path
$out = New-Item -ItemType Directory -Force -Path "$PSScriptRoot\..\local\build"
Push-Location -LiteralPath $out.FullName
try {
    # Build a private SDK translation unit. Never change the external SDK.
    $encoding = [Text.Encoding]::GetEncoding(28591)
    $code = [IO.File]::ReadAllText("$sdk\SpoutGL\SpoutSenderNames.cpp", $encoding)
    foreach ($call in 'm_senderNames.Create("SpoutSenderNames",', 'm_activeSender.Create("ActiveSenderName",', 'm_activeSender.Open("ActiveSenderName")') {
        if ([regex]::Matches($code, [regex]::Escape($call)).Count -ne 1) {
            throw 'Unexpected SDK shared memory access'
        }
    }
    $code = $code.Replace('"SpoutSenderNames"', '"RiggingLabPhase2SenderList"').Replace('"ActiveSenderName"', '"RiggingLabPhase2Active"')
    [IO.File]::WriteAllText("$($out.FullName)\SpoutSenderNames.cpp", $code, $encoding)
    # GetSenderInfo takes a second mutex inside SpoutSharedMemory::Lock.
    # WAIT_ABANDONED grants ownership even though the mapped data must be discarded.
    $memory = [IO.File]::ReadAllText("$sdk\SpoutGL\SpoutSharedMemory.cpp", $encoding).Replace("`r`n", "`n")
    $sha = [Security.Cryptography.SHA256]::Create()
    try { $digest = [BitConverter]::ToString($sha.ComputeHash($encoding.GetBytes($memory))).Replace('-', '') }
    finally { $sha.Dispose() }
    $guard = 'if (waitResult != WAIT_OBJECT_0) {'
    if ($digest -ne 'A8DEA8D6DB97953102EC1B2750B945C97C996B1B75B0CF053FDA0CEF59ADF35C' -or
        [regex]::Matches($memory, [regex]::Escape($guard)).Count -ne 1) {
        throw 'Unexpected SpoutSharedMemory.cpp'
    }
    $memory = $memory.Replace($guard, "$guard if (waitResult == WAIT_ABANDONED) ReleaseMutex(m_hMutex);")
    [IO.File]::WriteAllText("$($out.FullName)\SpoutSharedMemory.cpp", $memory, $encoding)
    $sources = 'SpoutCopy', 'SpoutDirectX', 'SpoutFrameCount', 'SpoutUtils' |
        ForEach-Object { '"{0}\SpoutGL\{1}.cpp"' -f $sdk, $_ }
    $command = @(
        "call `"$vs\VC\Auxiliary\Build\vcvars64.bat`" && cl /nologo /std:c++17 /EHsc /O2 /MT /source-charset:.1252"
        '/DSPOUT_BUILD_STATIC /DNOMINMAX /DWIN32 /D_WINDOWS /wd4244 /wd4267 /wd4996'
        "/I`"$sdk\SpoutDX`" /I`"$sdk\SpoutGL`" ..\..\native\monitor.cpp `"$sdk\SpoutDX\SpoutDX.cpp`" SpoutSenderNames.cpp"
        'SpoutSharedMemory.cpp'
        $sources
        '/Fe:monitor-isolated.exe /link d3d11.lib dxgi.lib dxguid.lib d3d9.lib opengl32.lib winmm.lib'
        'comctl32.lib psapi.lib shell32.lib user32.lib advapi32.lib gdi32.lib ole32.lib'
    ) -join ' '
    & $env:ComSpec /d /c $command
    if ($LASTEXITCODE -ne 0) { throw "Monitor build failed ($LASTEXITCODE)." }
    Copy-Item -LiteralPath "$sdk\LICENSE" -Destination 'Spout2-LICENSE.txt'
    Get-FileHash -Algorithm SHA256 -LiteralPath 'monitor-isolated.exe' | Format-List
} finally {
    Pop-Location
}
