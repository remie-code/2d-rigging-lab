param(
    [Parameter(Mandatory)][ValidateSet("Validate","Watch","KillChild","KillParent","Reap")][string]$Action,
    [Parameter(Mandatory)][ValidatePattern('^w4-fault-[a-zA-Z0-9]{6}$')][string]$Run,
    [Parameter(Mandatory)][ValidatePattern('^test-[0-9a-f-]{36}$')][string]$SlotName,
    [ValidateRange(1,2147483647)][int]$ParentId,
    [ValidateRange(1,2147483647)][int]$ChildId
)
$ErrorActionPreference = "Stop"
$runDir = Join-Path $PSScriptRoot "local/$Run"
$slot = Join-Path $runDir "data/slots/$SlotName"
$player = Join-Path $runDir "without-3d/Runtime Player.exe"
$runtime = Join-Path $runDir "without-3d/resources/stage3d/Stage3D.exe"
$helper = Join-Path $runDir "without-3d/resources/spout2/spout2-sender.exe"
$log = Join-Path $slot "stage3d.log"
if (!(Test-Path -LiteralPath $slot -PathType Container) -or !(Test-Path -LiteralPath $player -PathType Leaf)) {
    throw "Expected a disposable copy of Player and its private slot"
}
if ($Action -eq "Validate") {
    @{ player = $player; runtime = $runtime; log = $log } | ConvertTo-Json -Compress
    return
}
if (!$ParentId) { throw "Missing Player PID" }

function Find-StageChild {
    $children = @(Get-CimInstance -ClassName Win32_Process -Filter "ParentProcessId=$ParentId AND Name='Stage3D.exe'" -Property ProcessId,ExecutablePath,CommandLine)
    if (!$children.Count) { return }
    if ($children.Count -ne 1 -or $children[0].ExecutablePath -ne $runtime -or
        !$children[0].CommandLine.Contains($log) -or $children[0].CommandLine -cnotmatch ' -stageSession [0-9a-f]{32}$') {
        throw "Unexpected Stage child"
    }
    return $children[0].ProcessId
}

function Open-VerifiedProcess([int]$ProcessId, [string]$ExpectedPath) {
    $instance = [Diagnostics.Process]::GetProcessById($ProcessId)
    # Keep the OS handle for the same process through verification, kill and wait.
    $null = $instance.Handle
    if ($instance.MainModule.FileName -ne $ExpectedPath) { throw "Process path changed" }
    return $instance
}

function Find-LiveInspector {
    $agents = @(Get-CimInstance -ClassName Win32_Process -Filter "ParentProcessId=$ParentId AND Name='spout2-sender.exe'" -Property ProcessId,ExecutablePath,CommandLine |
        Where-Object { $_.CommandLine -cmatch ' inspect-live ' })
    if (!$agents.Count) { return }
    if ($agents.Count -ne 1 -or $agents[0].ExecutablePath -ne $helper -or
        !$agents[0].CommandLine.EndsWith(" inspect-live RiggingLab-Stage-$SlotName")) {
        throw "Unexpected live inspector"
    }
    return $agents[0].ProcessId
}

$owner = $child = $inspector = $null
try {
    if ($Action -ne "Reap") {
        $lock = Get-Content -LiteralPath (Join-Path $slot "slot.lock") -Raw | ConvertFrom-Json
        $owner = Open-VerifiedProcess $ParentId $player
        $process = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId=$ParentId" -Property ExecutablePath,CommandLine
        if ($lock.pid -ne $ParentId -or $lock.role -ne "trackingHost" -or $process.ExecutablePath -ne $player -or
            !$process.CommandLine.Contains("--profile=$SlotName") -or !$process.CommandLine.Contains("--role=trackingHost")) {
            throw "Unexpected Player owner"
        }
    }
    if ($Action -eq "Watch") {
        if (Find-StageChild) { throw "Previous child still running" }
        New-Item -ItemType File -Path (Join-Path $runDir "watching") | Out-Null
        $end = [DateTime]::UtcNow.AddSeconds(15)
        do {
            $found = Find-StageChild
            if ($found) { @{ child = $found } | ConvertTo-Json -Compress; return }
            Start-Sleep -Milliseconds 40
        } while ([DateTime]::UtcNow -lt $end)
        throw "Did not see a new Stage child"
    }
    $found = Find-StageChild
    $live = Find-LiveInspector
    if ($live) {
        $inspector = Open-VerifiedProcess $live $helper
        if ((Find-LiveInspector) -ne $inspector.Id) { throw "Inspector ownership changed" }
    }
    if ($Action -eq "Reap") {
        $cleanup = $false
        if ($found) {
            $child = Open-VerifiedProcess $found $runtime
            if (!$child.WaitForExit(5000)) { $child.Kill($false); $cleanup = $true }
            if (!$child.WaitForExit(3000)) { throw "Owned orphan still running" }
        }
        if ($inspector -and !$inspector.WaitForExit(5000)) {
            $inspector.Kill($false)
            $cleanup = $true
            if (!$inspector.WaitForExit(3000)) { throw "Owned inspector still running" }
        }
        @{ cleanup = $cleanup; orphan = $found; inspector = $live } | ConvertTo-Json -Compress
        return
    }
    if (!$found -or ($Action -ne "Reap" -and $ChildId -ne $found)) { throw "Child PID mismatch" }
    $child = Open-VerifiedProcess $found $runtime
    if ((Find-StageChild) -ne $child.Id) { throw "Child ownership changed" }
    $timer = [Diagnostics.Stopwatch]::StartNew()
    if ($Action -eq "KillParent") {
        # Deliberately terminate the main process alone. Never kill a process tree.
        $owner.Kill($false)
        if (!$owner.WaitForExit(5000)) { throw "Player still running" }
    } elseif ($Action -eq "KillChild") {
        $child.Kill($false)
    }
    $cleanup = !$child.WaitForExit(10000)
    if ($cleanup) {
        $child.Kill($false)
        if (!$child.WaitForExit(5000)) { throw "Owned orphan still running" }
    }
    $outcome = @{ child = $found; parent = $ParentId; childExit = $child.ExitCode; elapsedMs = $timer.ElapsedMilliseconds; cleanup = $cleanup }
    if ($Action -eq "KillParent") { $outcome.parentExit = $owner.ExitCode }
    if ($inspector) {
        if (!$inspector.WaitForExit(10000)) { throw "Inspector did not exit after fault" }
        $outcome.inspector = $live
        $outcome.inspectorExit = $inspector.ExitCode
    }
    $outcome | ConvertTo-Json -Compress
} finally {
    if ($owner) { $owner.Dispose() }
    if ($child) { $child.Dispose() }
    if ($inspector) { $inspector.Dispose() }
}
