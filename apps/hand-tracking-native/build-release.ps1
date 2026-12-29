#requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$OutputRoot,
    [Parameter(Mandatory)][string]$OrtPackage,
    [Parameter(Mandatory)][string]$DmlPackage
)
$ErrorActionPreference = 'Stop'
if (![IO.Path]::IsPathFullyQualified($OutputRoot)) { throw 'Specify an absolute output path' }
$base = [IO.Path]::GetFullPath($OutputRoot)
if (Test-Path -LiteralPath $base) { throw 'OutputRoot must be new' }
$packages = @(
    @{ Name = 'ort'; File = $OrtPackage; Hash = '29F9872D786236B79AA83F94482F3A17C14297E4833768D6D0ED4883EE732E60' },
    @{ Name = 'dml'; File = $DmlPackage; Hash = '4E7CB7DDCE8CF837A7A75DC029209B520CA0101470FCDF275C1F49736A3615B9' }
)
foreach ($package in $packages) {
    if ((Get-FileHash -LiteralPath $package.File -Algorithm SHA256).Hash -ne $package.Hash) {
        throw "Unexpected $($package.Name) package"
    }
}
New-Item -ItemType Directory -Path $base | Out-Null
$build = Join-Path $base 'build'
New-Item -ItemType Directory -Path $build | Out-Null
foreach ($package in $packages) {
    $snapshot = Join-Path $build "$($package.Name).zip"
    Copy-Item -LiteralPath $package.File -Destination $snapshot
    if ((Get-FileHash -LiteralPath $snapshot -Algorithm SHA256).Hash -ne $package.Hash) {
        throw "Changed $($package.Name) package"
    }
    [IO.Compression.ZipFile]::ExtractToDirectory($snapshot, (Join-Path $build $package.Name))
}
& "$PSScriptRoot\build-release.cmd" $build
if ($LASTEXITCODE) { throw 'Native x64 build failed' }

# Stage only explicit runtime files. Test helpers, models, SDKs and debug DLLs stay out.
$stage = Join-Path $base 'release\hand-tracking'
$ort = 'ort\runtimes\win-x64\native'
$files = [ordered]@{
    'rtmw-camera.exe' = 'rtmw-camera.exe'
    'onnxruntime.dll' = "$ort\onnxruntime.dll"
    'onnxruntime_providers_shared.dll' = "$ort\onnxruntime_providers_shared.dll"
    'DirectML.dll' = 'dml\bin\x64-win\DirectML.dll'
    'notices\onnxruntime\LICENSE' = 'ort\LICENSE'
    'notices\onnxruntime\ThirdPartyNotices.txt' = 'ort\ThirdPartyNotices.txt'
    'notices\onnxruntime\Privacy.md' = 'ort\Privacy.md'
    'notices\directml\LICENSE.txt' = 'dml\LICENSE.txt'
    'notices\directml\LICENSE-CODE.txt' = 'dml\LICENSE-CODE.txt'
    'notices\directml\ThirdPartyNotices.txt' = 'dml\ThirdPartyNotices.txt'
}
foreach ($file in $files.GetEnumerator()) {
    $from = Join-Path $build $file.Value
    $to = Join-Path $stage $file.Key
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($to)) | Out-Null
    [IO.File]::Copy($from, $to, $false)
    if ((Get-FileHash -LiteralPath $from).Hash -ne (Get-FileHash -LiteralPath $to).Hash) {
        throw "Changed file $($file.Key)"
    }
}
& "$PSScriptRoot\test-release.ps1" -Stage $stage
Write-Host "Verified hand runtime in $stage"
