param(
    [Parameter(Mandatory)][string]$Work,
    [Parameter(Mandatory)][ValidateSet('legacy','product')][string]$Pass,
    [string]$Motions,
    [ValidatePattern('^chin-[a-zA-Z0-9_-]+$')][string]$ChinTake,
    [switch]$Preview,
    [string]$Unity = 'C:/Program Files/Unity/Hub/Editor/2022.3.22f1/Editor/Unity.exe'
)
$ErrorActionPreference = 'Stop'
$work = (Resolve-Path $Work).Path
$editor = "$work/Unity/Assets/Editor"
if (!(Test-Path "$editor/AudienceFilm.cs")) { throw 'Prepare the W4 author project first' }
if ($Preview -and !$ChinTake) { throw 'Use -ChinTake for a preview' }
if ($ChinTake -and ($Pass -ne 'product' -or (Test-Path "$work/frames/game-0/$ChinTake"))) {
    throw 'Use a new name with -Pass product -ChinTake chin-...'
}
$log = "$work/capture-$Pass.log"
if ($ChinTake) { $log = "$work/capture-$ChinTake.log" }
Copy-Item "$PSScriptRoot/Legacy.cs" $editor
if ($Pass -eq 'legacy') {
    python -X utf8 "$PSScriptRoot/prepare_gaze.py" $work
    if ($LASTEXITCODE) { throw 'Cannot reproduce the archived gaze tracks' }
    $entry = 'Act34.LegacyCinema'
} else {
    $entry = 'Act34.ProductCinema'
    $repo = (Resolve-Path "$PSScriptRoot/../../../..").Path
    if (!$Motions) { $Motions = "$repo/apps/runtime-player/assets/stage3d-motions" }
    $root = (Resolve-Path $Motions).Path
    foreach ($name in 'game-0','game-1','game-2','continuous') {
        if (!(Test-Path "$work/inputs/$name.json")) { throw "Missing input $name" }
    }
    $source = "$repo/apps/player-3d/Unity/Assets/Stage"
    $dest = "$editor/Product"
    New-Item -ItemType Directory -Path $dest -Force | Out-Null
    Copy-Item "$PSScriptRoot/../capture/Product.asmdef","$PSScriptRoot/NeutralRunner.cs" $dest
    Copy-Item "$PSScriptRoot/Neutral.cs" $editor
    $files = @(Get-ChildItem "$source/Input","$source/Motion" -Recurse -File -Filter '*.cs' |
        Where-Object { $_.Directory.Name -ne 'Replay' })
    $files += Get-Item "$source/Runtime/StageAutonomous.cs"
    foreach ($file in $files) {
        $text = "#define STAGE_HOST`n" + [IO.File]::ReadAllText($file.FullName)
        [IO.File]::WriteAllText("$dest/$($file.Name)",$text,[Text.UTF8Encoding]::new($false))
    }
}
$arguments = @('-batchmode','-force-d3d11','-buildTarget','Win64','-projectPath',('"{0}/Unity"' -f $work),
    '-executeMethod',$entry,'-logFile',('"{0}"' -f $log))
if ($Pass -eq 'product') { $arguments += @('-motionRoot',('"{0}"' -f $root)) }
if ($ChinTake) { $arguments += @('-chinTake',$ChinTake) }
if ($Preview) { $arguments += '-chinPreview' }
$process = Start-Process -FilePath $Unity -ArgumentList $arguments -PassThru -WindowStyle Hidden
$process.WaitForExit()
if ($process.ExitCode) { throw "Unity returned $($process.ExitCode), see $log" }
