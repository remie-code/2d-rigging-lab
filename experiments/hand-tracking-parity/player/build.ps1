param([Parameter(Mandatory)][string]$Run,
      [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{32}$')][string]$Stage)
. "$PSScriptRoot\gate.ps1"
Assert-GateAccess $job -Protected
Assert-GateAccess "$base\B" -Protected
$src = "$base\B\$Stage\apps\player-3d\local\build"
Assert-GateAccess $src
if ((Test-Path -LiteralPath $build) -or (Test-Path -LiteralPath "$player\out")) { throw 'Existing gate build' }
Get-ChildItem -LiteralPath $src -Recurse -Force | ForEach-Object {
    if ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected link' }
}
New-Item -ItemType Directory -Path (Split-Path -Parent $build) | Out-Null
Copy-Item -LiteralPath $src -Destination $build -Recurse
& node "$PSScriptRoot\resources.mjs" $Run
if ($LASTEXITCODE) { throw 'Runtime resource checks failed' }
$env:TEMP = $env:TMP = Join-Path $job 'temp'
Push-Location -LiteralPath "$repo\apps\runtime-player"
try {
    & .\node_modules\.bin\electron-vite.cmd build --outDir "$player\out"
    if ($LASTEXITCODE) { throw 'Player build failed' }
} finally { Pop-Location }
foreach ($file in 'main\main.js','renderer\control\index.html','renderer\settings\index.html','preload\preload.mjs') {
    Assert-GateAccess "$player\out\$file"
}
# Allow reopening from Explorer even when pwsh.exe is only on the build host's PATH.
$shell = (Get-Process -Id $PID).Path
$command = '"{0}" -NoProfile -NonInteractive -File "{1}\start.ps1" -Run {2}' -f $shell,$PSScriptRoot,$Run
[IO.File]::WriteAllLines("$job\Start-Player.cmd", @('@echo off',$command,'if errorlevel 1 pause'), [Text.Encoding]::ASCII)
Write-Output 'Isolated Player build ready.'
