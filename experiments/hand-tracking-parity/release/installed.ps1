#requires -Version 7.2
param([Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{32}$')][string]$Run,
      [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{32}$')][string]$Deployment,
      [Parameter(Mandatory)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$ExpectedPlan)
. "$PSScriptRoot\..\player\gate.ps1"
Assert-GateAccess $job -Protected
$root = "$job\test-client"
Assert-GateAccess $root
foreach ($dir in 'data','models') {
    Assert-GateAccess "$root\$dir"
    foreach ($item in Get-ChildItem -LiteralPath "$root\$dir" -Recurse -Force) {
        Assert-GateAccess $item.FullName
    }
}
$plan = "$private\$Deployment\plan.json"
Assert-GateAccess $plan
if ((Get-FileHash -LiteralPath $plan).Hash -ne $ExpectedPlan -or
    (Get-Content -Raw -LiteralPath $plan | ConvertFrom-Json).pack -cne $Run) { throw 'Unexpected deployment' }
# The deployment checker refuses mismatched live files/settings or an active Player.
$check = "$PSScriptRoot\..\deploy\switch.ps1"
& $check -Action Check -Run $Deployment -ExpectedPlan $ExpectedPlan
$trial = "$job\installed-$([guid]::NewGuid().ToString('N'))"
New-Item -ItemType Directory -Path $trial | Out-Null
Assert-GateAccess $trial
foreach ($key in 'NODE_OPTIONS','ELECTRON_RUN_AS_NODE','ELECTRON_RENDERER_URL','RUNTIME_PLAYER_HAND_DIR',
    'RUNTIME_PLAYER_HAND_MODEL','HAND_TRACKING_RELEASE_DIR','STAGE_TEST_CAPTURE_DIR','STAGE_TEST_FRAME_TIMES',
    'STAGE_TEST_2D_FRAME_TIMES','STAGE_TOKEN') {
    Remove-Item -LiteralPath "Env:$key" -ErrorAction SilentlyContinue
}
$env:TMP = $env:TEMP = $trial
& node "$PSScriptRoot\smoke.mjs" $root $trial --integration --installed
$exit = $LASTEXITCODE
& $check -Action Check -Run $Deployment -ExpectedPlan $ExpectedPlan
if ($exit) { throw 'Installed Player smoke failed' }
Write-Output 'Installed Player verified with isolated data. Deployment unchanged.'
