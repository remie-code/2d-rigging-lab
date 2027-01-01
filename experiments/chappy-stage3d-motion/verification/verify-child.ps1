param([Parameter(Mandatory)][int]$ChildId, [Parameter(Mandatory)][int]$OwnerId,
      [Parameter(Mandatory)][string]$Executable)
$ErrorActionPreference = 'Stop'
# Read metadata only. Do not enumerate or stop other processes.
$child = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId=$ChildId" -Property ProcessId,ParentProcessId,ExecutablePath
if ($child.ProcessId -ne $ChildId -or $child.ParentProcessId -ne $OwnerId -or
    $child.ExecutablePath -ne $Executable) { throw 'Not the owned test child' }
Write-Output 'owned'
