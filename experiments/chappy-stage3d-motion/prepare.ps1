param([Parameter(Mandatory)][string]$Repository,[Parameter(Mandatory)][string]$Source)
$ErrorActionPreference='Stop'
$dest=Join-Path $PSScriptRoot 'Unity'
if(Test-Path $dest){throw 'Use a fresh work folder.'}
New-Item -ItemType Directory -Path "$dest/Assets/Editor","$dest/ProjectSettings","$dest/Packages" -Force|Out-Null
Copy-Item "$Source/Unity/Assets/Chappy" "$dest/Assets/" -Recurse
Copy-Item "$Source/Unity/Packages/jp.lilxyzw.liltoon" "$dest/Packages/" -Recurse
Copy-Item "$Source/Unity/ProjectSettings/ProjectVersion.txt","$Source/Unity/ProjectSettings/ProjectSettings.asset" "$dest/ProjectSettings/"
$deps=Get-Content -Raw "$Source/Unity/Packages/manifest.json"|ConvertFrom-Json
foreach($pkg in 'stage3d-format','stage3d-exporter'){
 $where=(Resolve-Path "$Repository/packages/$pkg").Path.Replace('\','/')
 $deps.dependencies."com.rigginglab.$pkg"="file:$where"
}
[IO.File]::WriteAllText("$dest/Packages/manifest.json",($deps|ConvertTo-Json -Depth 6),[Text.UTF8Encoding]::new($false))
Copy-Item "$Repository/apps/player-3d/Unity/Assets/Stage/Motion/SwingDriver.cs" "$dest/Assets/Editor/"
Copy-Item "$Source/runtime/model.stage3d.json" "$PSScriptRoot/"
Copy-Item "$PSScriptRoot/*.cs" "$dest/Assets/Editor/"
