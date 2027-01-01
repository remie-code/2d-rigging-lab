param(
    [Parameter(Mandatory)][string]$Work,
    [string]$Editor = 'C:/Program Files/Unity/Hub/Editor/2022.3.22f1/Editor/Unity.exe'
)
$ErrorActionPreference = 'Stop'
$work = (Resolve-Path $Work).Path
$scripts = "$work/Unity/Assets/Editor"
foreach ($file in 'LibraryFilm.cs','WryTrio.cs','Deflated.cs','Author.cs') {
    if (!(Test-Path -LiteralPath "$scripts/$file")) { throw 'Prepare a fresh W3 project with -PrepareOnly' }
}
if (!(Test-Path "$work/verified")) {
    python -X utf8 "$PSScriptRoot/../../prepare_inputs.py" --output "$work/verified"
    if ($LASTEXITCODE) { throw 'Input verification failed' }
    Copy-Item "$work/verified/suite","$work/verified/take47","$work/verified/take48","$work/verified/take49","$work/verified/take50" "$work/" -Recurse
}
Copy-Item "$PSScriptRoot/LibraryAuthor.cs" $scripts
$process = Start-Process -FilePath $Editor -WindowStyle Hidden -PassThru -ArgumentList @(
    '-batchmode','-nographics','-buildTarget','Win64','-projectPath',('"{0}/Unity"' -f $work),
    '-executeMethod','Act34.AuthorLibrary','-logFile',('"{0}/AuthorLibrary.log"' -f $work),'-quit'
)
$process.WaitForExit()
if ($process.ExitCode -ne 0 -or !(Select-String -Path "$work/AuthorLibrary.log" -SimpleMatch 'W5 sampled 46 performances' -Quiet)) {
    throw "Sampling failed. See $work/AuthorLibrary.log"
}
