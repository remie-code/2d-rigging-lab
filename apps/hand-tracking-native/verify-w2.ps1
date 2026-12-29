$ErrorActionPreference = 'Stop'
$root = 'C:\workspace\remie\private\hand-tracking\product\A'
$out = Join-Path $root 'w2'
. "$PSScriptRoot/check-output.ps1"
& "$PSScriptRoot/../../experiments/hand-tracking-native/verify.ps1" -CheckOnly
$archive = "$root\..\..\B\rtmw.zip"
$model = "$out\end2end.onnx"
if ((Get-FileHash $archive).Hash -ne 'a6d08a575c9d8b8da7ce6c13e1c7341047fca35594a6d35de04b739eba51139c') {
    throw 'Unexpected archive'
}
if (!(Test-Path -LiteralPath $model)) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead($archive)
    try {
        [IO.Compression.ZipFileExtensions]::ExtractToFile($zip.GetEntry('end2end.onnx'), $model)
    } finally {
        $zip.Dispose()
    }
}
if ((Get-FileHash $model).Hash -ne '68db326c5c6f3273456f803eae0faf5440478369f2c3ee67258d2f36512e8d76') {
    throw 'Unexpected model'
}
& "$PSScriptRoot\build-w2.cmd" $out
if ($LASTEXITCODE) { throw 'Build failed' }
