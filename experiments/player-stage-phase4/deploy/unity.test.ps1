# In-memory fixtures only. Do not access HKCU or LocalLow.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'unity.ps1')

function Assert-UnityRefusal([scriptblock]$Action) {
    try { $null = & $Action } catch { return }
    throw 'Expected refusal'
}

$fixture = [pscustomobject]@{ValueCount=16; SubKeyCount=0; DWord=[int]::MinValue; BinaryCount=2}
$fixture | Add-Member ScriptMethod GetValueNames { ,([string[]](15..0)) }
$fixture | Add-Member ScriptMethod GetValueKind {
    param($name)
    if ([int]$name -lt $this.BinaryCount) { 'Binary' } else { 'DWord' }
}
$fixture | Add-Member ScriptMethod GetValue {
    param($name)
    if ($this.GetValueKind($name) -eq 'Binary') { ,([byte[]](0,128,255)) } else { $this.DWord }
}

$bytes = ConvertTo-UnitySnapshot $fixture
$record = [Text.Encoding]::UTF8.GetString($bytes) | ConvertFrom-Json
if ($record.values.Count -ne 16 -or $record.values[0].name -cne '0' -or
    $record.values[2].name -cne '10' -or $record.values[2].value -ne [int]::MinValue -or
    [Convert]::ToHexString([Convert]::FromBase64String($record.values[0].value)) -cne '0080FF') {
    throw 'Round trip failed'
}
$fixture.DWord = 0
if ((Get-UnityDigest $bytes) -ceq (Get-UnityDigest (ConvertTo-UnitySnapshot $fixture))) { throw 'Missed drift' }
Assert-UnityRefusal { ConvertTo-UnitySnapshot $null }
$fixture.SubKeyCount = 1
Assert-UnityRefusal { ConvertTo-UnitySnapshot $fixture }
$fixture.SubKeyCount = 0
$fixture.ValueCount = 15
Assert-UnityRefusal { ConvertTo-UnitySnapshot $fixture }
$fixture.ValueCount = 16
$fixture.BinaryCount = 1
Assert-UnityRefusal { ConvertTo-UnitySnapshot $fixture }
$fixture.BinaryCount = 2
$fixture.DWord = 'unexpected'
Assert-UnityRefusal { ConvertTo-UnitySnapshot $fixture }
'Unity snapshot tests passed (round trip, drift and five refusal cases)'
