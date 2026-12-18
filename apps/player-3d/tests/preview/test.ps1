$ErrorActionPreference = "Stop"
Add-Type -Path "$PSScriptRoot/Window.cs"
function Assert-Rejected([scriptblock]$Check, [string]$Reason) {
    try { & $Check }
    catch {
        if ($_.Exception.GetBaseException().Message -notlike "*$Reason*") { throw }
        return
    }
    throw "Expected rejection: $Reason"
}
$info = @("RiggingLab", "Stage3D-isolated")
$keys = "RiggingLabPhase2SenderList`0RiggingLabPhase2Active`0"
[PreviewWindow]::VerifyIsolation($info, [Text.Encoding]::ASCII.GetBytes($keys))
Assert-Rejected { [PreviewWindow]::VerifyIsolation(@("RiggingLab", "Stage3D"), [byte[]]@()) } "isolated Unity product"
foreach ($bytes in @("SpoutSenderNames`0ActiveSenderName`0", "$keys`0ActiveSenderName`0", "RiggingLabPhase2Active`0")) {
    Assert-Rejected { [PreviewWindow]::VerifyIsolation($info, [Text.Encoding]::ASCII.GetBytes($bytes)) } "isolated plugin"
}
$session = [Guid]::NewGuid().ToString("N")
$exe = 'C:\example path\Stage3D.exe'
$line = '"{0}" -stagePort 12345 -stageSession {1}' -f $exe, $session
if (![PreviewWindow]::MatchesSession($line, $session)) { throw "Valid session rejected" }
foreach ($invalid in @("$line-x", "$line -stageSession $session", "$line -stageSession", $exe)) {
    if ([PreviewWindow]::MatchesSession($invalid, $session)) { throw "Wrong session accepted" }
}
# Query only this script's own process. The wrong path prevents any window lookup.
$process = [Diagnostics.Process]::GetCurrentProcess()
try {
    if ([PreviewWindow]::MatchesProcess($process.Handle, $session)) { throw "Unexpected test process session" }
    Assert-Rejected { [PreviewWindow]::Run($PID, $exe, $session, "Inspect", 0, 0, 0, 0, 0) } "Wrong executable"
} finally { $process.Dispose() }
# A monitor to the left or above the primary monitor has negative screen coordinates.
foreach ($point in @(@(-1920, 345), @(1200, -1080), @(-32768, -32768), @(32767, 32767))) {
    $packed = [PreviewWindow]::Pack($point[0], $point[1]).ToInt32()
    $raw = [BitConverter]::GetBytes($packed)
    if ([BitConverter]::ToInt16($raw, 0) -ne $point[0] -or [BitConverter]::ToInt16($raw, 2) -ne $point[1]) {
        throw "Signed screen coordinates did not round trip"
    }
}
Assert-Rejected { [PreviewWindow]::Pack(-32769, 0) } "coordinate overflow"
Assert-Rejected { [PreviewWindow]::Pack(0, 32768) } "coordinate overflow"
Write-Output "PASS isolated product, plugin keys, exact session, pinned process, signed screen coordinates"
node --test "$PSScriptRoot/expect.test.mjs"
if ($LASTEXITCODE -ne 0) { throw "Preview view tests failed" }
