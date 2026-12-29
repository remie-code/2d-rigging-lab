# PowerShell 7. Supply the canonical ledger on stdin, never as an argument.
param([Parameter(Mandatory)][ValidateSet('pin','check')][string]$Mode)
$ErrorActionPreference = 'Stop'
$base = 'C:\workspace\remie\private\hand-tracking\product'
$root = Join-Path $base 'D'
$ledger = Join-Path $root 'w1-inputs.json'
$sid = [Security.Principal.SecurityIdentifier]
$user = [Security.Principal.WindowsIdentity]::GetCurrent().User
$trusted = @($user.Value, 'S-1-5-18', 'S-1-5-32-544')
function Assert-PlainDirectory([string]$path) {
    $dir = [IO.DirectoryInfo]::new($path)
    if (!$dir.Exists -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        (Test-Path -LiteralPath (Join-Path $path '.git'))) { throw 'Unsafe directory' }
}
function Assert-PrivateAccess($acl, [bool]$directory) {
    $rules = $acl.GetAccessRules($true,$true,$sid)
    if ($acl.GetOwner($sid).Value -ne $user.Value -or $rules.Count -ne 3 -or
        (Compare-Object $trusted @($rules.IdentityReference.Value))) { throw 'Unexpected owner or identities' }
    foreach ($rule in $rules) {
        if ($rule.AccessControlType -ne 'Allow' -or $rule.FileSystemRights -ne 'FullControl' -or
            $rule.PropagationFlags -ne 'None' -or ($directory -and
            (!$acl.AreAccessRulesProtected -or $rule.InheritanceFlags -ne 'ContainerInherit, ObjectInherit'))) {
            throw 'Unexpected permissions'
        }
    }
}
for ($dir = [IO.DirectoryInfo]::new($base); $dir; $dir = $dir.Parent) {
    Assert-PlainDirectory $dir.FullName
}
if ($Mode -eq 'pin' -and !(Test-Path -LiteralPath $root)) {
    $security = [Security.AccessControl.DirectorySecurity]::new()
    $security.SetOwner($user)
    $security.SetAccessRuleProtection($true, $false)
    foreach ($id in $trusted) {
        $security.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
            $sid::new($id), 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow'))
    }
    [IO.FileSystemAclExtensions]::Create([IO.DirectoryInfo]::new($root), $security)
}
Assert-PlainDirectory $root
Assert-PrivateAccess ([IO.FileSystemAclExtensions]::GetAccessControl([IO.DirectoryInfo]::new($root))) $true
$content = [Console]::In.ReadToEnd()
if (!$content) { throw 'No ledger supplied' }
if ($Mode -eq 'pin') {
    $bytes = [Text.Encoding]::UTF8.GetBytes($content)
    $file = [IO.File]::Open($ledger, 'CreateNew', 'Write', 'None')
    try {
        Assert-PrivateAccess ([IO.FileSystemAclExtensions]::GetAccessControl($file)) $false
        $file.Write($bytes, 0, $bytes.Length)
    } finally { $file.Dispose() }
}
if (([IO.File]::GetAttributes($ledger) -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unsafe ledger' }
Assert-PrivateAccess ([IO.FileSystemAclExtensions]::GetAccessControl([IO.FileInfo]::new($ledger))) $false
if (![string]::Equals([IO.File]::ReadAllText($ledger), $content, [StringComparison]::Ordinal)) {
    throw 'Ledger changed'
}
