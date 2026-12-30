# No capture, network input or GPU. Use a fresh project even for repeated runs.
param(
    [string]$Editor = 'C:\Program Files\Unity\Hub\Editor\2022.3.22f1\Editor'
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot/../..").Path
$stage = "$root/apps/player-3d/Unity/Assets/Stage"
$project = (New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ("hand-" + [guid]::NewGuid().ToString('N')))).FullName
Write-Output $project
$scripts = "$project/Assets/Editor"
New-Item -ItemType Directory -Path $scripts,"$project/Packages","$project/ProjectSettings" | Out-Null
Copy-Item -LiteralPath "$PSScriptRoot/HandPoseTests.cs","$PSScriptRoot/HandTests.cs",
    "$stage/Input/StageInputFrame.cs","$stage/Input/StageHandInbox.cs",
    "$stage/Runtime/StageAvatar.cs","$stage/Contract/StageManifest.cs",
    "$Editor/Data/Managed/Newtonsoft.Json.dll" -Destination $scripts
Get-ChildItem -LiteralPath "$stage/Motion","$root/packages/stage3d-format/Runtime" -Recurse -Filter '*.cs' |
    Where-Object { $_.Directory.Name -ne 'Replay' } | Copy-Item -Destination $scripts
Copy-Item -LiteralPath "$root/discussion/runtime-player/architecture/hand-observation-v1.json" -Destination "$project/sample.json"
Copy-Item -LiteralPath "$root/experiments/player-stage-phase3/motion/profile/motion.json" -Destination $project
'{"dependencies":{"com.unity.modules.assetbundle":"1.0.0","com.unity.modules.animation":"1.0.0","com.unity.modules.jsonserialize":"1.0.0"}}' |
    Set-Content -Encoding ASCII "$project/Packages/manifest.json"
'm_EditorVersion: 2022.3.22f1' | Set-Content -Encoding ASCII "$project/ProjectSettings/ProjectVersion.txt"
$start = [Diagnostics.ProcessStartInfo]::new("$Editor/Unity.exe")
$start.WorkingDirectory = $project
$start.UseShellExecute = $false
$start.CreateNoWindow = $true
$start.WindowStyle = 'Hidden'
foreach ($arg in '-batchmode','-nographics','-quit','-projectPath',$project,
    '-logFile',"$project/test.log",'-executeMethod','HandPoseTests.Run') {
    $start.ArgumentList.Add($arg)
}
$process = [Diagnostics.Process]::Start($start)
if (!$process.WaitForExit(180000)) { $process.Kill(); throw "Unity timeout. See $project/test.log" }
if ($process.ExitCode -ne 0 -or !(Test-Path "$project/done")) {
    Get-Content -LiteralPath "$project/test.log" -Tail 40
    throw "Unity test failed. See $project/test.log"
}
Get-Content -LiteralPath "$project/done"
if (Test-Path "$root/../hand-tracking/experiments/player-hand-tracking/avatar/live.mjs") {
    node "$PSScriptRoot/compare-targets.mjs" $project | Tee-Object -FilePath "$project/comparison.txt"
    if ($LASTEXITCODE) { throw 'Target comparison failed' }
} else { Write-Warning 'Skipped liveInput comparison. See README.md for the reference worktree.' }
