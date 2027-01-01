param(
    [Parameter(Mandatory)][string]$Manifest,
    [string]$Profile
)
$ErrorActionPreference = 'Stop'
$player = (Resolve-Path -LiteralPath "$PSScriptRoot/../local/build-replay/Stage3D.exe").Path
$manifest = (Resolve-Path -LiteralPath $Manifest).Path
$model = Get-Content -Encoding UTF8 -LiteralPath $manifest -Raw | ConvertFrom-Json
$dest = (New-Item -ItemType Directory -Path "$PSScriptRoot/../local/bindings-$([guid]::NewGuid().ToString('N'))").FullName
if ($Profile) { Copy-Item -LiteralPath $Profile -Destination "$dest/profile.json" }
New-Item -ItemType File -Path "$dest/prepared" | Out-Null

function Invoke-BindingProbe([string]$Name, [string[]]$Options, [string]$Marker) {
    $log = "$dest/$Name.log"
    $arguments = @('-batchmode', '-force-d3d11', '-logFile', ('"{0}"' -f $log),
        '-stageModel', ('"{0}"' -f $manifest)) + $Options
    $process = Start-Process -FilePath $player -WindowStyle Hidden -PassThru -Wait -ArgumentList $arguments
    if ($process.ExitCode -ne 0 -or !(Select-String -LiteralPath $log -SimpleMatch $Marker -Quiet)) {
        throw "Stage3D $Name failed. See $log"
    }
    Select-String -LiteralPath $log -SimpleMatch $Marker, '[BindingProbe]' | ForEach-Object { $_.Line }
}

Invoke-BindingProbe 'snapshot' @('-stageSnapshot', ('"{0}/first.png"' -f $dest)) "[Stage3D] READY $($model.modelId) $($model.sha256)"
Invoke-BindingProbe 'motion' @('-stageMotionReplay', ('"{0}"' -f $dest), '-stageBindingProbe') '[MotionReplay] completed'
if ((Get-Item -LiteralPath "$dest/first.png").Length -eq 0 -or
    (Get-Content -LiteralPath "$dest/completed") -cne $model.sha256) { throw "Missing or mismatched output in $dest" }
Write-Output "PASS $dest"
