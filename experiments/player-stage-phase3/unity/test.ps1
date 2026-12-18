$ErrorActionPreference = "Stop"
$local = Join-Path $PSScriptRoot "local"
function Invoke-BundleProbe([string]$Manifest, [string]$LogPath, [int]$ExpectedExit) {
    $started = [DateTime]::UtcNow
    $player = Start-Process -WindowStyle Hidden -FilePath "$local\build\BundleProof.exe" -PassThru -ArgumentList @(
        "-batchmode", "-force-d3d11", "-stageModel", ('"{0}"' -f $Manifest), "-logFile", ('"{0}"' -f $LogPath)
    )
    $null = $player.Handle
    if (!$player.WaitForExit(60000)) {
        $player.Kill()
        throw "Probe timed out. See $LogPath"
    }
    Select-String -LiteralPath $LogPath -SimpleMatch "[Proof]"
    if ($player.ExitCode -ne $ExpectedExit -or (Get-Item -LiteralPath $LogPath).LastWriteTimeUtc -lt $started) {
        throw "Unexpected probe exit $($player.ExitCode) or stale log. See $LogPath"
    }
}

$manifest = "$local\model\model.stage3d.json"
$negative = "$local\model\invalid-$([Guid]::NewGuid()).json"
$negativeLog = "$local\bad-hash.log"
$info = [IO.File]::ReadAllText($manifest) | ConvertFrom-Json
$info.sha256 = "0" * 64
try {
    [IO.File]::WriteAllText($negative, ($info | ConvertTo-Json), [Text.UTF8Encoding]::new($false))
    Invoke-BundleProbe $negative $negativeLog 1
    if (!(Select-String -LiteralPath $negativeLog -SimpleMatch "Bundle hash mismatch" -Quiet) -or
        (Select-String -LiteralPath $negativeLog -Pattern "\[Proof\] (LOADED|PASS)" -Quiet)) {
        throw "Expected rejection before load. See $negativeLog"
    }
} finally {
    if (Test-Path -LiteralPath $negative) { Remove-Item -LiteralPath $negative }
}

$log = "$local\probe.log"
$started = [DateTime]::UtcNow
Invoke-BundleProbe $manifest $log 0
if (Select-String -LiteralPath $log -Pattern "Exception|Shader error|unsupported|FAILED" -Quiet) {
    throw "Probe failed. See $log"
}
foreach ($file in @("evidence\rest.png", "evidence\head.png", "evidence\face.png", "evidence\restored.png")) {
    if ((Get-Item -LiteralPath "$local\$file").LastWriteTimeUtc -lt $started) { throw "Stale evidence $file" }
}
python "$PSScriptRoot\check.py"
if ($LASTEXITCODE -ne 0) { throw "Evidence check failed" }
