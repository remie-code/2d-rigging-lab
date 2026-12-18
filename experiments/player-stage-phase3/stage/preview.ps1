param(
    [Parameter(Mandatory)][int]$ProcessId,
    [Parameter(Mandatory)][ValidateSet("close", "visible")][string]$Action
)
$ErrorActionPreference = "Stop"
Add-Type -Name Window -Namespace StageProbe -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.CharSet.Unicode)]
public static extern int GetClassName(IntPtr window, System.Text.StringBuilder text, int length);
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
'@
$path = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot "../../../apps/player-3d/local/build-isolated/Stage3D.exe"))
$child = [Diagnostics.Process]::GetProcessById($ProcessId)
try {
    # Pin the process handle and resolve only its own top-level window.
    $null = $child.Handle
    if ($child.HasExited -or $child.MainModule.FileName -ne $path) { throw "Unexpected runtime process" }
    $window = $child.MainWindowHandle
    if ($window -eq [IntPtr]::Zero) { throw "No visible runtime preview" }
    $class = [Text.StringBuilder]::new(128)
    [uint32]$owner = 0
    if (![StageProbe.Window]::GetWindowThreadProcessId($window, [ref]$owner) -or $owner -ne $ProcessId -or
        ![StageProbe.Window]::GetClassName($window, $class, $class.Capacity) -or
        $class.ToString() -cne "UnityWndClass") { throw "Unexpected preview window" }
    if ($Action -eq "close") {
        # CloseMainWindow posts WM_CLOSE. The runtime must stay alive and hide its preview.
        if (!$child.CloseMainWindow()) { throw "Preview close failed" }
        $timer = [Diagnostics.Stopwatch]::StartNew()
        do {
            Start-Sleep -Milliseconds 50
            $child.Refresh()
            if ($child.HasExited) { throw "Runtime exited on preview close" }
            if ($timer.ElapsedMilliseconds -gt 3000) { throw "Preview did not hide" }
        } until ($child.MainWindowHandle -eq [IntPtr]::Zero)
    }
} finally {
    $child.Dispose()
}
