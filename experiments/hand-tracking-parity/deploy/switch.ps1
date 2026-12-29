#requires -Version 7.2
param(
    [Parameter(Mandatory)][ValidateSet('Prepare','Apply','Restore','Check')][string]$Action,
    [Parameter(Mandatory)][string]$Run,
    [ValidatePattern('^[a-f0-9]{32}$')][string]$Pack,
    [ValidatePattern('^[a-fA-F0-9]{64}$')][string]$ExpectedPlan
)
. "$PSScriptRoot\..\player\gate.ps1"
Set-StrictMode -Version Latest
$original = 'C:\workspace\remie\code\ai-native-live2d-editor\apps\runtime-player\dist\win-unpacked'
$roaming = [Environment]::GetFolderPath('ApplicationData')
$settings = "$roaming\@private-2d-rigging-lab\runtime-player"
$costumes = 'C:\workspace\remie\codex\astra-3d-modeling\output\avatar-player-model'
$stable = 'C:\Users\remie\AppData\Local\Remie\RuntimePlayer-Hand\v1'
$shortcut = "$roaming\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar\Runtime Player.lnk"
$names = @('remie','remie-furisode')
$live = [ordered]@{
    app = $original
    remie = "$costumes\remie\model.stage3d.json"
    'remie-furisode' = "$costumes\remie-furisode\model.stage3d.json"
    weights = "$settings\hand-tracking"
}
$backup = "$job\before"
$planPath = "$job\plan.json"
function Assert-PathChain([string]$Path) {
    $node = Get-Item -LiteralPath $Path -Force
    while ($node) {
        if ($node.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Link not allowed: $Path" }
        if ($node -is [IO.DirectoryInfo]) { $node = $node.Parent } else { $node = $node.Directory }
    }
}
function Assert-Idle {
    if ($roaming -ne 'C:\Users\remie\AppData\Roaming' -or !(Get-Process -Name explorer -ErrorAction SilentlyContinue)) {
        throw 'Run outside the development sandbox in the signed-in Windows session'
    }
    $busy = @(Get-Process | Where-Object { $_.ProcessName -in 'Runtime Player','Stage3D','rtmw-camera','spout2-sender','electron' })
    if ($busy.Count) { throw "Stop the Player and helpers first. PIDs: $($busy.Id -join ',')" }
}
function Assert-Shortcut {
    Assert-PathChain $shortcut
    $link = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut)
    if ($link.TargetPath -ne "$original\Runtime Player.exe" -or $link.Arguments -ne '') { throw 'Taskbar shortcut changed' }
}
function Get-Digest([string]$Path) {
    (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash
}
# Include empty directories. Never follow reparse points or skip inaccessible entries.
function Get-Stamp([string]$Path, [switch]$SkipWeights) {
    Assert-PathChain $Path
    if ([IO.File]::Exists($Path)) { return Get-Digest $Path }
    $pending = [Collections.Generic.Stack[string]]::new()
    $rows = [Collections.Generic.List[string]]::new()
    $pending.Push($Path)
    while ($pending.Count) {
        foreach ($item in ([IO.DirectoryInfo]::new($pending.Pop())).GetFileSystemInfos()) {
            if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Unexpected link: $($item.FullName)" }
            $rel = [IO.Path]::GetRelativePath($Path,$item.FullName)
            if ($SkipWeights -and $rel -eq 'hand-tracking') { continue }
            if ($item.Attributes -band [IO.FileAttributes]::Directory) {
                $rows.Add("D $rel")
                $pending.Push($item.FullName)
            } else {
                $rows.Add("F $(Get-Digest $item.FullName) $rel")
            }
        }
    }
    $rows.Sort([StringComparer]::Ordinal)
    [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes(($rows -join [char]10))))
}
function Assert-Stamp([string]$Path,[string]$Stamp) {
    if ((Get-Stamp $Path) -cne $Stamp) { throw "Changed or incomplete: $Path" }
}
function Copy-Fresh([string]$From,[string]$To,[string]$Stamp) {
    if (Test-Path -LiteralPath $To) { throw "Expected unused path: $To" }
    Copy-Item -LiteralPath $From -Destination $To -Force -Recurse
    Assert-Stamp $To $Stamp
}
function New-PrivateFolder([string]$Path) {
    if (Test-Path -LiteralPath $Path) { throw 'Use a new destination' }
    $security = [IO.FileSystemAclExtensions]::GetAccessControl([IO.DirectoryInfo]::new($private))
    [IO.FileSystemAclExtensions]::Create([IO.DirectoryInfo]::new($Path),$security)
    Assert-GateAccess $Path -Protected
}
function Assert-Settings($Plan) {
    if ((Get-Stamp $settings -SkipWeights) -cne $Plan.settings) { throw 'Profile data changed' }
    Assert-Stamp $shortcut $Plan.shortcut
    foreach ($key in $names) { Assert-Stamp "$costumes\$key\avatar.bundle" $Plan.bundles[$key] }
}
function Assert-New($Locations,$Plan) {
    foreach ($key in $Locations.Keys) { Assert-Stamp $Locations[$key] $Plan.after[$key] }
    Assert-GateAccess $Locations.weights -Protected
    Assert-GateAccess "$($Locations.weights)\end2end.onnx"
}
function Assert-Original($Locations,$Plan) {
    if (Test-Path -LiteralPath $Locations.weights) { throw 'Refusing to replace existing hand-tracking data' }
    foreach ($key in $Plan.before.Keys) { Assert-Stamp $Locations[$key] $Plan.before[$key] }
}
function New-Stage([string]$Root,$Plan) {
    New-PrivateFolder $Root
    foreach ($part in 'next','retired','returned') { New-PrivateFolder "$Root\$part" }
    foreach ($key in $Plan.after.Keys) {
        $from = $Plan.sources[$key]
        Assert-Stamp $from $Plan.after[$key]
        if ($key -eq 'weights') {
            New-PrivateFolder "$Root\next\weights"
            [IO.File]::Copy("$from\end2end.onnx","$Root\next\weights\end2end.onnx")
        } else {
            Copy-Fresh $from "$Root\next\$key" $Plan.after[$key]
        }
        Assert-Stamp "$Root\next\$key" $Plan.after[$key]
    }
}
# Directory moves stay on C: and never replace an existing directory.
# Publish the executable last, so it cannot start against a partial migration.
function Restore-Player([string]$Root,$Locations,$Plan) {
    Assert-Idle
    Assert-PathChain $Root
    foreach ($part in 'retired','returned') { Assert-GateAccess "$Root\$part" -Protected }
    foreach ($key in $Locations.Keys) {
        $current = $Locations[$key]
        Assert-PathChain (Split-Path -Parent $current)
        if ($key -eq 'weights') {
            if (Test-Path -LiteralPath $current) { Assert-Stamp $current $Plan.after[$key] }
        } elseif (Test-Path -LiteralPath "$Root\retired\$key") {
            Assert-Stamp "$Root\retired\$key" $Plan.before[$key]
            if (Test-Path -LiteralPath $current) { Assert-Stamp $current $Plan.after[$key] }
            elseif ($key -ne 'app') { throw 'Metadata missing, inspect backup' }
        } else {
            Assert-Stamp $current $Plan.before[$key]
        }
    }
    if (!(Test-Path -LiteralPath "$Root\retired\app")) { Assert-Original $Locations $Plan; return }
    if (Test-Path -LiteralPath $Locations.app) { [IO.Directory]::Move($Locations.app,"$Root\returned\app") }
    if (Test-Path -LiteralPath $Locations.weights) { [IO.Directory]::Move($Locations.weights,"$Root\returned\weights") }
    foreach ($key in $names) {
        if (Test-Path -LiteralPath "$Root\retired\$key") {
            [IO.File]::Replace("$Root\retired\$key",$Locations[$key],"$Root\returned\$key")
        }
    }
    [IO.Directory]::Move("$Root\retired\app",$Locations.app)
    Assert-Original $Locations $Plan
}
function Install-Player([string]$Root,$Locations,$Plan,[switch]$TestInterruption) {
    Assert-Original $Locations $Plan
    foreach ($key in $Locations.Keys) { Assert-Stamp "$Root\next\$key" $Plan.after[$key] }
    Assert-GateAccess "$Root\next\weights" -Protected
    Assert-Idle
    [IO.Directory]::Move($Locations.app,"$Root\retired\app")
    try {
        foreach ($key in $names) {
            [IO.File]::Replace("$Root\next\$key",$Locations[$key],"$Root\retired\$key")
            if ($TestInterruption) { throw 'Simulated interruption' }
        }
        [IO.Directory]::Move("$Root\next\weights",$Locations.weights)
        [IO.Directory]::Move("$Root\next\app",$Locations.app)
        Assert-New $Locations $Plan
        Assert-Settings $Plan
    } catch {
        Restore-Player $Root $Locations $Plan
        throw
    }
}

Assert-Shortcut
Assert-Idle
Assert-PathChain $settings
Assert-PathChain $costumes
if ($Action -eq 'Prepare') {
    if (!$Pack -or $Run -eq $Pack) { throw 'Specify a separate, finished integration build ID' }
    if (Test-Path -LiteralPath $live.weights) { throw 'Hand data already exists' }
    New-GateFolder
    New-PrivateFolder $backup
    $source = [ordered]@{
        app = "$private\$Pack\win-unpacked"
        remie = "$stable\models\remie\model.stage3d.json"
        'remie-furisode' = "$stable\models\remie-furisode\model.stage3d.json"
        weights = "$stable\data\hand-tracking"
    }
    foreach ($path in $source.Values) { Assert-PathChain $path }
    Assert-GateAccess "$private\$Pack" -Protected
    Assert-GateAccess $source.weights
    Assert-GateAccess "$($source.weights)\end2end.onnx"
    if (@(Get-ChildItem -LiteralPath $source.weights -Force).Count -ne 1) { throw 'Unexpected contents in weight directory' }
    Assert-Stamp "$($source.weights)\end2end.onnx" '68DB326C5C6F3273456F803EAE0FAF5440478369F2C3EE67258D2F36512E8D76'
    & node "$PSScriptRoot\verify-models.mjs" $settings $costumes "$stable\models"
    if ($LASTEXITCODE) { throw 'Current models or registration changed' }
    $camSha = Get-Digest "$base\A\w5\release\hand-tracking\rtmw-camera.exe"
    & node "$PSScriptRoot\..\release\verify.mjs" $source.app $camSha
    if ($LASTEXITCODE) { throw 'Candidate pack verification failed' }
    $plan = [ordered]@{
        run = $Run; pack = $Pack; sources = $source; before = @{}; after = @{}; bundles = @{}
        settings = Get-Stamp $settings; shortcut = Get-Stamp $shortcut
    }
    foreach ($key in $names) { $plan.bundles[$key] = Get-Stamp "$costumes\$key\avatar.bundle" }
    foreach ($key in $live.Keys) {
        $plan.after[$key] = Get-Stamp $source[$key]
        if ($key -ne 'weights') {
            $plan.before[$key] = Get-Stamp $live[$key]
            Copy-Fresh $live[$key] "$backup\$key" $plan.before[$key]
        }
    }
    Copy-Fresh $settings "$backup\settings" $plan.settings
    Copy-Fresh $shortcut "$backup\Runtime Player.lnk" $plan.shortcut
    Assert-GateAccess "$backup\settings\character-registry.json"
    New-PrivateFolder "$job\lab"
    $test = [ordered]@{}
    foreach ($key in $live.Keys) {
        $test[$key] = "$job\lab\$key"
        if ($key -ne 'weights') { Copy-Fresh "$backup\$key" $test[$key] $plan.before[$key] }
    }
    New-Stage "$job\interrupted" $plan
    try {
        Install-Player "$job\interrupted" $test $plan -TestInterruption
        throw 'Failure simulation did not run'
    } catch {
        if ($_.Exception.Message -ne 'Simulated interruption') { throw }
    }
    Assert-Original $test $plan
    # All replacement and rollback operations are rehearsed on the private copy.
    New-Stage "$job\rehearsal" $plan
    Install-Player "$job\rehearsal" $test $plan
    Restore-Player "$job\rehearsal" $test $plan
    Assert-Original $test $plan
    New-Stage "$job\deployment" $plan
    Assert-Original $live $plan
    Assert-Settings $plan
    $plan | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $planPath -Encoding utf8NoBOM
    Assert-GateAccess $planPath
    Write-Output "Rehearsal and rollback verified. No changes to live targets. Run $Run Plan $(Get-Digest $planPath)"
    return
}
Assert-GateAccess $job -Protected
Assert-GateAccess $planPath
if (!$ExpectedPlan) { throw 'Pass the digest from the reviewed preparation' }
Assert-Stamp $planPath $ExpectedPlan.ToUpperInvariant()
$plan = Get-Content -LiteralPath $planPath -Raw | ConvertFrom-Json -AsHashtable
if ($plan.run -cne $Run) { throw 'Different rehearsal plan' }
$target = "$job\deployment"
Assert-GateAccess $target -Protected
switch ($Action) {
    'Apply' {
        Assert-Settings $plan
        foreach ($key in $plan.before.Keys) { Assert-Stamp "$backup\$key" $plan.before[$key] }
        Assert-Stamp "$backup\settings" $plan.settings
        foreach ($part in 'next','retired','returned') { Assert-GateAccess "$target\$part" -Protected }
        Install-Player $target $live $plan
        Write-Output 'Installed. Baseline settings, both bundles and the taskbar shortcut are unchanged.'
    }
    'Check' {
        Assert-New $live $plan
        Assert-Settings $plan
        Write-Output 'Verified installed files and baseline settings.'
    }
    'Restore' {
        Restore-Player $target $live $plan
        Write-Output 'Original application and manifests restored. Profile data was not reset.'
    }
}
