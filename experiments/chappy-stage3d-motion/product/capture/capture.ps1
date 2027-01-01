param(
    [Parameter(Mandatory)][string]$Work,
    [Parameter(Mandatory)][ValidateSet('legacy','product')][string]$Pass,
    [ValidateSet('think-e3','turn-think','lean-startle','wry','rise-e3','release-e3','third')][string]$Scenario,
    [string]$Motions,
    [string]$Unity = 'C:/Program Files/Unity/Hub/Editor/2022.3.22f1/Editor/Unity.exe'
)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path "$PSScriptRoot/../../../..").Path
$work = (Resolve-Path $Work).Path
$editor = "$work/Unity/Assets/Editor"
foreach ($item in "$editor/Links.cs","$editor/ExpressionResponse.cs","$work/model.stage3d.json",$Unity) {
    if (!(Test-Path -LiteralPath $item -PathType Leaf)) { throw "Missing input $item" }
}
$log = "$work/capture-$Pass-$Scenario.log"
$arguments = @('-batchmode','-force-d3d11','-buildTarget','Win64','-projectPath',('"{0}/Unity"' -f $work),
    '-executeMethod','Act34.CaptureW3','-logFile',('"{0}"' -f $log),'-capturePass',$Pass)
if ($Scenario) { $arguments += @('-captureCase',$Scenario) }
Copy-Item "$PSScriptRoot/Capture.cs" $editor
New-Item -ItemType Directory -Path "$work/take47" -Force | Out-Null
Copy-Item "$PSScriptRoot/../../take47/lips.txt" "$work/take47/"
if ($Pass -eq 'product') {
    if (!$Motions) { $Motions = "$repo/apps/runtime-player/assets/stage3d-motions" }
    $root = (Resolve-Path $Motions).Path
    $arguments += @('-motionRoot',('"{0}"' -f $root))
    $source = "$repo/apps/player-3d/Unity/Assets/Stage"
    $dest = "$editor/Product"
    New-Item -ItemType Directory -Path $dest -Force | Out-Null
    Copy-Item "$PSScriptRoot/Product.asmdef","$PSScriptRoot/ProductRunner.cs" $dest
    Copy-Item "$PSScriptRoot/ProductCapture.cs" $editor
    Copy-Item "$PSScriptRoot/../../catalog/takes.json" "$work/"
    # Keep internal production types together, isolated from the old expression drivers.
    $files = @(Get-ChildItem "$source/Input","$source/Motion" -Recurse -File -Filter '*.cs' |
        Where-Object { $_.Directory.Name -ne 'Replay' })
    $files += Get-Item "$source/Runtime/StageAutonomous.cs"
    foreach ($file in $files) {
        $text = "#define STAGE_HOST`n" + [IO.File]::ReadAllText($file.FullName)
        [IO.File]::WriteAllText("$dest/$($file.Name)",$text,[Text.UTF8Encoding]::new($false))
    }
}
$process = Start-Process -FilePath $Unity -ArgumentList $arguments -PassThru -WindowStyle Hidden
$process.WaitForExit()
if ($process.ExitCode) { throw "Unity returned $($process.ExitCode), see $log" }
if (!(Select-String -LiteralPath $log -SimpleMatch 'CAPTURE DONE' -Quiet)) {
    Write-Warning "No new capture. Check existing done files and $log"
}
