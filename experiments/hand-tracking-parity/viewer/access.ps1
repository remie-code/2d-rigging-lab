# Read only finalized replay outputs, never a capture directory.
param([Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{32}$')][string]$Run)
$ErrorActionPreference = 'Stop'
$root = 'C:\workspace\remie\private\hand-tracking\product\D'
$source = Join-Path $root $Run
$sid = [Security.Principal.SecurityIdentifier]
$user = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$allowed = @($user, 'S-1-5-18', 'S-1-5-32-544')

function Assert-Private([IO.FileSystemInfo]$entry) {
    if (!$entry.Exists -or ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Expected a regular file or directory'
    }
    $acl = [IO.FileSystemAclExtensions]::GetAccessControl($entry)
    $rules = $acl.GetAccessRules($true, $true, $sid)
    if ($acl.GetOwner($sid).Value -ne $user -or $rules.Count -ne 3 -or
        ($entry.FullName -in @($root, $source) -and !$acl.AreAccessRulesProtected)) {
        throw 'Unexpected owner or ACL'
    }
    foreach ($id in $allowed) {
        if ($id -notin $rules.IdentityReference.Value) { throw 'Missing identity' }
    }
    foreach ($rule in $rules) {
        if ($rule.IdentityReference.Value -notin $allowed -or $rule.AccessControlType -ne 'Allow' -or
            $rule.FileSystemRights -ne 'FullControl') { throw 'Unexpected access' }
    }
}
for ($dir = [IO.DirectoryInfo]::new($root); $dir; $dir = $dir.Parent) {
    if (!$dir.Exists -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        (Test-Path -LiteralPath (Join-Path $dir.FullName '.git'))) { throw 'Unsafe root' }
}
Assert-Private ([IO.DirectoryInfo]::new($root))
Assert-Private ([IO.FileInfo]::new((Join-Path $root 'w1-inputs.json')))
Assert-Private ([IO.DirectoryInfo]::new($source))
Assert-Private ([IO.FileInfo]::new((Join-Path $source 'comparison.json')))
foreach ($name in 'talk','raise','wave','gestures','both','touch','return','free') {
    $segment = Join-Path $source $name
    Assert-Private ([IO.DirectoryInfo]::new($segment))
    foreach ($side in 'left','right') {
        $directory = [IO.DirectoryInfo]::new((Join-Path $segment $side))
        Assert-Private $directory
        foreach ($file in $directory.EnumerateFiles('*.png')) {
            Assert-Private $file
        }
    }
}
