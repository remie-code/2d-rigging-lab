# Common paths for the local, non-distributable Player check.
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath "$PSScriptRoot\..\..\..").Path
$base = 'C:\workspace\remie\private\hand-tracking\product'
$private = Join-Path $base 'D'
function Assert-Plain([string]$path) {
    $item = Get-Item -LiteralPath $path -Force
    if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        ($item.PSIsContainer -and (Test-Path -LiteralPath "$path\.git"))) { throw 'Unsafe gate path' }
}
function Assert-GateAccess([string]$path, [switch]$Protected) {
    Assert-Plain $path
    $acl = Get-Acl -LiteralPath $path
    $sid = [Security.Principal.SecurityIdentifier]
    $me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $trusted = @($me, 'S-1-5-18', 'S-1-5-32-544')
    $rules = $acl.GetAccessRules($true,$true,$sid)
    if (($Protected -and !$acl.AreAccessRulesProtected) -or $acl.GetOwner($sid).Value -ne $me -or
        $rules.Count -ne 3 -or (Compare-Object $trusted @($rules.IdentityReference.Value))) {
        throw 'Expected restricted gate ACL'
    }
    foreach ($rule in $rules) {
        if ($rule.AccessControlType -ne 'Allow' -or $rule.FileSystemRights -ne 'FullControl' -or
            $rule.PropagationFlags -ne 'None' -or ($Protected -and
            $rule.InheritanceFlags -ne 'ContainerInherit, ObjectInherit')) { throw 'Unexpected gate rule' }
    }
}
for ($dir = [IO.DirectoryInfo]::new($base); $dir; $dir = $dir.Parent) { Assert-Plain $dir.FullName }
Assert-GateAccess $private -Protected
if ($Run -cnotmatch '^[a-f0-9]{32}$') { throw 'Invalid gate ID' }
$job = Join-Path $private $Run
$player = Join-Path $job 'apps\runtime-player'
$build = Join-Path $job 'apps\player-3d\local\build'
$electron = Join-Path $job 'electron\electron.exe'
$data = Join-Path $job 'data'
$slot = Join-Path $data 'slots\hand-gate'
$camera = Join-Path $base 'A\w2-camera'
$model = Join-Path $base 'A\w2\end2end.onnx'
function New-GateFolder {
    if (Test-Path -LiteralPath $job) { throw 'Use a new gate ID' }
    $security = [IO.FileSystemAclExtensions]::GetAccessControl([IO.DirectoryInfo]::new($private))
    [IO.FileSystemAclExtensions]::Create([IO.DirectoryInfo]::new($job), $security)
    Assert-GateAccess $job -Protected
}
function Set-GateEnvironment {
    Assert-GateAccess $job -Protected
    foreach ($key in 'ELECTRON_RENDERER_URL','ELECTRON_RUN_AS_NODE','NODE_OPTIONS','STAGE_TOKEN',
        'STAGE_TEST_CAPTURE_DIR','STAGE_TEST_FRAME_TIMES','STAGE_TEST_2D_FRAME_TIMES') {
        # Electron treats even an empty ELECTRON_RUN_AS_NODE as present.
        Remove-Item -LiteralPath "Env:$key" -ErrorAction SilentlyContinue
    }
    $env:RUNTIME_PLAYER_HAND_DIR = $camera
    $env:RUNTIME_PLAYER_HAND_MODEL = $model
    $env:TEMP = $env:TMP = Join-Path $job 'temp'
    $env:APPDATA = $env:LOCALAPPDATA = Join-Path $job 'profile'
}
