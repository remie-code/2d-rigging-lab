param([Parameter(Mandatory)][string]$Run,
      [Parameter(Mandatory)][ValidatePattern('^v[1-9][0-9]*$')][string]$Version)
. "$PSScriptRoot\..\player\gate.ps1"
$root = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) "Remie\RuntimePlayer-Hand\$Version"
Assert-GateAccess $root -Protected
Assert-GateAccess $job -Protected
Assert-GateAccess "$root\win-unpacked\Runtime Player.exe"
Assert-GateAccess "$root\data"
$trial = "$job\smoke-$([guid]::NewGuid().ToString('N'))"
New-Item -ItemType Directory -Path $trial | Out-Null
Assert-GateAccess $trial
foreach ($name in 'NODE_OPTIONS','ELECTRON_RUN_AS_NODE','ELECTRON_RENDERER_URL','RUNTIME_PLAYER_HAND_DIR',
    'RUNTIME_PLAYER_HAND_MODEL','HAND_TRACKING_RELEASE_DIR','STAGE_TEST_CAPTURE_DIR','STAGE_TEST_FRAME_TIMES',
    'STAGE_TEST_2D_FRAME_TIMES','STAGE_TOKEN') {
    Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue
}
$env:TMP = $env:TEMP = $trial
& node "$PSScriptRoot\smoke.mjs" $root $trial
if ($LASTEXITCODE) { throw 'Packaged Player smoke test failed' }
