param(
    [switch]$Tests,
    [string]$Method = "RemieExport.Run"
)
$ErrorActionPreference = "Stop"
$unity = "C:\Program Files\Unity\Hub\Editor\2022.3.22f1\Editor\Unity.exe"
$local = Join-Path $PSScriptRoot "local"
if ($Tests) {
    $log = "$local\test.log"
    python "$PSScriptRoot\prepare.py" --tests
} else {
    $log = "$local\build.log"
    python "$PSScriptRoot\prepare.py"
}
if ($LASTEXITCODE -ne 0) { throw "Export staging failed" }
$process = Start-Process -FilePath $unity -WindowStyle Hidden -PassThru -Wait -ArgumentList @(
    "-batchmode", "-quit", "-force-d3d11", "-buildTarget", "Win64",
    "-projectPath", ('"{0}\Export"' -f $local), "-logFile", ('"{0}"' -f $log),
    "-executeMethod", $Method
)
if ($process.ExitCode -ne 0 -or (Select-String -LiteralPath $log -Pattern "Shader error in " -Quiet)) {
    throw "Export or shader compilation failed. See $log"
}
if (-not $Tests -and -not (Select-String -LiteralPath $log -SimpleMatch "[Stage3D] EXPORTED" -Quiet)) {
    throw "Missing export result. See $log"
}
Select-String -LiteralPath $log -SimpleMatch "[Stage3D]"
