param([ValidateSet("Both", "Export", "Player")] [string]$Role = "Both")
$ErrorActionPreference = "Stop"
$unity = "C:\Program Files\Unity\Hub\Editor\2022.3.22f1\Editor\Unity.exe"
$local = Join-Path $PSScriptRoot "local"
foreach ($project in @("Export", "Player")) {
    if ($Role -ne "Both" -and $Role -ne $project) { continue }
    python "$PSScriptRoot\prepare.py" $project
    if ($LASTEXITCODE -ne 0) { throw "Staging $project failed" }
    $log = "$local\build-$project.log"
    $process = Start-Process -FilePath $unity -WindowStyle Hidden -PassThru -Wait -ArgumentList @(
        "-batchmode", "-quit", "-force-d3d11", "-buildTarget", "Win64",
        "-projectPath", ('"{0}\{1}"' -f $local, $project), "-logFile", ('"{0}"' -f $log),
        "-executeMethod", "${project}Proof.Run"
    )
    if ($process.ExitCode -ne 0 -or (Select-String -LiteralPath $log -Pattern "Shader error in " -Quiet)) {
        throw "Build or shader compilation failed. See $log"
    }
    Select-String -LiteralPath $log -SimpleMatch "[Proof]"
}
