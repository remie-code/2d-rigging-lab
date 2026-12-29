param([Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{32}$')][string]$RunId,
      [ValidatePattern('^[0-9a-f]{32}$')][string]$ProductRun)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\..\..\..\hand-tracking\experiments\player-hand-tracking\avatar\render-storage.ps1"
$base = 'C:\workspace\remie\private\hand-tracking\product'
for ($dir = [IO.DirectoryInfo]::new($base); $dir; $dir = $dir.Parent) {
    if (!$dir.Exists -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        (Test-Path -LiteralPath (Join-Path $dir.FullName '.git'))) { throw 'Unsafe directory' }
}
Assert-RenderAccess "$base\D"
Assert-RenderAccess "$base\D\$RunId"
if ($ProductRun) {
    Assert-RenderAccess "$base\B"
    $path = "$base\B\$ProductRun"
    $item = Get-Item -LiteralPath $path -Force
    $acl = Get-Acl -LiteralPath $path
    $sid = [Security.Principal.SecurityIdentifier]
    $rules = $acl.GetAccessRules($true,$true,$sid)
    if (!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        $rules.Count -ne 3 -or $acl.GetOwner($sid).Value -ne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value) {
        throw 'Unsafe product job'
    }
    foreach ($rule in $rules) {
        if (!$rule.IsInherited -or $rule.AccessControlType -ne 'Allow' -or $rule.FileSystemRights -ne 'FullControl') {
            throw 'Non-inherited job access'
        }
    }
}
