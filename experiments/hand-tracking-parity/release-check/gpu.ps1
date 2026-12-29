param([Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{32}$')][string]$Package,
      [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{32}$')][string]$Models)
$Run = [guid]::NewGuid().ToString('N')
. "$PSScriptRoot\..\player\gate.ps1"
Assert-GateAccess "$private\$Package" -Protected
Assert-Plain "$private\$Package\win-unpacked\Runtime Player.exe"
Assert-Plain "$base\B\$Models\models\remie\model.stage3d.json"
New-GateFolder
Write-Output "GPU regression run $Run"
Set-GateEnvironment
New-Item -ItemType Directory -Path $env:TEMP,$env:APPDATA | Out-Null
foreach ($key in (Get-ChildItem Env:).Name) {
    if ($key -match '^(STAGE_|HAND_REPLAY_|RUNTIME_PLAYER_|ELECTRON_)') {
        Remove-Item -LiteralPath "Env:$key"
    }
}
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:exe /r:System.Web.Extensions.dll "/out:$job\rtmw-camera.exe" "$PSScriptRoot\..\regression\Camera.cs"
if ($LASTEXITCODE) { throw 'Failed to compile synthetic device' }
Copy-Item -LiteralPath "$repo\discussion\runtime-player\architecture\hand-observation-v1.json" -Destination "$job\sample.json"
New-Item -ItemType File -Path "$job\dummy.onnx" | Out-Null
$hash = (Get-FileHash -LiteralPath "$job\rtmw-camera.exe").Hash
& node --experimental-transform-types "$PSScriptRoot\gpu.mjs" $Run $Package $Models $hash
if ($LASTEXITCODE) { throw 'GPU regression failed' }
