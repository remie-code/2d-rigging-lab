param(
    [Parameter(Mandatory)][string]$Root,
    [switch]$Check
)
$ErrorActionPreference = 'Stop'
$file = Join-Path $Root 'Remie Stage.lnk'
$shell = New-Object -ComObject WScript.Shell
if (-not $Check) {
    $temp = Join-Path $Root (([guid]::NewGuid().ToString()) + '.lnk')
    $shortcut = $shell.CreateShortcut($temp)
    $shortcut.TargetPath = Join-Path $Root 'win-unpacked/Runtime Player.exe'
    $shortcut.Arguments = $env:W5_PLAYER_ARGUMENTS
    $shortcut.WorkingDirectory = $Root
    $shortcut.Description = 'Remie Stage（専用設定とモデルは絶対パスのため、このフォルダーは移動できません）'
    $shortcut.Save()
    [IO.File]::Move($temp, $file)
}
if (-not [IO.File]::Exists($file)) { throw 'Missing Remie Stage shortcut' }
$saved = $shell.CreateShortcut($file)
[ordered]@{
    executable = $saved.TargetPath
    arguments = $saved.Arguments
    directory = $saved.WorkingDirectory
} | ConvertTo-Json -Compress
