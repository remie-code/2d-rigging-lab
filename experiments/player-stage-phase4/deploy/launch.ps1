# W3/W4, pwsh -NoProfile -File launch.ps1 <action>. Only Open* invokes the
# verified pin. No UI input, forced shutdown, debug flags or settings writes.
# OpenPartner -> Partner -Picker <id@ticks> -> OpenTracking -Partner <id@ticks>
# -> Both2D -Partner ... -Picker ... -> Both3D/Both2D -Partner ... -Tracking ...
# -> Partner -Partner ... -> Idle. Role selection/quit occur in the Player UI.
param(
    [ValidateSet('Idle','OpenPartner','Partner','OpenTracking','Both2D','Both3D')]
    [string]$Action = 'Idle',
    [string]$Partner, [string]$Tracking, [string]$Picker,
    [switch]$CheckChannel
)
$ErrorActionPreference = 'Stop'
$appDir = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../apps/runtime-player/dist/win-unpacked'))
$playerExe = Join-Path $appDir 'Runtime Player.exe'

function Assert-LaunchCondition($Value, [string]$Name) {
    if (-not $Value) { throw [InvalidOperationException]::new("guard:$Name") }
}

function Get-LaunchIdentity($Item) {
    "$($Item.ProcessId)@$($Item.CreationDate.ToUniversalTime().Ticks)"
}

function Confirm-IdleChannel($Connections, $OwnerId) {
    # A closed loopback connection may briefly outlive its process. Report
    # these separately and still reject every other non-listening socket.
    $retired = @($Connections | Where-Object {
        $_.State -eq 'TimeWait' -and $_.LocalAddress -eq '127.0.0.1' -and $_.RemoteAddress -eq '127.0.0.1'
    })
    $listeners = @($Connections | Where-Object {
        $_.State -eq 'Listen' -and $_.LocalAddress -eq '127.0.0.1' -and $_.OwningProcess -eq $OwnerId
    })
    Assert-LaunchCondition ($OwnerId -gt 0 -and $listeners.Count -eq 1 -and
        $Connections.Count -eq 1 + $retired.Count) 'channel'
    return $retired.Count
}

function Confirm-LaunchPin($Pin) {
    $pinHash = (Get-FileHash -LiteralPath $Pin).Hash.ToLowerInvariant()
    $entry = '[["Runtime Player.lnk",' + (Get-Item -LiteralPath $Pin).Length + ',"' + $pinHash + '"]]'
    $tree = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($entry)))
    Assert-LaunchCondition ($tree -eq '22414415c34b5dacf3d281ea315d82e0770f883e6ea3864c2afbace1fd1a7a8a') 'pin'
    $link = (New-Object -ComObject WScript.Shell).CreateShortcut($Pin)
    Assert-LaunchCondition ($link.TargetPath -eq $playerExe -and $link.Arguments -ceq '' -and
        $link.WorkingDirectory -eq $appDir) 'target'
    Assert-LaunchCondition ((Get-FileHash -LiteralPath $playerExe).Hash -eq
        'a21a3c9cacdaf0efe242e61bcf961e57a985a2f26cf956a7e8651e2f2e77fdc7') 'exe'
    Assert-LaunchCondition ((Get-FileHash -LiteralPath (Join-Path $appDir 'resources/app.asar')).Hash -eq
        '6524fa0a764788d75bf9a589b7d5e09baf8749cfd834f7fd0a9f7c0c0ca407e0') 'asar'
}

function Confirm-LaunchState($Processes, $Locks, $Phase, $Previous, $FromPicker) {
    $expected = switch ($Phase) {
        'Both2D' { 2 }
        'Both3D' { 2 }
        'Partner' { 1 }
        'OpenTracking' { 1 }
        default { 0 }
    }
    $roles = @('autonomousHost','trackingHost')
    $result = [ordered]@{ phase = $Phase }
    $owners = @()
    $exePattern = '^"?' + [regex]::Escape($playerExe) + '"?'
    $players = @($Processes | Where-Object Name -eq 'Runtime Player.exe')
    foreach ($item in $players) {
        Assert-LaunchCondition ($item.ExecutablePath -eq $playerExe -and $item.CommandLine) 'player'
    }
    $roots = @($players | Where-Object CommandLine -NotMatch '\s--type=')
    Assert-LaunchCondition ($roots.Count -eq $expected -and $Locks.Count -eq $expected) 'count'
    Assert-LaunchCondition (-not $FromPicker -or $Phase -in 'Partner','Both2D') 'unexpected-picker'
    foreach ($index in 0,1) {
        $role = $roles[$index]
        if ($index -ge $expected) {
            Assert-LaunchCondition (-not $Previous[$role]) 'unused-identity'
            continue
        }
        $owner = $Locks[$role]
        $root = @($roots | Where-Object ProcessId -eq $owner.pid)
        Assert-LaunchCondition ($root.Count -eq 1 -and $owner.role -ceq $role -and
            $root[0].CommandLine -cmatch ($exePattern + '\s+--role=' + $role + '\s*$')) 'role'
        $identity = Get-LaunchIdentity $root[0]
        if ($FromPicker -and $index -eq $expected - 1) {
            Assert-LaunchCondition (-not $Previous[$role] -and $FromPicker -match '^([1-9]\d*)@(\d{18})$' -and
                [int]$Matches[1] -notin $players.ProcessId -and
                [long]$Matches[2] -lt $root[0].CreationDate.ToUniversalTime().Ticks) 'picker-handoff'
        } else {
            Assert-LaunchCondition ($Previous[$role] -ceq $identity) 'identity'
        }
        $owners += $owner.pid
        $result[$role] = $identity
    }
    foreach ($item in $players) {
        Assert-LaunchCondition ($item.ProcessId -in $owners -or $item.ParentProcessId -in $owners) 'child'
    }
    # During 3D, Unity sends and RuntimeSpout2 keeps the texture under
    # inspection. The same helper executable sends only in 2D.
    $helpers = @($Processes | Where-Object Name -eq 'spout2-sender.exe')
    $unity = @($Processes | Where-Object Name -eq 'Stage3D.exe')
    Assert-LaunchCondition ($helpers.Count -eq [int]($expected -eq 2) -and
        $unity.Count -eq [int]($Phase -eq 'Both3D')) 'sender-count'
    if ($helpers.Count) {
        $helperExe = Join-Path $appDir 'resources/spout2/spout2-sender.exe'
        $argsPattern = if ($unity.Count) { 'inspect-live RiggingLab-Stage-tracking-default' }
            else { 'send RiggingLab-Stage-tracking-default 1080 1280' }
        Assert-LaunchCondition ($helpers[0].ParentProcessId -eq $owners[1] -and
            $helpers[0].ExecutablePath -eq $helperExe -and
            $helpers[0].CommandLine -cmatch ('^"?' + [regex]::Escape($helperExe) + '"?\s+' + $argsPattern + '\s*$')) 'sender'
        $result.sender = $helpers[0].ProcessId
    }
    if ($unity.Count) {
        Assert-LaunchCondition ($unity[0].ParentProcessId -eq $owners[1] -and
            $unity[0].ExecutablePath -eq (Join-Path $appDir 'resources/stage3d/Stage3D.exe')) 'unity'
        $result.inspector = $helpers[0].ProcessId
        $result.sender = $unity[0].ProcessId
    }
    return $result
}

if ($MyInvocation.InvocationName -eq '.') { return } # Load pure checks for synthetic tests.
try {
    $pin = Join-Path $env:APPDATA 'Microsoft/Internet Explorer/Quick Launch/User Pinned/TaskBar/Runtime Player.lnk'
    $slots = Join-Path $env:APPDATA '@private-2d-rigging-lab/runtime-player/slots'
    $opening = $Action -in 'OpenPartner','OpenTracking'
    if ($opening) { Confirm-LaunchPin $pin }
    $locks = @{}
    foreach ($name in 'autonomous','tracking') {
        $path = Join-Path $slots "$name-default/slot.lock"
        if (Test-Path -LiteralPath $path) {
            $locks["${name}Host"] = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json
        }
    }
    $processes = @(Get-CimInstance -ClassName Win32_Process -Property Name,ProcessId,ParentProcessId,CreationDate,ExecutablePath,CommandLine)
    Assert-LaunchCondition ($PID -in $processes.ProcessId) 'inventory'
    $conflicts = @($processes | Where-Object {
        $_.Name -in 'obs.exe','obs32.exe','obs64.exe','electron.exe','spout2-sender-isolated.exe' -or
        ($_.Name -eq 'node.exe' -and (-not $_.CommandLine -or $_.CommandLine -match '(^|[\\/\s"])cockpit\.mjs([\s"]|$)'))
    })
    Assert-LaunchCondition ($conflicts.Count -eq 0) 'conflict'
    $previous = @{ autonomousHost = $Partner; trackingHost = $Tracking }
    $report = Confirm-LaunchState $processes $locks $Action $previous $Picker
    if ($CheckChannel) {
        $config = Get-Content -LiteralPath (Join-Path $slots 'autonomous-default/channel/channel-config.json') -Raw | ConvertFrom-Json
        $connections = @(Get-NetTCPConnection -LocalPort $config.preferredPort)
        $report.timeWait = Confirm-IdleChannel $connections $locks.autonomousHost.pid
        $report.channel = 'listening-only'
    }
    if ($opening) {
        $launched = Start-Process -FilePath $pin -WorkingDirectory $appDir -PassThru
        $dialog = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId=$($launched.Id)"
        Assert-LaunchCondition ($dialog.ExecutablePath -eq $playerExe -and
            $dialog.CommandLine -match ('^"?' + [regex]::Escape($playerExe) + '"?\s*$')) 'picker'
        $report.picker = Get-LaunchIdentity $dialog
    }
    $report | ConvertTo-Json -Compress
} catch {
    $reason = if ($_.Exception.Message -cmatch '^guard:[a-z-]+$') { $_.Exception.Message } else { "line-$($_.InvocationInfo.ScriptLineNumber)" }
    [Console]::Error.WriteLine("Launch check stopped ($reason). Inspect before any retry.")
    exit 1
}
