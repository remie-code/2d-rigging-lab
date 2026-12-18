# After motion.py, run with pwsh -File Assets/Face/test-face.ps1. No Unity process required.
$ErrorActionPreference = 'Stop'
Add-Type -Path (Join-Path $PSScriptRoot 'FaceResponse.cs')
$motion = Join-Path $PSScriptRoot '../../local/motion'
$neutral = Import-Csv (Join-Path $motion 'neutral.csv')
$pitch0 = ([float]$neutral.leftEye_x + [float]$neutral.rightEye_x) / 2
$yaw0 = ([float]$neutral.leftEye_y + [float]$neutral.rightEye_y) / 2
$weights = [System.Collections.Generic.Dictionary[string,float]]::new()
$keys = $neutral.PSObject.Properties.Name | Select-Object -Skip 15

function Read-FaceChannels($row) {
    foreach ($key in $keys) { $weights[$key] = [float]$row.$key }
}

$labels = 'neutral', 'a', 'i', 'u', 'e', 'o'
$poses = Import-Csv (Join-Path $motion 'vowel-input.csv')
if ($poses.Count -ne 6) { throw 'Expected five vowels and rest' }
foreach ($pose in $poses) {
    $face = [FaceResponse]::new()
    Read-FaceChannels $pose
    for ($i = 0; $i -lt 60; $i++) { $face.Advance($true, 1/60, 0, 0, $weights) }
    $index = [int]$pose.segment - 1
    if ($index -eq 0) {
        if (($face.Vowels | Measure-Object -Sum).Sum -ne 0) { throw 'Open mouth at rest' }
    } elseif ($face.Vowels[$index - 1] -lt .75) { throw "Vowel mismatch at $index" }
    if ($face.EyeSmile -gt .01) { throw "Vowel triggered smile at $index" }
    Write-Output "$($labels[$index]) A I U E O = $($face.Vowels)"
}

$count = $lost = $segment = $blink = $mixed = $smile = $speech = $round = $left = $right = 0
foreach ($row in (Import-Csv (Join-Path $motion 'input.csv'))) {
    if ($segment -ne [int]$row.segment) {
        $segment = [int]$row.segment
        $face = [FaceResponse]::new()
        $previous = 0
    }
    $time = [float]$row.time
    Read-FaceChannels $row
    $pitch = ([float]$row.leftEye_x + [float]$row.rightEye_x) / 2 - $pitch0
    $yaw = ([float]$row.leftEye_y + [float]$row.rightEye_y) / 2 - $yaw0
    $face.Advance($row.tracked -eq '1', ($time - $previous), $pitch, $yaw, $weights)
    $previous = $time
    $count++
    if ($row.tracked -eq '0') { $lost++ }
    $mouth = 0
    foreach ($weight in $face.Vowels) {
        if (-not ($weight -ge 0 -and $weight -le 1)) { throw "Bad vowel at $count" }
        $mouth += $weight
    }
    if (-not ($mouth -le 1.00001 -and ($face.Blink + $face.EyeSmile) -le 1.00001 -and
              [Math]::Abs($face.Yaw) -le 9 -and [Math]::Abs($face.Pitch) -le 6)) { throw "Range at $count" }
    if ($segment -eq 3 -and $time -gt 2.5 -and
        ($face.Blink + $face.EyeSmile + $mouth + [Math]::Abs($face.Yaw) + [Math]::Abs($face.Pitch)) -gt .001) {
        throw "Stale face after tracking loss at $time"
    }
    if ($segment -eq 6) {
        if ($time -gt 4.42 -and $time -lt 4.52 -and $face.Blink -gt .5 -and
            $face.EyeSmile -gt .2 -and ($face.Blink + $face.EyeSmile) -gt .95) { $mixed++ }
        if ($time -gt 5.18 -and $time -lt 5.3 -and $face.Blink -gt .95) { $blink++ }
        if ($time -gt 2.8 -and $time -lt 3.3 -and $face.EyeSmile -gt .99 -and $mouth -gt .8) { $smile++ }
    }
    if ($segment -eq 7) {
        if ($face.Yaw -gt 6) { $left++ }
        if ($face.Yaw -lt -4) { $right++ }
        if ($time -gt 16 -and $time -lt 24.5 -and $mouth -gt .35) { $speech++ }
        if ($time -gt 24 -and $time -lt 24.5 -and $face.Vowels[2] -gt .5) { $round++ }
    }
}
Write-Output "samples=$count lost=$lost blink=$blink mixed=$mixed smile=$smile left=$left right=$right speech=$speech round=$round"
if ($count -ne 5699 -or $lost -ne 677 -or $blink -lt 1 -or $mixed -lt 1 -or $smile -lt 20 -or
    $left -lt 1 -or $right -lt 1 -or $speech -lt 60 -or $round -lt 1) { throw 'Replay landmarks missing' }
