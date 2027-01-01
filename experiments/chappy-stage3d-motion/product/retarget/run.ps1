param(
    [Parameter(Mandatory)][string]$Model,
    [Parameter(Mandatory)][string]$Work,
    [string]$Unity = 'C:/Program Files/Unity/Hub/Editor/2022.3.22f1/Editor/Unity.exe'
)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path "$PSScriptRoot/../../../..").Path
$player = "$repo/apps/player-3d/Unity"
$runtime = "$player/Assets/Stage"
$modelRoot = (Resolve-Path -LiteralPath $Model).Path
if (Test-Path -LiteralPath $Work) { throw 'Choose a new work directory.' }
$dir = (New-Item -ItemType Directory -Path $Work).FullName
$project = "$dir/Unity"
$editor = "$project/Assets/Editor"
New-Item -ItemType Directory -Path "$dir/model","$project/Packages","$project/ProjectSettings",$editor -Force | Out-Null
Copy-Item "$modelRoot/model.stage3d.json","$modelRoot/avatar.bundle" "$dir/model/"
node "$PSScriptRoot/verify.mjs" prepare $dir
if ($LASTEXITCODE) { throw 'Input preparation failed.' }
Copy-Item "$player/ProjectSettings/ProjectVersion.txt","$player/ProjectSettings/ProjectSettings.asset" "$project/ProjectSettings/"
$manifest = Get-Content -Raw "$player/Packages/manifest.json" | ConvertFrom-Json
$manifest.dependencies.'com.rigginglab.stage3d-format' = "file:$repo/packages/stage3d-format".Replace('\','/')
[IO.File]::WriteAllText("$project/Packages/manifest.json",($manifest | ConvertTo-Json -Depth 6))
Copy-Item "$PSScriptRoot/../capture/Product.asmdef","$PSScriptRoot/Retarget.cs" "$editor/"
Copy-Item "$runtime/Runtime/StageAvatar.cs","$runtime/Contract/StageManifest.cs" "$editor/"
$files = @(Get-ChildItem "$runtime/Input","$runtime/Motion" -Recurse -File -Filter '*.cs' |
    Where-Object { $_.Directory.Name -ne 'Replay' })
$files += Get-Item "$runtime/Runtime/StageAutonomous.cs"
foreach ($file in $files) {
    [IO.File]::WriteAllText("$editor/$($file.Name)", "#define STAGE_HOST`n" + [IO.File]::ReadAllText($file.FullName))
}
$argsUnity = @('-batchmode','-force-d3d11','-buildTarget','Win64','-projectPath',('"{0}"' -f $project),
    '-executeMethod','Retarget.Run','-logFile',('"{0}/unity.log"' -f $dir))
$process = Start-Process -FilePath $Unity -ArgumentList $argsUnity -WindowStyle Hidden -PassThru
$process.WaitForExit()
if ($process.ExitCode -or !(Test-Path "$dir/results.json")) { throw "See $dir/unity.log" }
node "$PSScriptRoot/verify.mjs" verify $dir
if ($LASTEXITCODE) { throw 'Playback verification failed.' }
