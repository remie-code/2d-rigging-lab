#requires -Version 7.0
# Optional, offline GPU smoke test. Accept only the pinned public JPEG.
param(
    [Parameter(Mandatory)][string]$OutputRoot,
    [Parameter(Mandatory)][string]$Model,
    [Parameter(Mandatory)][string]$PublicImage
)
$ErrorActionPreference = 'Stop'
$build = Join-Path $OutputRoot 'build'
$stage = Join-Path $OutputRoot 'release\hand-tracking'
$smoke = Join-Path $build 'smoke'
if ((Get-FileHash -LiteralPath $PublicImage).Hash -ne '70cbeb38e198c9862202e0979c21a99b40ca980d3e7b250176c85b1636a40f12') {
    throw 'Expected the pinned public woman_hands.jpg'
}
if ((Get-FileHash -LiteralPath $Model).Hash -ne '68db326c5c6f3273456f803eae0faf5440478369f2c3ee67258d2f36512e8d76') {
    throw 'Unexpected model'
}
& "$PSScriptRoot\test-release.ps1" -Stage $stage
[IO.Directory]::CreateDirectory($smoke) | Out-Null
& "$PSScriptRoot\build-smoke.cmd" $build
if ($LASTEXITCODE) { throw 'Smoke build failed' }
foreach ($name in @('DirectML.dll','onnxruntime.dll','onnxruntime_providers_shared.dll')) {
    Copy-Item -LiteralPath (Join-Path $stage $name) -Destination $smoke
}
Add-Type -AssemblyName System.Drawing
$image = [Drawing.Bitmap]::new($PublicImage)
try {
    $w = $image.Width
    $h = $image.Height
    $rgb = [byte[]]::new($w * $h * 3)
    $index = 0
    for ($y = 0; $y -lt $h; $y++) {
        for ($x = 0; $x -lt $w; $x++) {
            $pixel = $image.GetPixel($x, $y)
            $rgb[$index++] = $pixel.R
            $rgb[$index++] = $pixel.G
            $rgb[$index++] = $pixel.B
        }
    }
} finally { $image.Dispose() }
$info = [Diagnostics.ProcessStartInfo]::new()
$info.FileName = Join-Path $smoke 'trial.exe'
$info.WorkingDirectory = $smoke
$info.UseShellExecute = $false
$info.CreateNoWindow = $true
$info.RedirectStandardInput = $true
$info.RedirectStandardOutput = $true
$info.RedirectStandardError = $true
$info.Environment['PATH'] = "$env:SystemRoot\System32;$env:SystemRoot"
$info.ArgumentList.Add((Get-Item -LiteralPath $Model).FullName)
$child = [Diagnostics.Process]::Start($info)
try {
    $stdout = $child.StandardOutput.ReadToEndAsync()
    $stderr = $child.StandardError.ReadToEndAsync()
    $payload = [IO.MemoryStream]::new()
    $writer = [IO.BinaryWriter]::new($payload)
    $writer.Write([uint64]1)
    $writer.Write([uint64]0)
    $writer.Write([uint32]$w)
    $writer.Write([uint32]$h)
    $writer.Write($rgb)
    $writer.Flush()
    $payload.Position = 0
    $send = $payload.CopyToAsync($child.StandardInput.BaseStream)
    if (!$send.Wait(30000)) { $child.Kill(); throw 'Input timed out' }
    $child.StandardInput.Close()
    $writer.Close()
    if (!$child.WaitForExit(30000)) { $child.Kill(); throw 'Inference timed out' }
    if ($child.ExitCode -ne 0 -or $stderr.Result.Length) { throw 'Inference failed' }
    $obs = ConvertFrom-Json -InputObject $stdout.Result
    if ($obs.seq -ne 1 -or $obs.version -ne 1 -or $obs.width -ne $w -or $obs.height -ne $h) {
        throw 'Unexpected observation'
    }
    foreach ($side in $obs.left, $obs.right) {
        if ($side.held -or $side.hand.Count -ne 21 -or $side.hand -contains $null) {
            throw 'Expected both hands in public fixture'
        }
    }
} finally {
    if (!$child.HasExited) { $child.Kill() }
    $child.Dispose()
}
Write-Host 'DirectML inference from release objects passed'
