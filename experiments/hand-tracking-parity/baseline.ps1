param([Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{32}$')][string]$RunId, [switch]$Probe,
      [ValidatePattern('^[0-9a-f]{32}$')][string]$PrefixFrom)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path "$PSScriptRoot\..\..\..\hand-tracking").Path
if ((git -C $repo rev-parse HEAD) -ne '4f3990d4878dd3a3721faf06560ed1730547f8ef' -or
    (git -C $repo status --porcelain --untracked-files=all)) { throw 'Unexpected baseline' }
$src = "$repo\experiments\player-hand-tracking\avatar"
. "$src\render-storage.ps1"
$base = 'C:\workspace\remie\private\hand-tracking\product\D'
for ($dir = [IO.DirectoryInfo]::new($base); $dir; $dir = $dir.Parent) {
    if (!$dir.Exists -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        (Test-Path -LiteralPath (Join-Path $dir.FullName '.git'))) { throw 'Unsafe directory' }
}
Assert-RenderAccess $base
$run = Join-Path $base $RunId
$project = Join-Path $run 'editor'
$editor = Join-Path $project 'Assets\Editor'
function Get-Section([string]$text,[string]$start,[string]$end) {
    $first = $text.IndexOf($start, [StringComparison]::Ordinal)
    $last = $text.IndexOf($end, $first, [StringComparison]::Ordinal)
    if ($first -lt 0 -or $last -le $first) { throw 'Baseline marker changed' }
    return $text.Substring($first, $last - $first)
}
if ($Probe -and $PrefixFrom) { throw 'Choose one mode' }
if ($Probe -or $PrefixFrom) {
    if (Test-Path -LiteralPath $run) { throw 'Existing run' }
    New-PrivateRenderDirectory $run
    if ($PrefixFrom) {
        $previous = Join-Path $base $PrefixFrom
        Assert-RenderAccess $previous
        if (!(Test-Path -LiteralPath "$previous\left.done")) { throw 'Incomplete previous render' }
        New-Item -ItemType Directory -Path "$run\talk" | Out-Null
        Copy-Item -LiteralPath "$previous\rig.json" -Destination $run
        Copy-Item -LiteralPath "$previous\talk\left.jsonl" -Destination "$run\talk"
    }
    New-Item -ItemType Directory -Path $editor,"$project\Packages","$project\ProjectSettings" | Out-Null
    $stage = "$repo\apps\player-3d\Unity\Assets\Stage"
    Copy-Item -LiteralPath "$src\RenderArms.cs", "$stage\Input\StageInputFrame.cs",
        "$stage\Contract\StageManifest.cs", "$stage\Runtime\StageAvatar.cs" -Destination $editor
    Get-ChildItem -Path "$stage\Motion", "$repo\packages\stage3d-format\Runtime" -Recurse -Filter '*.cs' |
        Where-Object { $_.Directory.Name -ne 'Replay' } | Copy-Item -Destination $editor
    '{"dependencies":{"com.unity.nuget.newtonsoft-json":"3.2.1","com.unity.modules.imageconversion":"1.0.0","com.unity.modules.assetbundle":"1.0.0","com.unity.modules.animation":"1.0.0","com.unity.modules.jsonserialize":"1.0.0"}}' |
        Set-Content -Encoding ASCII "$project\Packages\manifest.json"
    'm_EditorVersion: 2022.3.22f1' | Set-Content -Encoding ASCII "$project\ProjectSettings\ProjectVersion.txt"
    $live = Get-Content -Raw -Encoding UTF8 "$src\LiveViewer.cs"
    $arms = Get-Content -Raw -Encoding UTF8 "$src\RenderArms.cs"
    $advance = Get-Section $live 'void Advance()' 'IEnumerator Present()'
    $advance = $advance.Replace('void Advance()', 'void Advance(double now, float dt)').Replace(
        'double now = Now;', '').Replace('float dt = Mathf.Clamp(Time.unscaledDeltaTime, .0001f, .1f);', '')
    $template = Get-Content -Raw -Encoding UTF8 "$PSScriptRoot\left.cs.in"
    $template = $template.Replace('/* ADVANCE */',$advance).Replace(
        '/* PACKETS */',(Get-Section $live '[Serializable] class Packet' 'static double Now')).Replace(
        '/* CAMERA */',(Get-Section $live 'var camera = new GameObject' 'if (Application.isBatchMode)')).Replace(
        '/* KEY */',(Get-Section $live 'var key = new GameObject' 'avatar = new StageAvatar')).Replace(
        '/* RIG */',(Get-Section $live 'var root = avatar.Actor.transform;' 'var args = Environment')).Replace(
        '/* BAKE */',(Get-Section $arms 'var meshes = new Dictionary' 'for (int n = 0; n < plan.Length; n++)'))
    Set-Content -LiteralPath "$editor\OfflineViewer.cs" -Value $template -Encoding UTF8
}
Assert-RenderAccess $run
$mode = if ($Probe) { 'probe' } else { 'render' }
$log = "$project\$mode.log"
if (Test-Path -LiteralPath $log) { throw 'Existing log' }
$unity = 'C:\Program Files\Unity\Hub\Editor\2022.3.22f1\Editor\Unity.exe'
$arguments = @('-batchmode','-force-d3d11','-quit','-projectPath',$project,
    '-logFile',$log,'-executeMethod','OfflineViewer.Run')
if ($Probe) { $arguments += '-probeOnly' }
if ($PrefixFrom) { $arguments += '-prefixOnly' }
$process = Start-Process -WindowStyle Hidden -PassThru -Wait -FilePath $unity -WorkingDirectory $project -ArgumentList $arguments
$marker = if ($Probe) { 'rig.json' } elseif ($PrefixFrom) { 'prefix.done' } else { 'left.done' }
if ($process.ExitCode -ne 0 -or !(Test-Path -LiteralPath "$run\$marker")) { throw "Unity $mode failed" }
