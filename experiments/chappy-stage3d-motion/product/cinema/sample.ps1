param(
    [Parameter(Mandatory)][string]$Work,
    [string]$Editor = 'C:/Program Files/Unity/Hub/Editor/2022.3.22f1/Editor/Unity.exe'
)
$ErrorActionPreference = 'Stop'
$work = (Resolve-Path $Work).Path
$scripts = "$work/Unity/Assets/Editor"
foreach ($inputFile in 'Stay.cs','Links.cs','Author.cs') {
    if (!(Test-Path -LiteralPath "$scripts/$inputFile")) { throw 'Prepare a fresh project with ../author/sample.ps1 -PrepareOnly' }
}
Copy-Item "$PSScriptRoot/Cinema.cs" $scripts
$process = Start-Process -FilePath $Editor -WindowStyle Hidden -PassThru -ArgumentList @(
    '-batchmode','-nographics','-buildTarget','Win64','-projectPath',('"{0}/Unity"' -f $work),
    '-executeMethod','Act34.AuthorCinema','-logFile',('"{0}/AuthorCinema.log"' -f $work),'-quit'
)
$process.WaitForExit()
if ($process.ExitCode -ne 0 -or !(Select-String -Path "$work/AuthorCinema.log" -SimpleMatch 'W4 sampled three cinema postures' -Quiet)) {
    throw "Sampling failed. See $work/AuthorCinema.log"
}
