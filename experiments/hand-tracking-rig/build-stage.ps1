param([string]$SpoutRoot = $env:SPOUT2_ROOT, [switch]$Isolated)
. "$PSScriptRoot/private-root.ps1"
if (!$SpoutRoot) { throw 'Specify -SpoutRoot or SPOUT2_ROOT.' }
$repo = (Resolve-Path "$PSScriptRoot\..\..").Path
$app = 'apps/player-3d'
$format = 'packages/stage3d-format'
$inputs = @("$app/build.ps1", "$app/native", "$app/Unity/Assets", "$app/Unity/ProjectSettings", "$app/Unity/Packages",
            "$format/package.json", "$format/package.json.meta", "$format/Runtime", "$format/Runtime.meta")
$files = @(git -C $repo -c core.quotepath=false ls-files --cached --others --exclude-standard -- @inputs)
if ($LASTEXITCODE -ne 0 -or !$files.Count) { throw 'No build inputs' }
$copy = (New-Item -ItemType Directory -Path (Join-Path $private ([guid]::NewGuid().ToString('N')))).FullName
Write-Output "Stage build root: $copy"
foreach ($file in $files) {
    $source = Get-Item -LiteralPath "$repo/$file" -Force
    if ($source.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked source' }
    $null = [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName("$copy/$file"))
    Copy-Item -LiteralPath $source.FullName -Destination "$copy/$file"
}
Push-Location -LiteralPath $copy
try { & "$copy/$app/build.ps1" -SpoutRoot $SpoutRoot -Isolated:$Isolated } finally { Pop-Location }
$variant = if ($Isolated) { 'build-isolated' } else { 'build' }
Write-Output "Stage ready: $copy/$app/local/$variant/Stage3D.exe"
