param(
    [Parameter(Mandatory)][string]$Work,
    [string]$Motions,
    [string]$Unity = 'C:/Program Files/Unity/Hub/Editor/2022.3.22f1/Editor/Unity.exe'
)
$ErrorActionPreference = 'Stop'
$work = (Resolve-Path $Work).Path
$repo = (Resolve-Path "$PSScriptRoot/../../../..").Path
if (!$Motions) { $Motions = "$repo/apps/runtime-player/assets/stage3d-motions" }
$root = (Resolve-Path $Motions).Path
$editor = "$work/Unity/Assets/Editor"
if (!(Test-Path "$editor/LibraryFilm.cs")) { throw 'Prepare the W5 library project first' }
$takes = Get-Content -Encoding UTF8 -Raw "$work/takes.json" | ConvertFrom-Json
if ($takes.Count -ne 52) { throw 'Expected 52 catalogue entries' }
foreach ($take in $takes) {
    $id = $take.clipId
    if (!(Test-Path -LiteralPath "$root/speech/$id.json")) { throw "Missing clip $id" }
}
$source = "$repo/apps/player-3d/Unity/Assets/Stage"
$dest = "$editor/Product"
New-Item -ItemType Directory -Path $dest -Force | Out-Null
Copy-Item "$PSScriptRoot/../capture/Product.asmdef","$PSScriptRoot/LibraryRunner.cs" $dest
Copy-Item "$PSScriptRoot/LibraryCapture.cs" $editor
$files = @(Get-ChildItem "$source/Input","$source/Motion" -Recurse -File -Filter '*.cs' |
    Where-Object { $_.Directory.Name -ne 'Replay' })
$files += Get-Item "$source/Runtime/StageAutonomous.cs"
foreach ($file in $files) {
    $text = "#define STAGE_HOST`n" + [IO.File]::ReadAllText($file.FullName)
    [IO.File]::WriteAllText("$dest/$($file.Name)",$text,[Text.UTF8Encoding]::new($false))
}
$log = "$work/capture-library.log"
$arguments = @('-batchmode','-force-d3d11','-buildTarget','Win64','-projectPath',('"{0}/Unity"' -f $work),
    '-executeMethod','Act34.CaptureLibrary','-logFile',('"{0}"' -f $log),'-motionRoot',('"{0}"' -f $root))
$process = Start-Process -FilePath $Unity -ArgumentList $arguments -PassThru -WindowStyle Hidden
$process.WaitForExit()
if ($process.ExitCode) { throw "Unity returned $($process.ExitCode), see $log" }
foreach ($take in $takes) {
    $folder = '{0}/frames/{1:D2}/product' -f $work, $take.id
    if (!(Test-Path -LiteralPath "$folder/done")) { throw "Missing output $folder" }
}
