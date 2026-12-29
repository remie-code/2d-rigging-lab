$ErrorActionPreference = 'Stop'
$private = 'C:\workspace\remie\private\hand-tracking\product\B'
$node = Get-Item -Force -LiteralPath $private
while ($node) {
    if ($node.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unsafe directory' }
    $node = $node.Parent
}
$acl = Get-Acl -LiteralPath $private
$sid = [Security.Principal.SecurityIdentifier]
$rules = $acl.GetAccessRules($true, $true, $sid)
$me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
if (!$acl.AreAccessRulesProtected -or $rules.Count -ne 3) { throw 'Expected private B from probe.ps1' }
foreach ($id in $me, 'S-1-5-32-544', 'S-1-5-18') {
    if ($id -notin $rules.IdentityReference.Value) { throw 'Unexpected principal' }
}
foreach ($rule in $rules) {
    if ($rule.AccessControlType -ne 'Allow' -or $rule.FileSystemRights -ne 'FullControl' -or
        $rule.PropagationFlags -ne 'None' -or $rule.InheritanceFlags -ne 'ContainerInherit, ObjectInherit') {
        throw 'Expected private inherited access'
    }
}
