param([string]$SpoutRoot = $env:SPOUT2_ROOT, [switch]$Gpu)
$ErrorActionPreference = 'Stop'
$sdk = (Resolve-Path -LiteralPath $SpoutRoot).Path
$native = (Resolve-Path "$PSScriptRoot\..\..\..\..\..\apps\runtime-player\native\spout2").Path
$id = [Guid]::NewGuid().ToString('N')
$run = (New-Item -ItemType Directory -Path "$PSScriptRoot\local\$id").FullName
$keys = @("W4FrameList$id", "W4FrameActive$id")
$private = @('RiggingLabPhase2SenderList', 'RiggingLabPhase2Active')
# Use the product build and sender. Only substitute the two isolated list keys.
$source = [IO.File]::ReadAllText("$native\build.ps1")
for ($i = 0; $i -lt 2; $i++) {
    if ([regex]::Matches($source, $private[$i]).Count -ne 1) { throw 'Check isolated SDK build keys' }
    $source = $source.Replace($private[$i], $keys[$i])
}
[IO.File]::WriteAllText("$run\build.ps1", $source)
Copy-Item -LiteralPath "$native\sender.cpp" -Destination $run
& "$run\build.ps1" -Isolated -SpoutRoot $sdk
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$vs) { throw 'Missing MSVC x64 build tools' }
$obj = "$run\out\obj-isolated"
Push-Location -LiteralPath $obj
try {
    # Link exactly the same SDK object files into the fixture.
    $options = @(
        '/nologo /std:c++17 /EHsc /O2 /MT /DSPOUT_BUILD_STATIC /DNOMINMAX /DWIN32 /D_WINDOWS /DRIGGINGLAB_ISOLATED'
        "/I`"$sdk\SpoutDX`" /I`"$sdk\SpoutGL`" /I`"$run`" `"$PSScriptRoot\fixture.cpp`""
        'SpoutDX.obj SpoutSenderNames.obj SpoutSharedMemory.obj SpoutFrameCount.obj SpoutCopy.obj SpoutDirectX.obj SpoutUtils.obj'
        '/Fe:fixture.exe /link /MANIFEST:EMBED d3d11.lib dxgi.lib dxguid.lib d3d9.lib opengl32.lib winmm.lib'
        'comctl32.lib psapi.lib shell32.lib user32.lib advapi32.lib gdi32.lib ole32.lib'
    )
    $options | Set-Content -LiteralPath 'fixture.rsp' -Encoding Unicode
    & $env:ComSpec /d /c "call `"$vs\VC\Auxiliary\Build\vcvars64.bat`" && cl @fixture.rsp"
    if ($LASTEXITCODE -ne 0) { throw 'SDK fixture build failed' }
    $helper = "$run\out\isolated\spout2-sender-isolated.exe"
    foreach ($path in @($helper, "$obj\fixture.exe")) {
        $binary = [IO.File]::ReadAllText($path, [Text.Encoding]::GetEncoding(28591))
        foreach ($key in $keys + $private + @('SpoutSenderNames', 'ActiveSenderName')) {
            if ($binary.Contains($key + [char]0) -ne ($key -in $keys)) { throw "Unsafe key set for $path" }
        }
        Get-FileHash -LiteralPath $path | ForEach-Object { Write-Host $_.Hash $_.Path }
    }
    & .\fixture.exe cpu $id
    if ($LASTEXITCODE -ne 0) { throw 'SDK CPU test failed' }
    if ($Gpu) {
        & node "$PSScriptRoot\gpu.mjs" $id
        if ($LASTEXITCODE -ne 0) { throw 'GPU test failed' }
    }
} finally { Pop-Location }
