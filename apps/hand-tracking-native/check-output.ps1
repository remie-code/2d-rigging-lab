$dir = Get-Item -LiteralPath $root
while ($dir) {
    if ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked directory' }
    $dir = $dir.Parent
}
$sid = [System.Security.Principal.SecurityIdentifier]
$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$allowed = @($user, 'S-1-5-18', 'S-1-5-32-544')
function Assert-PrivateDirectory([string]$path) {
    if ((Get-Item -LiteralPath $path).Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw 'Linked output directory'
    }
    $acl = Get-Acl -LiteralPath $path
    $rules = $acl.GetAccessRules($true, $true, $sid)
    if ($acl.GetOwner($sid).Value -ne $user -or $rules.Count -ne 3 -or
        (Compare-Object $allowed @($rules.IdentityReference.Value))) { throw 'Unexpected ACL' }
    foreach ($rule in $rules) {
        if ($rule.AccessControlType -ne 'Allow' -or $rule.FileSystemRights -ne 'FullControl' -or
            $rule.PropagationFlags -ne 'None' -or $rule.InheritanceFlags -ne 'ContainerInherit, ObjectInherit') {
            throw 'Unexpected access rule'
        }
    }
}
Assert-PrivateDirectory $root
if (!(Get-Acl -LiteralPath $root).AreAccessRulesProtected) { throw 'Inherited root ACL' }
if (!(Test-Path -LiteralPath $out)) { New-Item -ItemType Directory -Path $out | Out-Null }
Assert-PrivateDirectory $out
