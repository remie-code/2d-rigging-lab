param([Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{32}$')][string]$Package,
      [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{32}$')][string]$Models)
$Run = [guid]::NewGuid().ToString('N')
. "$PSScriptRoot\..\player\gate.ps1"
Assert-GateAccess "$private\$Package" -Protected
Assert-Plain "$private\$Package\win-unpacked\Runtime Player.exe"
Assert-Plain "$base\B\$Models\models\remie\model.stage3d.json"
New-GateFolder
Write-Output "Regression run $Run"
Set-GateEnvironment
foreach ($key in 'RUNTIME_PLAYER_HAND_DIR','RUNTIME_PLAYER_HAND_MODEL') {
    Remove-Item -LiteralPath "Env:$key" -ErrorAction SilentlyContinue
}
New-Item -ItemType Directory -Path $env:TEMP,$env:APPDATA | Out-Null
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:exe "/out:$job\EmptyDevice.exe" "$PSScriptRoot\EmptyDevice.cs"
if ($LASTEXITCODE) { throw 'Failed to build empty-device fixture' }
& node "$PSScriptRoot\check.mjs" $Run $Package $Models
if ($LASTEXITCODE) { throw 'Release regression failed' }
