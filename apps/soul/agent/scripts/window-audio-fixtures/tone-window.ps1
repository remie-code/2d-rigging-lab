param([int]$Frequency, [string]$Title, [string]$Flag, [string]$ChildFlag, [string]$DuplicateFlag)
Add-Type -AssemblyName System.Windows.Forms
$stream = New-Object IO.MemoryStream
$writer = New-Object IO.BinaryWriter($stream)
$writer.Write([Text.Encoding]::ASCII.GetBytes('RIFF'))
$writer.Write([int]88236)
$writer.Write([Text.Encoding]::ASCII.GetBytes('WAVEfmt '))
$writer.Write([int]16)
$writer.Write([int16]1)
$writer.Write([int16]1)
$writer.Write([int]44100)
$writer.Write([int]88200)
$writer.Write([int16]2)
$writer.Write([int16]16)
$writer.Write([Text.Encoding]::ASCII.GetBytes('data'))
$writer.Write([int]88200)
for ($i = 0; $i -lt 44100; $i++) {
    $writer.Write([int16](1200 * [Math]::Sin(2 * [Math]::PI * $i * $Frequency / 44100)))
}
$stream.Position = 0
$player = New-Object Media.SoundPlayer($stream)
$form = New-Object Windows.Forms.Form
$form.Text = $Title
$form.Width = 240
$form.Height = 100
$form.Show()
if ($DuplicateFlag) {
    $duplicate = New-Object Windows.Forms.Form
    $duplicate.Text = $Title
    $duplicate.Show()
}
if ($ChildFlag) {
    $arguments = '-NoProfile -NonInteractive -Sta -ExecutionPolicy Bypass -File "{0}" 719 "{1}" "{2}"' -f $PSCommandPath, ($Title + ' child'), $ChildFlag
    $child = Start-Process powershell.exe -ArgumentList $arguments -WindowStyle Hidden -PassThru
    [Console]::WriteLine("CHILD $($child.Id)")
}
[Console]::WriteLine("WINDOW $PID $($form.Handle.ToInt64()) $((Get-Process -Id $PID).StartTime.ToFileTimeUtc())")
$playing = $false
$timer = New-Object Windows.Forms.Timer
$timer.Interval = 50
$timer.Add_Tick({
    if ($DuplicateFlag -and -not $duplicate.IsDisposed) {
        $duplicateState = Get-Content -LiteralPath $DuplicateFlag -ErrorAction SilentlyContinue
        if ($duplicateState -eq 'minimize') { $duplicate.WindowState = 'Minimized' }
        if ($duplicateState -eq 'close') { $duplicate.Close() }
    }
    $state = Get-Content -LiteralPath $Flag -ErrorAction SilentlyContinue
    if ($state -eq 'close') { $form.Close(); return }
    if ($state -eq 'minimize') { $form.WindowState = 'Minimized' }
    $wanted = $state -eq 'play' -or $state -eq 'minimize'
    if ($wanted -and -not $script:playing) { $player.PlayLooping() }
    if (-not $wanted -and $script:playing) { $player.Stop() }
    $script:playing = $wanted
})
$timer.Start()
[Windows.Forms.Application]::Run($form)

# Keep the process alive after its HWND disappears.
Start-Sleep -Seconds 30
