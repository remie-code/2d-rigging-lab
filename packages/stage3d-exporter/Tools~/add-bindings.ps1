#Requires -Version 7.0
param(
    [Parameter(Mandatory)][string]$SourceRoot,
    [Parameter(Mandatory)][string]$Destination,
    [Parameter(Mandatory)][hashtable]$Profiles,
    [switch]$LegsOnly,
    [string]$Editor = 'C:\Program Files\Unity\Hub\Editor\2022.3.22f1\Editor\Unity.exe'
)
$ErrorActionPreference = 'Stop'

function Assert-OrdinaryPath([string]$Path) {
    $item = Get-Item -Force -LiteralPath $Path
    while ($item) {
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Linked path: $Path" }
        if ($item.PSIsContainer) { $item = $item.Parent } else { $item = $item.Directory }
    }
}

$SourceRoot = [IO.Path]::GetFullPath((Get-Item -LiteralPath $SourceRoot).FullName)
$Destination = [IO.Path]::TrimEndingDirectorySeparator([IO.Path]::GetFullPath($Destination, $PWD.Path))
if (Test-Path -LiteralPath $Destination) { throw 'Destination must not exist' }
Assert-OrdinaryPath (Split-Path -Parent $Destination)
$relative = [IO.Path]::GetRelativePath($SourceRoot, $Destination)
if (![IO.Path]::IsPathRooted($relative) -and $relative -ne '..' -and !$relative.StartsWith('..\')) {
    throw 'Destination must be outside the source tree'
}
if (!$Profiles.Count) { throw 'No model profiles' }
$packages = (Resolve-Path "$PSScriptRoot\..\..").Path
foreach ($name in $Profiles.Keys) {
    if ($name -cnotmatch '^[A-Za-z0-9][A-Za-z0-9._-]*$' -or $name.EndsWith('.') -or
        $Profiles[$name] -isnot [hashtable]) { throw 'Invalid profile' }
    foreach ($file in 'model.stage3d.json','avatar.bundle') {
        Assert-OrdinaryPath "$SourceRoot\$name\$file"
    }
    $model = Get-Content -Raw -Encoding utf8 "$SourceRoot\$name\model.stage3d.json" | ConvertFrom-Json -AsHashtable
    if ($LegsOnly) {
        if ($model.motion.version -ne 1) { throw 'Expected version 1 motion' }
        if ($model.bones.role -cmatch '^(LowerLeg|Foot)\.[LR]$') { throw 'Already extended' }
    } elseif ($model.ContainsKey('fingers') -or $model.ContainsKey('sleeves')) { throw 'Already extended' }
    if ((Get-FileHash -LiteralPath "$SourceRoot\$name\avatar.bundle").Hash -ne $model.sha256) {
        throw 'Source bundle mismatch'
    }
}
$root = (New-Item -ItemType Directory -Path $Destination).FullName
$project = "$root\project"
New-Item -ItemType Directory -Path "$project\Assets\Editor","$project\ProjectSettings","$project\Packages" | Out-Null
foreach ($name in $Profiles.Keys) {
    $inputDir = (New-Item -ItemType Directory -Path "$project\inputs\$name").FullName
    Copy-Item -LiteralPath "$SourceRoot\$name\model.stage3d.json","$SourceRoot\$name\avatar.bundle" -Destination $inputDir
    $lines = foreach ($item in $Profiles[$name].GetEnumerator()) {
        if ($item.Key -match '[\t\r\n]' -or $item.Value -match '[\t\r\n]') { throw 'Invalid mapping' }
        "$($item.Key)`t$($item.Value)"
    }
    Set-Content -Encoding utf8NoBOM -LiteralPath "$inputDir\roles.tsv" -Value $lines
}
foreach ($package in 'stage3d-format','stage3d-exporter') {
    $dest = (New-Item -ItemType Directory -Path "$project\Packages\com.rigginglab.$package").FullName
    $folder = if ($package -eq 'stage3d-format') { 'Runtime' } else { 'Editor' }
    Copy-Item -LiteralPath "$packages\$package\package.json","$packages\$package\$folder" -Recurse -Destination $dest
}
Copy-Item -LiteralPath "$PSScriptRoot\AddBindings.cs" -Destination "$project\Assets\Editor"
'{"dependencies":{"com.unity.nuget.newtonsoft-json":"3.2.1","com.unity.modules.animation":"1.0.0","com.unity.modules.assetbundle":"1.0.0","com.unity.modules.jsonserialize":"1.0.0"}}' |
    Set-Content -Encoding ASCII "$project\Packages\manifest.json"
'm_EditorVersion: 2022.3.22f1' | Set-Content -Encoding ASCII "$project\ProjectSettings\ProjectVersion.txt"
$method = if ($LegsOnly) { 'AddBindings.AddLegs' } else { 'AddBindings.Run' }
$process = Start-Process -FilePath $Editor -WindowStyle Hidden -WorkingDirectory $project -PassThru -ArgumentList @(
    '-batchmode', '-nographics', '-quit', '-buildTarget', 'Win64', '-projectPath', ('"{0}"' -f $project),
    '-logFile', ('"{0}\export.log"' -f $root), '-executeMethod', $method
)
$process.WaitForExit()
if ($process.ExitCode -ne 0 -or !(Select-String -LiteralPath "$root\export.log" -SimpleMatch '[Stage3D] Exported verified bindings' -Quiet)) {
    throw "Export failed. See $root\export.log"
}
foreach ($name in $Profiles.Keys) {
    $inputDir = "$SourceRoot\$name"
    $out = "$project\models\$name"
    $model = Get-Content -Raw -Encoding utf8 "$out\model.stage3d.json" | ConvertFrom-Json
    $original = Get-Content -Raw -Encoding utf8 "$inputDir\model.stage3d.json" | ConvertFrom-Json
    if ($original.modelId -cne $model.modelId -or $original.sha256 -cne $model.sha256 -or
        (Get-FileHash -LiteralPath "$inputDir\avatar.bundle").Hash -ne $model.sha256 -or
        (Get-FileHash -LiteralPath "$out\avatar.bundle").Hash -ne $model.sha256) { throw 'Package mismatch' }
}
[IO.Directory]::Move("$project\models", "$root\models")
Write-Output "$root\models"
