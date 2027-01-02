#Requires -Version 7.0
param(
    [Parameter(Mandatory)][string]$SourceRoot,
    [Parameter(Mandatory)][string]$Reference,
    [Parameter(Mandatory)][string]$Destination,
    [Parameter(Mandatory)][hashtable]$Profiles,
    [switch]$LegsOnly,
    [string]$Editor = 'C:\Program Files\Unity\Hub\Editor\2022.3.22f1\Editor\Unity.exe'
)
$ErrorActionPreference = 'Stop'
$tool = "$PSScriptRoot\add-bindings.ps1"
function Get-PairHashes([string]$Root) {
    foreach ($name in ($Profiles.Keys | Sort-Object)) {
        foreach ($file in 'model.stage3d.json','avatar.bundle') {
            (Get-FileHash -LiteralPath "$Root\$name\$file").Hash
        }
    }
}
function Confirm-Rejection([string]$Source, [string]$Target, [string]$Message) {
    try {
        & $tool -SourceRoot $Source -Destination $Target -Profiles $Profiles -Editor $Editor -LegsOnly:$LegsOnly
    } catch {
        if ($_.Exception.Message -cne $Message) { throw }
        return
    }
    throw "Unexpected success: $Message"
}

$before = (Get-PairHashes $SourceRoot) -join ','
$expected = (Get-PairHashes $Reference) -join ','
& $tool -SourceRoot $SourceRoot -Destination $Destination -Profiles $Profiles -Editor $Editor -LegsOnly:$LegsOnly
$repeat = "$Destination\models"
if ((Get-PairHashes $repeat) -join ',' -cne $expected) { throw 'Non-reproducible output' }
Confirm-Rejection $SourceRoot $Destination 'Destination must not exist'
Confirm-Rejection $repeat "$Destination\again" 'Already extended'
foreach ($suffix in '/', '\', '//', '\\', '/\\/') {
    Confirm-Rejection ($repeat + $suffix) "$repeat\nested" 'Destination must be outside the source tree'
}
Confirm-Rejection ([IO.Path]::GetPathRoot($repeat)) "$repeat\nested" 'Destination must be outside the source tree'
if (Test-Path -LiteralPath "$repeat\nested") { throw 'Output created in source' }
if ((Test-Path -LiteralPath "$Destination\again") -or
    ((Get-PairHashes $SourceRoot) -join ',') -cne $before -or
    ((Get-PairHashes $repeat) -join ',') -cne $expected) { throw 'Unexpected write' }
'PASS: repeatable package pairs, nested output, drive root, existing output and extended source rejected, original inputs unchanged.'
