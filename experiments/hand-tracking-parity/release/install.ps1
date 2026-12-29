param([Parameter(Mandatory)][string]$Run,
      [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{32}$')][string]$Models,
      [Parameter(Mandatory)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$CameraSha,
      [Parameter(Mandatory)][ValidatePattern('^v[1-9][0-9]*$')][string]$Version)
. "$PSScriptRoot\..\player\gate.ps1"
Assert-GateAccess $job -Protected
Assert-GateAccess "$job\win-unpacked"
Assert-GateAccess "$base\B" -Protected
Assert-GateAccess "$base\B\$Models"
$costumes = "$base\B\$Models\models"
Assert-GateAccess $costumes
foreach ($item in 'remie','remie-furisode') {
    Assert-GateAccess "$costumes\$item"
    foreach ($name in 'model.stage3d.json','avatar.bundle') { Assert-GateAccess "$costumes\$item\$name" }
}
Assert-GateAccess $model
& node "$PSScriptRoot\verify.mjs" "$job\win-unpacked" $CameraSha
if ($LASTEXITCODE) { throw 'Unverified pack' }
$target = [Environment]::GetFolderPath('LocalApplicationData')
if (!$target -or $target -ne $env:LOCALAPPDATA) { throw 'Expected user LocalAppData' }
Assert-Plain $target
$security = [IO.FileSystemAclExtensions]::GetAccessControl([IO.DirectoryInfo]::new($private))
foreach ($part in 'Remie','RuntimePlayer-Hand',$Version) {
    $target = Join-Path $target $part
    if (Test-Path -LiteralPath $target) {
        if ($part -eq $Version) { throw 'Choose a fresh version' }
        Assert-GateAccess $target -Protected
        continue
    }
    [IO.FileSystemAclExtensions]::Create([IO.DirectoryInfo]::new($target), $security)
    Assert-GateAccess $target -Protected
}
& node "$PSScriptRoot\install.mjs" $job $costumes $model $target
if ($LASTEXITCODE) { throw 'Profile installation failed' }
& node "$PSScriptRoot\verify.mjs" "$target\win-unpacked" $CameraSha
if ($LASTEXITCODE) { throw 'Installed pack verification failed' }
foreach ($path in 'data','data\character-registry.json','data\hand-tracking\end2end.onnx',
         'models\remie\avatar.bundle','models\remie-furisode\avatar.bundle','win-unpacked\Runtime Player.exe') {
    Assert-GateAccess "$target\$path"
}
# Create a local launcher only after successful checks. No dependency on this checkout.
$lines = @('@echo off','setlocal','set "ELECTRON_RUN_AS_NODE="','set "NODE_OPTIONS="',
    'set "ELECTRON_RENDERER_URL="','set "RUNTIME_PLAYER_HAND_DIR="','set "RUNTIME_PLAYER_HAND_MODEL="',
    'if not exist "%~dp0data\character-registry.json" exit /b 1',
    'start "" /D "%~dp0win-unpacked" "%~dp0win-unpacked\Runtime Player.exe" --user-data-dir="%~dp0data" --role=trackingHost --profile=hand-release --disable-background-networking')
[IO.File]::WriteAllLines("$target\Start-Player.cmd", $lines, [Text.Encoding]::ASCII)
Write-Output "Ready: $target\Start-Player.cmd"
