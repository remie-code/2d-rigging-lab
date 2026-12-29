param([int]$HostId, [int]$StageId, [int]$WorkerId)
$ErrorActionPreference = 'Stop'
$clock = [Diagnostics.Stopwatch]
$targets = @(Get-Process -Id $HostId, $StageId)
if ($WorkerId -gt 0) { $targets += Get-Process -Id $WorkerId }
$targets = @($targets | Sort-Object Id)
$cores = [Environment]::ProcessorCount
$last = 0
$cpu = 0
# Stop if the owning process disappears or no longer consumes the samples.
for ($i = 0; $i -lt 270; ++$i) {
    $sum = 0.0
    foreach ($target in $targets) {
        $target.Refresh()
        if ($target.HasExited) { exit 1 }
        $sum += $target.TotalProcessorTime.TotalSeconds
    }
    $stamp = [long]($clock::GetTimestamp() * 1e6 / $clock::Frequency)
    if ($last) {
        $usage = ($sum - $cpu) * 1e8 / ($stamp - $last) / $cores
        $obs = [bool](Get-Process -Name obs64 -ErrorAction SilentlyContinue)
        [Console]::WriteLine((@{us=$stamp; cpu=$usage; obs=$obs} | ConvertTo-Json -Compress))
    }
    $last = $stamp
    $cpu = $sum
    Start-Sleep -Milliseconds 1000
}
