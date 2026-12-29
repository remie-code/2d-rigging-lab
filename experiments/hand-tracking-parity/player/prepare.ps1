param([Parameter(Mandatory)][string]$Run, [ValidatePattern('^[a-f0-9]{32}$')][string]$Sleeves)
. "$PSScriptRoot\gate.ps1"
$source = "$repo\apps\runtime-player"
$version = (Get-Content -Raw "$source\node_modules\electron\package.json" | ConvertFrom-Json).version
$archive = "electron-v$version-win32-x64.zip"
$hash = (Get-Content -Raw "$source\node_modules\electron\checksums.json" | ConvertFrom-Json).$archive
$zip = Get-ChildItem -LiteralPath "$env:LOCALAPPDATA\electron\Cache" -Recurse -File -Filter $archive |
    Where-Object { (Get-FileHash -LiteralPath $_.FullName).Hash -eq $hash } | Select-Object -First 1
if (!$zip) { throw "Missing verified $archive in Electron cache" }
$modelRun = if ($Sleeves) { $Sleeves } else { 'e1170b4b5e704def95c72008a350a429' }
$original = "$base\B\$modelRun\fingers"
Assert-GateAccess "$base\B" -Protected
Assert-GateAccess "$base\B\$modelRun"
Assert-GateAccess $original
function Copy-GateModel([string]$folder, [string]$key, [string]$digest, [int]$revision) {
    $src = "$original\$folder"
    $dst = "$job\models\$folder"
    Assert-GateAccess $src
    foreach ($item in 'avatar.bundle','model.stage3d.json') { Assert-GateAccess "$src\$item" }
    $meta = Get-Content -Raw "$src\model.stage3d.json" | ConvertFrom-Json
    if ($key -eq 'furisode') {
        $roles = @('Sleeve.L','SleeveEnd.L','Sleeve.R','SleeveEnd.R')
        if ($meta.sleeves.Count -ne 4 -or (Compare-Object $roles @($meta.sleeves.role) -CaseSensitive)) {
            throw 'Expected corrected sleeve rig'
        }
    }
    if ($meta.sha256 -ne $digest -or $meta.fingers.Count -ne 30 -or
        (Get-FileHash "$src\avatar.bundle").Hash -ne $digest) { throw 'Expected finger rig' }
    New-Item -ItemType Directory -Path $dst | Out-Null
    Copy-Item -LiteralPath "$src\model.stage3d.json","$src\avatar.bundle" -Destination $dst
    return @{kind='3d'; characterId='remie'; modelId=$key; name=$meta.displayName
             directoryPath=$dst; packageId=$meta.modelId; editedAt=$revision}
}
New-GateFolder
$models = @(
    Copy-GateModel 'remie' 'normal' '06e4373006af55d616f5fad2583c287c715a849290508161ccb7da830d28ece9' 1
    if ($Sleeves) {
        Copy-GateModel 'remie-furisode' 'furisode' '19a2b2ff893a9809820a04d23bafbf2c694444863ded37aaac038930be6971a6' 2
    }
)
$spout = "$player\native\spout2"
New-Item -ItemType Directory -Path $spout,"$slot\stage-selection","$slot\outputs","$job\temp","$job\profile" | Out-Null
[IO.Compression.ZipFile]::ExtractToDirectory($zip.FullName, "$job\electron")
Copy-Item -LiteralPath "$source\native\spout2\build.ps1","$source\native\spout2\sender.cpp" -Destination $spout
function New-Document([string]$path, $value) {
    $json = $value | ConvertTo-Json -Depth 14 -Compress
    $file = [IO.File]::Open($path,'CreateNew','Write','None')
    try {
        $bytes = [Text.Encoding]::UTF8.GetBytes($json)
        $file.Write($bytes, 0, $bytes.Length)
    } finally { $file.Dispose() }
    Assert-GateAccess $path
}
New-Document "$data\character-registry.json" @{
    version=3; revision=$models.Count; retired=@()
    characters=@(@{characterId='remie'; name='Remie'; editedAt=1})
    models=$models
}
New-Document "$slot\stage-selection\runtime-player.json" @{
    schemaVersion='runtime-player-stage-selection-v2'; selectedModelId='normal'; migration=@{state='complete'}
    recent=@(@{characterId='remie'; kind='3d'; modelId='normal'})
    framing=@{normal=@{coordinateSpace='stage-frame-center-v2'; zoomScale=1; pan=@{x=0;y=0}}}
}
New-Document "$slot\input-preferences.json" @{
    version=1; autoReceive=$false; motionMirror=$true; receivePort=49983; iphoneHost=''
}
New-Document "$slot\hand-tracking.json" @{version=1; enabled=$false; cameraId=$null}
foreach ($kind in 'spout2','browser') { New-Document "$slot\outputs\$kind.json" @{version=1; enabled=$false} }
New-Document "$player\package.json" @{name='hand-gate'; type='module'; main='out/main/main.js'; version='0.0.0'}
$env:TEMP = $env:TMP = Join-Path $job 'temp'
& "$spout\build.ps1" -SpoutRoot 'C:\workspace\remie\code\avator-player\apps\desktop\third_party\spout2'
if (!(Test-Path -LiteralPath "$spout\out\production\spout2-sender.exe")) { throw 'Missing Spout2 helper' }
Write-Output 'Isolated gate settings and local dependencies ready.'
