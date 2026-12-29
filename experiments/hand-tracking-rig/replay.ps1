param(
    [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{32}$')][string]$Model,
    [ValidatePattern('^[a-f0-9]{32}$')][string]$Run,
    [switch]$FirstPair,
    [switch]$Furisode
)
. "$PSScriptRoot/private-root.ps1"
if ($FirstPair -and !$Run) { throw 'FirstPair requires Run' }
if ($Furisode -and (!$Run -or $FirstPair)) { throw 'Furisode requires a full B reference run' }
function Assert-LocalInput([string]$Path) {
    $item = Get-Item -LiteralPath $Path -Force
    while ($item) {
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked replay input' }
        if ($item.PSIsContainer) { $item = $item.Parent } else { $item = $item.Directory }
    }
}
$project = (New-Item -ItemType Directory -Path (Join-Path $private ([guid]::NewGuid().ToString('N')))).FullName
Write-Output "Replay project: $project"
$repo = (Resolve-Path "$PSScriptRoot\..\..").Path
$stage = "$repo\apps\player-3d\Unity\Assets\Stage"
$editor = "$project\Assets\Editor"
New-Item -ItemType Directory -Path $editor,"$project\Packages","$project\ProjectSettings" | Out-Null
$package = "$private\$Model\Packages\com.unity.nuget.newtonsoft-json"
Assert-LocalInput $package
Copy-Item -LiteralPath $package -Destination "$project\Packages" -Recurse
Copy-Item -LiteralPath "$PSScriptRoot\HandReplay.cs", "$PSScriptRoot\HandTests.cs",
    "$stage\Input\StageInputFrame.cs", "$stage\Input\StageHandInbox.cs",
    "$stage\Contract\StageManifest.cs", "$stage\Runtime\StageAvatar.cs" -Destination $editor
Get-ChildItem -LiteralPath "$stage\Motion", "$repo\packages\stage3d-format\Runtime" -Recurse -Filter '*.cs' |
    Where-Object { $_.Directory.Name -ne 'Replay' } | Copy-Item -Destination $editor
Copy-Item -LiteralPath "$repo\discussion\runtime-player\architecture\hand-observation-v1.json" -Destination "$project\sample.json"
$modelName = if ($Furisode) { 'remie-furisode' } else { 'remie' }
foreach ($variant in 'legacy','fingers') {
    $dir = New-Item -ItemType Directory -Path "$project\$variant"
    foreach ($file in 'avatar.bundle','model.stage3d.json') {
        $source = "$private\$Model\$variant\$modelName\$file"
        Assert-LocalInput $source
        Copy-Item -LiteralPath $source -Destination $dir.FullName
    }
}
$graphics = '-nographics'
if ($Run) {
    $graphics = '-force-d3d11'
    if ($Furisode) { New-Item -ItemType File -Path "$project\furisode" | Out-Null }
    if ($FirstPair) { New-Item -ItemType File -Path "$project\first-pair" | Out-Null }
    foreach ($segment in 'talk','raise','wave','gestures','both','touch','return','free') {
        $source = "$private\..\D\$Run\$segment\right.jsonl"
        if ($Furisode) { $source = "$private\$Run\$segment\right.jsonl" }
        Assert-LocalInput $source
        $dir = New-Item -ItemType Directory -Path "$project\$segment"
        Copy-Item -LiteralPath $source -Destination $dir.FullName
    }
}
'{"dependencies":{"com.unity.modules.imageconversion":"1.0.0","com.unity.modules.assetbundle":"1.0.0","com.unity.modules.animation":"1.0.0","com.unity.modules.jsonserialize":"1.0.0"}}' |
    Set-Content -Encoding ASCII "$project\Packages\manifest.json"
'm_EditorVersion: 2022.3.22f1' | Set-Content -Encoding ASCII "$project\ProjectSettings\ProjectVersion.txt"
$unity = 'C:\Program Files\Unity\Hub\Editor\2022.3.22f1\Editor\Unity.exe'
$process = Start-Process -WindowStyle Hidden -PassThru -Wait -FilePath $unity -WorkingDirectory $project -ArgumentList @(
    '-batchmode', $graphics, '-quit', '-projectPath', $project,
    '-logFile', "$project\replay.log", '-executeMethod', 'HandReplay.Run'
)
if ($process.ExitCode -ne 0 -or !(Test-Path "$project\done")) { throw "Replay failed. See $project\replay.log" }
Get-Content "$project\done"
node "$PSScriptRoot\compare-targets.mjs" $project
if ($LASTEXITCODE) { throw 'Target comparison failed' }
