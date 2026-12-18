param(
    [Parameter(Mandatory)][ValidatePattern('^w5-[a-zA-Z0-9]{6}$')][string]$Run,
    [Parameter(Mandatory)][ValidateSet('Inspect','Close','Absent')][string]$Action,
    [Parameter(Mandatory)][ValidateRange(1,2147483647)][int]$PlayerId
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new()
$root = Join-Path $PSScriptRoot "local/$Run"
$exe = Join-Path $root 'win-unpacked/Runtime Player.exe'
$profile = Join-Path $root 'data'
$name = (Get-Content -LiteralPath (Join-Path $root 'evidence/copy.json') -Raw | ConvertFrom-Json).profile
if ($name -cnotmatch '^(remie-phase3|test-[a-f0-9-]{36})$') { throw 'Unexpected slot' }
$slot = Join-Path $profile "slots/$name"
$lock = Join-Path $slot 'slot.lock'
if ($Action -eq 'Absent') {
    if (Test-Path -LiteralPath $lock) { throw 'Slot lock still present' }
    $owned = Get-CimInstance -ClassName Win32_Process -Filter "Name='Runtime Player.exe' OR Name='Stage3D.exe' OR Name='spout2-sender.exe' OR Name='UnityCrashHandler64.exe'" -Property ExecutablePath |
        Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith("$root\", [StringComparison]::OrdinalIgnoreCase) }
    if ($owned) { throw 'Test process still running' }
    return
}
$owner = Get-Content -Raw -LiteralPath $lock | ConvertFrom-Json
if ($owner.pid -ne $PlayerId -or $owner.role -ne 'trackingHost') { throw 'Not this tracking profile' }
$player = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId=$PlayerId" -Property ExecutablePath,CommandLine
if ($player.ExecutablePath -ne $exe -or !$player.CommandLine.Contains($profile) -or
    !$player.CommandLine.Contains("--profile=$name") -or !$player.CommandLine.Contains('--role=trackingHost')) {
    throw 'Not the copied Player'
}
# Enumerate the pinned process only. No foreground changes, pointer input or desktop capture.
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;

public static class LaunchControl {
    delegate bool WindowCallback(IntPtr h, IntPtr unused);
    [DllImport("user32.dll")] static extern bool EnumWindows(WindowCallback cb, IntPtr unused);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder text, int count);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder text, int count);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
    public static string Find(int pid, bool close) {
        IntPtr control = IntPtr.Zero;
        string title = null;
        int found = 0;
        EnumWindows((h,unused) => {
            if (GetWindowThreadProcessId(h, out uint owner) == 0 || owner != pid || !IsWindowVisible(h)) return true;
            var name = new StringBuilder(512);
            GetClassName(h, name, name.Capacity);
            if (name.ToString() != "Chrome_WidgetWin_1") return true;
            GetWindowText(h, name, name.Capacity);
            var text = name.ToString();
            if (text == "Runtime Player" || text.StartsWith("Runtime Player — Tracking Host")) {
                found++; control = h; title = text;
            }
            return true;
        }, IntPtr.Zero);
        if (found != 1 || GetWindowThreadProcessId(control, out uint current) == 0 || current != pid)
            throw new Exception("Expected one Control window");
        if (close && !PostMessage(control, 0x10, IntPtr.Zero, IntPtr.Zero)) throw new Exception("WM_CLOSE failed");
        return title;
    }
}
'@
$title = [LaunchControl]::Find($PlayerId, ($Action -eq 'Close'))
if ($Action -eq 'Close') { return }
$udp = @(Get-CimInstance -Namespace root/StandardCimv2 -ClassName MSFT_NetUDPEndpoint -Filter "OwningProcess=$PlayerId AND LocalPort=49983" -Property OwningProcess)
$senders = @(Get-CimInstance -ClassName Win32_Process -Filter "ParentProcessId=$PlayerId AND Name='spout2-sender.exe'" -Property ProcessId)
[ordered]@{title=$title; udp=$udp.Count; senderHelpers=$senders.Count} | ConvertTo-Json -Compress
