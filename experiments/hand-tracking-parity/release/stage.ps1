param([Parameter(Mandatory)][string]$Run,
      [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{32}$')][string]$Stage,
      [Parameter(Mandatory)][string]$SpoutRoot)
. "$PSScriptRoot\..\player\gate.ps1"
$source = "$base\B\$Stage\apps\player-3d\local\build"
$target = "$repo\apps\player-3d\local\build"
$spout = "$repo\apps\runtime-player\native\spout2"
Assert-GateAccess "$base\B" -Protected
Assert-GateAccess $source
Assert-GateAccess "$source\Stage3D.exe"
foreach ($path in $target,"$spout\out\production","$spout\out\obj-production","$repo\apps\runtime-player\out") {
    if (Test-Path -LiteralPath $path) { throw "Use a clean dedicated checkout: $path exists" }
}
foreach ($item in Get-ChildItem -LiteralPath $source -Force -Recurse) {
    if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        $item.Name -match '\.(bundle|onnx|stage3d\.json)$') { throw 'Unsafe Stage3D resource' }
}
if (Test-Path -LiteralPath (Split-Path -Parent $target)) { Assert-Plain (Split-Path -Parent $target) }
New-GateFolder
New-Item -ItemType Directory -Path "$job\temp" | Out-Null
$env:TEMP = $env:TMP = "$job\temp"
New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
Copy-Item -LiteralPath $source -Destination $target -Recurse
& "$spout\build.ps1" -SpoutRoot $SpoutRoot
if (!(Test-Path -LiteralPath "$spout\out\production\spout2-sender.exe")) { throw 'Missing production helper' }
Write-Output 'Stage3D and sender staged in dedicated checkout.'
