param([switch]$Bind)
$ErrorActionPreference = 'Stop'
$unity = 'C:\Program Files\Unity\Hub\Editor\2022.3.22f1\Editor\Unity.exe'
$root = 'C:\workspace\remie\private\hand-tracking\product\B'
$path = 'C:\'
foreach ($part in $root.Substring(3).Split('\')) {
    $path = Join-Path $path $part
    if (!(Test-Path -LiteralPath $path)) {
        New-Item -ItemType Directory -Path $path | Out-Null
    }
    $item = Get-Item -Force -LiteralPath $path
    if (!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Unsafe directory $path"
    }
}
$me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$allowed = @($me, 'S-1-5-32-544', 'S-1-5-18')
if (!(Get-Acl -LiteralPath $root).AreAccessRulesProtected) {
    if (Get-ChildItem -Force -LiteralPath $root) { throw 'Not an empty private root' }
    icacls $root /inheritance:r /grant:r "*$($me):(OI)(CI)(F)" '*S-1-5-32-544:(OI)(CI)(F)' '*S-1-5-18:(OI)(CI)(F)'
    if ($LASTEXITCODE) { throw 'ACL setup failed' }
}
$rules = (Get-Acl -LiteralPath $root).GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])
if ($rules.Count -ne 3 -or !(Get-Acl -LiteralPath $root).AreAccessRulesProtected) { throw 'Invalid DACL' }
foreach ($sid in $allowed) {
    if ($sid -notin $rules.IdentityReference.Value) { throw 'Missing principal' }
}
foreach ($rule in $rules) {
    if ($rule.AccessControlType -ne 'Allow' -or $rule.FileSystemRights -ne 'FullControl' -or
        $rule.PropagationFlags -ne 'None' -or $rule.InheritanceFlags -ne 'ContainerInherit, ObjectInherit') { throw 'Unexpected access to private root' }
}
$registry = Get-Content -Raw -Encoding UTF8 "$env:APPDATA\@private-2d-rigging-lab\runtime-player\character-registry.json" | ConvertFrom-Json
foreach ($folder in 'remie', 'remie-furisode') {
    $dir = "C:\workspace\remie\codex\astra-3d-modeling\output\avatar-player-model\$folder"
    $model = Get-Content -Raw -Encoding UTF8 "$dir\model.stage3d.json" | ConvertFrom-Json
    if (@($registry.models | Where-Object {
        $_.directoryPath -eq $dir -and $_.packageId -ceq $model.modelId
    }).Count -ne 1) { throw "Missing registration for $folder" }
}
$project = Join-Path $root ([guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $project | Out-Null
Write-Output "Probe project: $project"
New-Item -ItemType Directory -Path "$project\Assets\Editor", "$project\Packages", "$project\ProjectSettings" | Out-Null
$method = 'AvatarProbe.Run'
$result = 'furisode.json'
if ($Bind) {
    $method = 'BindProbe.Run'
    $result = 'bind.txt'
    $packages = "$PSScriptRoot\..\..\packages"
    $cache = 'C:\workspace\remie\codex\astra-3d-modeling\output\experiments\remie-v18-furisode\PlayerExport\Library\PackageCache'
    Copy-Item -Recurse -LiteralPath "$cache\com.unity.nuget.newtonsoft-json@3.2.1" -Destination "$project\Packages\com.unity.nuget.newtonsoft-json"
    Get-ChildItem -LiteralPath "$packages\stage3d-format\Runtime" -Recurse -Filter '*.cs' |
        Copy-Item -Destination "$project\Assets\Editor"
    Copy-Item -LiteralPath "$packages\stage3d-exporter\Editor\StageFingerPaths.cs","$PSScriptRoot\BindProbe.cs" -Destination "$project\Assets\Editor"
    foreach ($folder in 'remie', 'remie-furisode') {
        $dir = "C:\workspace\remie\codex\astra-3d-modeling\output\avatar-player-model\$folder"
        $legacy = New-Item -ItemType Directory -Path "$project\legacy\$folder"
        Copy-Item -LiteralPath "$dir\model.stage3d.json","$dir\avatar.bundle" -Destination $legacy.FullName
    }
} else {
    Copy-Item -LiteralPath "$PSScriptRoot\AvatarProbe.cs" -Destination "$project\Assets\Editor"
}
'{"dependencies":{"com.unity.modules.assetbundle":"1.0.0","com.unity.modules.animation":"1.0.0","com.unity.modules.jsonserialize":"1.0.0"}}' |
    Set-Content -Encoding ASCII "$project\Packages\manifest.json"
'm_EditorVersion: 2022.3.22f1' | Set-Content -Encoding ASCII "$project\ProjectSettings\ProjectVersion.txt"
$process = Start-Process -WindowStyle Hidden -PassThru -Wait -FilePath $unity -WorkingDirectory $project -ArgumentList @(
    '-batchmode', '-nographics', '-quit', '-projectPath', $project,
    '-logFile', "$project\probe.log", '-executeMethod', $method
)
if ($process.ExitCode -ne 0 -or !(Test-Path "$project\$result")) {
    throw "Probe failed ($($process.ExitCode)). See $project\probe.log"
}
if ($Bind) {
    Get-Content "$project\bind.txt"
    return
}
node "$PSScriptRoot\verify.mjs" $project
if ($LASTEXITCODE) { throw 'Verification failed' }
