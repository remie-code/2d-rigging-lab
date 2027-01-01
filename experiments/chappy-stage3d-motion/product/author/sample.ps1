param(
    [Parameter(Mandatory)][string]$Source,
    [Parameter(Mandatory)][string]$ExpressionSource,
    [Parameter(Mandatory)][string]$Work,
    [string]$Runtime,
    [switch]$PrepareOnly,
    [string]$Editor = 'C:/Program Files/Unity/Hub/Editor/2022.3.22f1/Editor/Unity.exe'
)
$ErrorActionPreference = 'Stop'
$legacy = (Resolve-Path "$PSScriptRoot/../..").Path
$repo = (Resolve-Path "$legacy/../..").Path
if (!$Runtime) { $Runtime = "$repo/apps/player-3d/local/chappy-w1-bind/models/runtime" }
$manifest = Get-Content -Encoding UTF8 -Raw "$Runtime/model.stage3d.json" | ConvertFrom-Json
if ($manifest.sha256 -ne '28d2b144af622287b3c74e08d876c0709a2656f624e369a782d7bc1e4cb81c41' -or
    (Get-FileHash "$Runtime/avatar.bundle" -Algorithm SHA256).Hash -ne $manifest.sha256) {
    throw 'Expected the 35-lite reference bundle'
}
if (Test-Path -LiteralPath $Work) { throw 'Use a fresh work folder' }
$Work = (New-Item -ItemType Directory -Path $Work).FullName
# As in prepare.ps1, but a preserved project can supply the prefab and lilToon
# without the exporter's original 19/22-shape manifest. Use the W1 bindings.
$dest = "$Work/Unity"
$scripts = "$dest/Assets/Editor"
New-Item -ItemType Directory -Path $scripts,"$dest/ProjectSettings","$dest/Packages" -Force | Out-Null
Copy-Item "$Source/Unity/Assets/Chappy" "$dest/Assets/" -Recurse
Copy-Item "$Source/Unity/Packages/jp.lilxyzw.liltoon" "$dest/Packages/" -Recurse
Copy-Item "$Source/Unity/ProjectSettings/ProjectVersion.txt","$Source/Unity/ProjectSettings/ProjectSettings.asset" "$dest/ProjectSettings/"
$deps = Get-Content -Raw "$Source/Unity/Packages/manifest.json" | ConvertFrom-Json
foreach ($pkg in 'stage3d-format','stage3d-exporter') {
    $where = (Resolve-Path "$repo/packages/$pkg").Path.Replace('\','/')
    $deps.dependencies."com.rigginglab.$pkg" = "file:$where"
}
[IO.File]::WriteAllText("$dest/Packages/manifest.json", ($deps | ConvertTo-Json -Depth 6), [Text.UTF8Encoding]::new($false))
Copy-Item "$legacy/*.cs","$PSScriptRoot/Author.cs","$repo/apps/player-3d/Unity/Assets/Stage/Motion/SwingDriver.cs" $scripts
Copy-Item "$ExpressionSource/ExpressionDriver.cs","$ExpressionSource/ExpressionResponse.cs" $scripts
Copy-Item "$Runtime/model.stage3d.json" $Work
if ($PrepareOnly) { return }
$process = Start-Process -FilePath $Editor -WindowStyle Hidden -PassThru -ArgumentList @(
    '-batchmode','-nographics','-buildTarget','Win64','-projectPath',('"{0}/Unity"' -f $Work),
    '-executeMethod','Act34.Author','-logFile',('"{0}/Author.log"' -f $Work),'-quit'
)
$process.WaitForExit()
if ($process.ExitCode -ne 0 -or !(Select-String -Path "$Work/Author.log" -SimpleMatch 'W3 sampled six performances' -Quiet)) {
    throw "Sampling failed. See $Work/Author.log"
}
