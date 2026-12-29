param([Parameter(Mandatory)][string]$Run,
      [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{32}$')][string]$Stage,
      [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{32}$')][string]$Models,
      [Parameter(Mandatory)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$CameraSha)
. "$PSScriptRoot\..\player\gate.ps1"
Assert-GateAccess $job -Protected
Assert-GateAccess "$job\win-unpacked"
Assert-GateAccess "$base\B" -Protected
$costumes = "$base\B\$Models\models"
$stageRoot = "$base\B\$Stage\apps\player-3d\local\build"
Assert-GateAccess $stageRoot
Assert-GateAccess $costumes
foreach ($name in 'remie','remie-furisode') {
    Assert-GateAccess "$costumes\$name"
    foreach ($file in 'model.stage3d.json','avatar.bundle') { Assert-GateAccess "$costumes\$name\$file" }
}
Assert-GateAccess $model
foreach ($name in 'Stage3D.exe','Stage3D_Data\Managed\Assembly-CSharp.dll',
         'Stage3D_Data\Managed\RiggingLab.Stage3D.Format.dll','Stage3D_Data\Plugins\x86_64\StageSpout.dll') {
    $digest = (Get-FileHash -LiteralPath "$stageRoot\$name").Hash
    if ($digest -ne (Get-FileHash -LiteralPath "$job\win-unpacked\resources\stage3d\$name").Hash) {
        throw "Stage3D mismatch: $name"
    }
}
$root = Join-Path $job 'test-client'
New-Item -ItemType Directory -Path $root | Out-Null
Assert-GateAccess $root
& node "$PSScriptRoot\install.mjs" $job $costumes $model $root --integration
if ($LASTEXITCODE) { throw 'Integration setup failed' }
& node "$PSScriptRoot\verify.mjs" "$root\win-unpacked" $CameraSha
if ($LASTEXITCODE) { throw 'Integration pack verification failed' }
$trial = "$job\integration-$([guid]::NewGuid().ToString('N'))"
New-Item -ItemType Directory -Path $trial | Out-Null
Assert-GateAccess $trial
foreach ($key in 'NODE_OPTIONS','ELECTRON_RUN_AS_NODE','ELECTRON_RENDERER_URL','RUNTIME_PLAYER_HAND_DIR',
    'RUNTIME_PLAYER_HAND_MODEL','HAND_TRACKING_RELEASE_DIR','STAGE_TEST_CAPTURE_DIR','STAGE_TEST_FRAME_TIMES',
    'STAGE_TEST_2D_FRAME_TIMES','STAGE_TOKEN') {
    Remove-Item -LiteralPath "Env:$key" -ErrorAction SilentlyContinue
}
$env:TMP = $env:TEMP = $trial
& node "$PSScriptRoot\smoke.mjs" $root $trial --integration
if ($LASTEXITCODE) { throw 'Integrated product smoke failed' }
