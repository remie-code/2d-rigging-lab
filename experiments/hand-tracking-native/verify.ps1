# Run from the product worktree. Keep all generated files outside both worktrees.
param([switch]$CheckOnly)
$ErrorActionPreference = 'Stop'
$root = 'C:\workspace\remie\private\hand-tracking\product\A'
$reference = Join-Path $PSScriptRoot '..\..\..\hand-tracking'
$tracking = 'experiments/player-hand-tracking/tracking'
$revision = '4f3990d4878dd3a3721faf06560ed1730547f8ef'
if ((git -C $reference rev-parse HEAD) -ne $revision) { throw 'Wrong experiment revision' }
git -C $reference diff --quiet HEAD -- $tracking
if ($LASTEXITCODE) { throw 'Modified tracking reference' }
$dir = Get-Item -LiteralPath $root
while ($dir) {
    if ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked directory' }
    $dir = $dir.Parent
}
$acl = Get-Acl -LiteralPath $root
$sid = [System.Security.Principal.SecurityIdentifier]
$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$allowed = @($user, 'S-1-5-18', 'S-1-5-32-544')
$rules = $acl.GetAccessRules($true, $true, $sid)
if (!$acl.AreAccessRulesProtected -or $acl.GetOwner($sid).Value -ne $user -or
    $rules.Count -ne 3 -or (Compare-Object $allowed @($rules.IdentityReference.Value))) {
    throw 'Unexpected owner or ACL'
}
foreach ($rule in $rules) {
    if ($rule.AccessControlType -ne 'Allow' -or $rule.FileSystemRights -ne 'FullControl' -or
        $rule.PropagationFlags -ne 'None' -or $rule.InheritanceFlags -ne 'ContainerInherit, ObjectInherit') {
        throw 'Unexpected access rule'
    }
}
$packages = @{
    ort = '29F9872D786236B79AA83F94482F3A17C14297E4833768D6D0ED4883EE732E60'
    dml = '4E7CB7DDCE8CF837A7A75DC029209B520CA0101470FCDF275C1F49736A3615B9'
}
foreach ($name in $packages.Keys) {
    if ((Get-FileHash "$root\$name.zip").Hash -ne $packages[$name]) { throw "Unexpected $name package" }
    if (!(Test-Path "$root\$name")) {
        Expand-Archive -LiteralPath "$root\$name.zip" -DestinationPath "$root\$name"
    }
}
if ($CheckOnly) { return }
& "$PSScriptRoot\build.cmd"
if ($LASTEXITCODE) { throw 'Native build failed' }
& "$root\..\..\B\gpu\venv\Scripts\python.exe" -B "$PSScriptRoot\compare.py"
if ($LASTEXITCODE) { throw 'Comparison failed' }
