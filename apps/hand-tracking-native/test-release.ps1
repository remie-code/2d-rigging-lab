#requires -Version 7.0
param([Parameter(Mandatory)][string]$Stage)
$ErrorActionPreference = 'Stop'
$dir = Get-Item -LiteralPath $Stage -Force
if (!$dir.PSIsContainer -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'Invalid runtime directory'
}
$hashes = Get-Content -Raw -LiteralPath "$PSScriptRoot\release-sha256.json" | ConvertFrom-Json -AsHashtable
$files = Get-ChildItem -LiteralPath $dir.FullName -Force -Recurse
if ($files.Attributes.Where({ $_ -band [IO.FileAttributes]::ReparsePoint }).Count) {
    throw 'Linked runtime entry'
}
$paths = @($files | ForEach-Object { [IO.Path]::GetRelativePath($dir.FullName, $_.FullName).Replace('\','/') })
$expected = @('rtmw-camera.exe', 'notices', 'notices/onnxruntime', 'notices/directml') + @($hashes.Keys)
if (Compare-Object -CaseSensitive $expected $paths) { throw 'Unexpected runtime contents' }
foreach ($entry in $hashes.GetEnumerator()) {
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $dir.FullName $entry.Key)).Hash -ne $entry.Value) {
        throw "Changed runtime dependency $($entry.Key)"
    }
}
# Test the staged executable without developer paths, model, SDK, Python or Node.
$info = [Diagnostics.ProcessStartInfo]::new()
$info.FileName = Join-Path $dir.FullName 'rtmw-camera.exe'
$info.WorkingDirectory = $dir.FullName
$info.UseShellExecute = $false
$info.CreateNoWindow = $true
$info.RedirectStandardOutput = $true
$info.RedirectStandardError = $true
$info.StandardOutputEncoding = [Text.UTF8Encoding]::new($false, $true)
$info.Environment.Clear()
$info.Environment['SystemRoot'] = $env:SystemRoot
$info.Environment['WINDIR'] = $env:SystemRoot
$info.Environment['PATH'] = "$env:SystemRoot\System32;$env:SystemRoot"
$info.ArgumentList.Add('--list')
$process = [Diagnostics.Process]::Start($info)
try {
    $stdout = $process.StandardOutput.ReadToEndAsync()
    $stderr = $process.StandardError.ReadToEndAsync()
    if (!$process.WaitForExit(10000)) {
        $process.Kill()
        throw 'Enumeration stalled'
    }
    if ($process.ExitCode -ne 0 -or $stderr.Result.Length -ne 0) { throw 'Enumeration failed' }
    try {
        $devices = ConvertFrom-Json -InputObject $stdout.Result -NoEnumerate
    } catch { throw 'Invalid enumeration JSON' }
    if ($devices -isnot [array]) { throw 'Missing device list' }
    foreach ($device in $devices) {
        if (!$device.id -or !$device.name) { throw 'Missing device metadata' }
    }
} finally {
    $process.Dispose()
}
Write-Host 'Runtime files, notices and camera enumeration passed'
