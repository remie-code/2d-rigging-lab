[CmdletBinding(DefaultParameterSetName = "Build")]
param(
    [Parameter(ParameterSetName = "Prepare", Mandatory)] [switch]$PrepareOnly,
    [Parameter(ParameterSetName = "Build")] [string]$Model,
    [Parameter(ParameterSetName = "Build")] [string]$SpoutRoot = $env:SPOUT2_ROOT,
    [Parameter(ParameterSetName = "Build")] [switch]$Isolated
)
$ErrorActionPreference = "Stop"
$root = (Resolve-Path -LiteralPath "$PSScriptRoot\..\..\..").Path
$app = "apps/player-3d"
$format = "packages/stage3d-format"
$inputs = @("$app/build.ps1", "$app/native", "$app/Unity/Assets", "$app/Unity/ProjectSettings", "$app/Unity/Packages",
            "$format/package.json", "$format/package.json.meta", "$format/Runtime", "$format/Runtime.meta")
# Include work in progress, but never copy Library, previous builds or ignored files.
$files = @(git -C $root -c core.quotepath=false ls-files --cached --others --exclude-standard -- @inputs)
if ($LASTEXITCODE -ne 0 -or !$files.Count) { throw "Could not enumerate clean build inputs" }
$scratch = "tmp/c3-" + [Guid]::NewGuid().ToString("N").Substring(0, 8)
git -C $root check-ignore -q -- "$scratch/"
if ($LASTEXITCODE -ne 0) { throw "Expected an ignored scratch directory" }
if ((Test-Path -LiteralPath "$root/tmp") -and
    ((Get-Item -LiteralPath "$root/tmp").Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw "Expected a local tmp directory"
}
$copy = (New-Item -ItemType Directory -Path "$root/$scratch").FullName
Write-Output "Clean build directory: $copy"
foreach ($file in $files) {
    if ($file -match 'liltoon|stage3d-exporter|\.(prefab|fbx|blend|obj|vrm|gltf|glb|mat|bundle|stage3d\.json|png|jpg|psd|tga)(\.meta)?$' -or
        ($file -like "$app/Unity/Assets/*.asset*")) {
        throw "Unexpected authoring asset: $file"
    }
    $source = Get-Item -LiteralPath "$root/$file" -Force
    if ($source.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Linked input: $file" }
    $null = [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName("$copy/$file"))
    Copy-Item -LiteralPath $source.FullName -Destination "$copy/$file"
}

# Require folder metas as well as file metas before Unity can generate any.
$project = "$copy/$app/Unity"
foreach ($entry in Get-ChildItem -LiteralPath "$project/Assets", "$copy/$format" -Recurse) {
    if ($entry.Name -notlike "*.meta" -and !(Test-Path -LiteralPath "$($entry.FullName).meta" -PathType Leaf)) {
        throw "Missing source .meta for $($entry.FullName)"
    }
}
$deps = (Get-Content -LiteralPath "$project/Packages/manifest.json" -Raw | ConvertFrom-Json).dependencies
if ($deps.'com.rigginglab.stage3d-format' -ne "file:../../../../$format" -or
    ($deps.PSObject.Properties | Where-Object {
        $_.Name -match 'liltoon|stage3d-exporter' -or
        ($_.Value -like "file:*" -and $_.Name -ne "com.rigginglab.stage3d-format")
    })) { throw "Unexpected player package dependencies" }
Write-Output "Checked $($files.Count) source files"
if ($PrepareOnly) { return }

Push-Location -LiteralPath $copy
try { & "$copy/$app/build.ps1" -SpoutRoot $SpoutRoot -Isolated:$Isolated } finally { Pop-Location }
$local = "$copy/$app/local"
$build = if ($Isolated) { "build-isolated" } else { "build" }
$exe = "$local/$build/Stage3D.exe"
$reader = [IO.BinaryReader]::new([IO.File]::OpenRead($exe))
try {
    $reader.BaseStream.Position = 0x3c
    $reader.BaseStream.Position = $reader.ReadUInt32()
    if ($reader.ReadUInt32() -ne 0x4550 -or $reader.ReadUInt16() -ne 0x8664) { throw "Expected AMD64 PE: $exe" }
} finally { $reader.Dispose() }
Write-Output "Win64 clean build passed: $exe"
if (!$Model) { return }

# Optional smoke test. Keep the external model outside the clean project.
$manifest = (Get-Item -LiteralPath $Model).FullName
$info = [IO.File]::ReadAllText($manifest) | ConvertFrom-Json
$log = "$local/snapshot.log"
$png = "$local/snapshot.png"
$player = Start-Process -FilePath $exe -WindowStyle Hidden -PassThru -ArgumentList @(
    "-force-d3d11", "-stageModel", ('"{0}"' -f $manifest), "-stageFrame", "1620,1080,1280",
    "-batchmode", "-stageSnapshot", ('"{0}"' -f $png), "-logFile", ('"{0}"' -f $log)
)
$null = $player.Handle
if (!$player.WaitForExit(60000)) {
    $player.Kill()
    throw "Snapshot timed out. See $log"
}
$ready = "[Stage3D] READY $($info.modelId) $($info.sha256) 1080x1280"
if ($player.ExitCode -ne 0 -or !(Select-String -LiteralPath $log -SimpleMatch $ready -Quiet)) {
    throw "Expected $ready. See $log"
}
Add-Type -AssemblyName System.Drawing
$image = [Drawing.Image]::FromFile($png)
try {
    if ($image.Width -ne 1080 -or $image.Height -ne 1280) { throw "Unexpected snapshot dimensions: $png" }
} finally { $image.Dispose() }
Write-Output "External model smoke test passed: $png"
