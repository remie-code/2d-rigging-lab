param(
  [Parameter(Mandatory)][ValidateRange(1,2147483647)][int]$ParentId,
  [Parameter(Mandatory)][string]$AppDir,
  [Parameter(Mandatory)][ValidatePattern('^RiggingLab-Stage-test-[a-f0-9-]{36}$')][string]$Sender
)
$ErrorActionPreference = "Stop"
if ((Get-Process -Id $ParentId).Path -ne (Join-Path $AppDir 'Runtime Player.exe')) {
  throw 'Unexpected Player path'
}
# Return only the PIDs and roles of this isolated launch. Never persist child command lines.
$items = Get-CimInstance -ClassName Win32_Process -Filter "ParentProcessId=$ParentId AND (Name='Stage3D.exe' OR Name='spout2-sender.exe')" -Property ProcessId,ExecutablePath,CommandLine
$rows = @(foreach ($item in $items) {
  if ($item.ExecutablePath -eq (Join-Path $AppDir 'resources/stage3d/Stage3D.exe')) {
    $role = 'unity'
  } elseif ($item.ExecutablePath -eq (Join-Path $AppDir 'resources/spout2/spout2-sender.exe')) {
    if ($item.CommandLine.Contains(" send $Sender ")) { $role = 'sender' }
    elseif ($item.CommandLine.EndsWith(" inspect-live $Sender")) { $role = 'inspect' }
    else { throw 'Unexpected sender arguments' }
  } else { throw 'Unexpected child executable' }
  @{pid=$item.ProcessId;role=$role}
})
ConvertTo-Json -InputObject $rows -Compress
