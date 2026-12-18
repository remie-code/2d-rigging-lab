# Use the existing isolated Wave 4 project. Do not run prepare.py or rewrite the recordings.
$ErrorActionPreference = 'Stop'
$unity = 'C:\Program Files\Unity\Hub\Editor\2022.3.22f1\Editor\Unity.exe'
$local = Join-Path $PSScriptRoot 'local'
$project = "$local\Unity"
if (!(Test-Path "$project\Assets\Remie17Knot\Remie17Knot.prefab") -or
    !(Test-Path "$local\live-input\input.csv") -or !(Test-Path "$local\live-input\neutral.csv")) {
    throw 'Existing staged project and recorded CSVs required.'
}
$dest = "$project\Assets\Wave1"
Copy-Item -LiteralPath "$PSScriptRoot\Assets\Probe" -Destination $dest -Recurse -Force
Copy-Item -LiteralPath "$PSScriptRoot\Assets\Editor\BuildWave1.cs" -Destination "$dest\Editor\BuildWave1.cs" -Force
foreach ($file in Get-ChildItem -LiteralPath "$PSScriptRoot\Assets" -Recurse -File -Include '*.cs','*.shader') {
    if ($file.Extension -notin '.cs','.shader') { continue }
    $name = $file.FullName.Substring("$PSScriptRoot\Assets\".Length)
    if ((Get-FileHash -LiteralPath $file.FullName).Hash -ne (Get-FileHash -LiteralPath "$dest\$name").Hash) {
        throw "Staged source mismatch: $name"
    }
}
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
$log = "$local\build-bench-$stamp.log"
$process = Start-Process -FilePath $unity -WindowStyle Hidden -PassThru -Wait -ArgumentList @(
    '-batchmode', '-quit', '-force-d3d11', '-projectPath', ('"{0}"' -f $project),
    '-logFile', ('"{0}"' -f $log), '-executeMethod', 'BuildWave1.Bench'
)
if ($process.ExitCode -ne 0 -or (Select-String -Path $log -Pattern 'Shader error in ' -Quiet) -or
    !(Select-String -Path $log -SimpleMatch 'Build Finished, Result: Success.' -Quiet)) {
    throw "Probe build failed. See $log"
}
Get-Item "$local\build-bench\RemieBench.exe", $log
