# PowerShell 7. Build only test artifacts in a new owner-only directory.
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path "$PSScriptRoot\..\..\..").Path
$base = 'C:\workspace\remie\private\hand-tracking\product\D'
. "$repo\..\hand-tracking\experiments\player-hand-tracking\avatar\render-storage.ps1"
for ($dir = [IO.DirectoryInfo]::new($base); $dir; $dir = $dir.Parent) {
    if (!$dir.Exists -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        (Test-Path -LiteralPath (Join-Path $dir.FullName '.git'))) { throw 'Unsafe directory' }
}
Assert-RenderAccess $base
$run = Join-Path $base ([guid]::NewGuid().ToString('N'))
New-PrivateRenderDirectory $run
Write-Output $run
$env:TEMP = $env:TMP = $run
$native = Join-Path $run 'native'
New-Item -ItemType Directory -Path $native | Out-Null
Copy-Item -LiteralPath "$repo\apps\runtime-player\native\spout2\build.ps1","$repo\apps\runtime-player\native\spout2\sender.cpp" -Destination $native
& "$native\build.ps1" -Isolated -SpoutRoot 'C:\workspace\remie\code\avator-player\apps\desktop\third_party\spout2'
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:exe /r:System.Web.Extensions.dll "/out:$run\rtmw-camera.exe" "$PSScriptRoot\Camera.cs"
if ($LASTEXITCODE -ne 0) { throw 'Fake device build failed' }
Copy-Item -LiteralPath "$repo\discussion\runtime-player\architecture\hand-observation-v1.json" -Destination "$run\sample.json"
New-Item -ItemType File -Path "$run\dummy.onnx" | Out-Null
Write-Output (Get-FileHash -LiteralPath "$run\rtmw-camera.exe").Hash
