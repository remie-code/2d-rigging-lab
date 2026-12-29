param([Parameter(Mandatory)][string]$Run)
. "$PSScriptRoot\..\player\gate.ps1"
New-GateFolder
$env:TEMP = $env:TMP = $job
& 'C:\workspace\remie\private\hand-tracking\B\gpu\venv\Scripts\python.exe' -B "$PSScriptRoot\clip.py" $Run
if ($LASTEXITCODE) { throw 'Input preparation failed' }
foreach ($file in 'wave.rgb','face.json') { Assert-GateAccess "$job\$file" }
