#requires -Version 7.0
# The only writes are a new ignored UUID directory and its private backup.
param([string]$Mode, [string]$Id, [string]$Digest)

function Assert-UnityDirectory([string]$Path, [switch]$Empty) {
    $dir = [IO.DirectoryInfo]::new($Path)
    while ($null -ne $dir) {
        if (-not $dir.Exists -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw 'Missing or redirected directory'
        }
        $dir = $dir.Parent
    }
    if ($Empty -and [IO.Directory]::GetFileSystemEntries($Path).Length -ne 0) { throw 'Unexpected contents' }
}

function Get-UnityDigest([byte[]]$Bytes) {
    [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($Bytes)).ToLowerInvariant()
}

function ConvertTo-UnitySnapshot($Key) {
    if ($null -eq $Key -or $Key.SubKeyCount -ne 0 -or $Key.ValueCount -ne 16) { throw 'Registry drift' }
    $names = $Key.GetValueNames()
    [Array]::Sort($names, [StringComparer]::Ordinal)
    $values = foreach ($name in $names) {
        $kind = $Key.GetValueKind($name).ToString()
        $value = $Key.GetValue($name)
        if ($kind -ceq 'Binary' -and $value -is [byte[]]) {
            $value = [Convert]::ToBase64String($value)
        } elseif ($kind -cne 'DWord' -or $value -isnot [int]) {
            throw 'Unexpected value type'
        }
        [ordered]@{name=$name; kind=$kind; value=$value}
    }
    if ($values.Count -ne 16 -or @($values | Where-Object kind -CEQ Binary).Count -ne 2) {
        throw 'Unexpected value counts'
    }
    $record = [ordered]@{version=1; subkeys=0; values=$values; localLow='present-empty'}
    ,([Text.Encoding]::UTF8.GetBytes(($record | ConvertTo-Json -Depth 4 -Compress)))
}

function Read-UnitySnapshot {
    Assert-UnityDirectory (Join-Path $env:USERPROFILE 'AppData/LocalLow/RiggingLab/Stage3D') -Empty
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\RiggingLab\Stage3D', $false)
    try { ConvertTo-UnitySnapshot $key } finally { if ($key) { $key.Dispose() } }
}

function Assert-UnityIdle {
    $status = @(& (Join-Path $PSScriptRoot 'backup.ps1'))
    if ($status.Count -ne 1 -or $status[0] -cne 'idle') { throw 'Activity or pin mismatch' }
}

function Confirm-UnityBackup([string]$Root, [string]$Expected) {
    Assert-UnityDirectory $Root
    Assert-UnityDirectory (Join-Path $Root 'LocalLow') -Empty
    $path = Join-Path $Root 'Stage3D.json'
    if ([IO.Directory]::GetFileSystemEntries($Root).Length -ne 2 -or
        ([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint) -or
        (Get-UnityDigest ([IO.File]::ReadAllBytes($path))) -cne $Expected) { throw 'Backup mismatch' }
}

if ($MyInvocation.InvocationName -eq '.') { return }
$ErrorActionPreference = 'Stop'
try {
    $deploy = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../apps/runtime-player/local/Phase4/deploy'))
    Assert-UnityDirectory $deploy
    if ($args.Count -or -not [Environment]::Is64BitProcess) { throw 'Invalid arguments or platform' }
    if ($Mode -ceq 'Capture' -and !$Id -and !$Digest) {
        Assert-UnityIdle
        $bytes = Read-UnitySnapshot
        $Digest = Get-UnityDigest $bytes
        $Id = [Guid]::NewGuid().ToString()
        $run = Join-Path $deploy $Id
        & git -C $deploy check-ignore --quiet -- "$Id/unity/Stage3D.json"
        if ($LASTEXITCODE -ne 0) { throw 'Unexpected tracking' }
        $root = Join-Path $run 'unity'
        foreach ($path in $run, $root, (Join-Path $root 'LocalLow')) {
            $null = New-Item -Path $path -ItemType Directory
            Assert-UnityDirectory $path -Empty
        }
        $stream = [IO.File]::Open((Join-Path $root 'Stage3D.json'), [IO.FileMode]::CreateNew)
        try { $stream.Write($bytes, 0, $bytes.Length) } finally { $stream.Dispose() }
    } elseif ($Mode -cin 'Verify','CheckBackup' -and
        $Id -cmatch '^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$' -and
        $Digest -cmatch '^[a-f0-9]{64}$') {
        $root = Join-Path $deploy "$Id/unity"
    } else { throw 'Invalid arguments' }
    Confirm-UnityBackup $root $Digest
    if ($Mode -cne 'CheckBackup') {
        Assert-UnityIdle
        if ((Get-UnityDigest (Read-UnitySnapshot)) -cne $Digest) { throw 'Live drift' }
        Assert-UnityIdle
    }
    [ordered]@{mode=$Mode; id=$Id; digest=$Digest} | ConvertTo-Json -Compress
} catch {
    [Console]::Error.WriteLine('Unity backup failed. Check activity, access and reviewed inputs.')
    exit 1
}
