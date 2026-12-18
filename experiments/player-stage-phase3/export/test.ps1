$ErrorActionPreference = "Stop"

function Get-StageExportFingerprint {
    foreach ($relative in @("local\model", "local\wave1\model")) {
        $model = Join-Path $PSScriptRoot $relative
        if (-not (Test-Path -LiteralPath $model)) { continue }
        Get-ChildItem -LiteralPath $model -File -Force | Sort-Object Name | ForEach-Object {
            "{0} {1}" -f $_.FullName, (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash
        }
    }
}

$before = (Get-StageExportFingerprint) -join "`n"
try {
    python -B "$PSScriptRoot\Tests\test_prepare.py"
    if ($LASTEXITCODE -ne 0) { throw "Stale-asset check failed" }
    & "$PSScriptRoot\build.ps1" -Tests -Method "ExportTests.Run"
    $log = Join-Path $PSScriptRoot "local\test.log"
    if (-not (Select-String -LiteralPath $log -SimpleMatch "[ExportTests] PASS" -Quiet)) {
        throw "Missing test completion marker in $log"
    }
    Select-String -LiteralPath $log -SimpleMatch "[ExportTests]" | ForEach-Object { $_.Line }
}
finally {
    if (((Get-StageExportFingerprint) -join "`n") -cne $before) {
        throw "The published or archived model changed during export tests"
    }
}
