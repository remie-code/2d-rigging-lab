param([int]$Owner, [int]$IntervalSeconds = 1, [int]$SampleCount = 5)
$ErrorActionPreference = 'Stop'
$process = Get-Process -Id $Owner
$cores = [Environment]::ProcessorCount
$watch = [Diagnostics.Stopwatch]::new()
function Start-Sampling {
    $process.Refresh()
    $script:cpu = $process.TotalProcessorTime
    $watch.Start()
    [Console]::WriteLine("ready")
}
$gpu = @()
$memory = @()
$dedicated = @()
$shared = @()
$reason = $null
$handles = @()
try {
    Get-Counter -Counter '\GPU Engine(*)\Utilization Percentage',
                         '\GPU Process Memory(*)\Dedicated Usage',
                         '\GPU Process Memory(*)\Shared Usage' -SampleInterval $IntervalSeconds -MaxSamples ($SampleCount + 1) |
        ForEach-Object {
            if (-not $watch.IsRunning) { Start-Sampling; return }
            $process.Refresh()
            $memory += $process.WorkingSet64 / 1MB
            $handles += $process.HandleCount
            $prefix = "pid_$($Owner)_"
            $samples = @(foreach ($sample in $_.CounterSamples) {
                if ($sample.InstanceName.StartsWith($prefix)) { $sample }
            })
            $engine = @($samples | Where-Object { $_.Path -like '*\utilization percentage' })
            if ($engine.Count -gt 0) {
                $gpu += ($engine | Measure-Object -Property CookedValue -Maximum).Maximum
                $dedicated += ($samples | Where-Object { $_.Path -like '*\dedicated usage' } |
                    Measure-Object -Property CookedValue -Sum).Sum / 1MB
                $shared += ($samples | Where-Object { $_.Path -like '*\shared usage' } |
                    Measure-Object -Property CookedValue -Sum).Sum / 1MB
            }
        }
} catch {
    $reason = $_.FullyQualifiedErrorId
    if (-not $watch.IsRunning) { Start-Sampling }
    $target = 1000 * $SampleCount * $IntervalSeconds
    if ($watch.ElapsedMilliseconds -lt $target) { Start-Sleep -Milliseconds ($target - $watch.ElapsedMilliseconds) }
}
$process.Refresh()
$delta = ($process.TotalProcessorTime - $cpu).TotalMilliseconds
$elapsed = $watch.Elapsed.TotalMilliseconds
[pscustomobject]@{
    durationMs = [math]::Round($elapsed)
    logicalCPUs = $cores
    cpuMs = [math]::Round($delta, 2)
    cpuPercent = [math]::Round(100 * $delta / $elapsed / $cores, 3)
    lastWorkingMiB = [math]::Round($process.WorkingSet64 / 1MB, 1)
    maxSampledWorkingMiB = ($memory | Measure-Object -Maximum).Maximum
    gpuSamples = $gpu.Length
    meanBusiestEnginePercent = ($gpu | Measure-Object -Average).Average
    maxDedicatedMiB = ($dedicated | Measure-Object -Maximum).Maximum
    maxSharedMiB = ($shared | Measure-Object -Maximum).Maximum
    counterError = $reason
    maxBusiestEnginePercent = ($gpu | Measure-Object -Maximum).Maximum
    firstMidLastDedicatedMiB = @($dedicated[0], $dedicated[[math]::Floor($dedicated.Length / 2)], $dedicated[-1])
    firstMidLastSharedMiB = @($shared[0], $shared[[math]::Floor($shared.Length / 2)], $shared[-1])
    firstMidLastHandles = @($handles[0], $handles[[math]::Floor($handles.Length / 2)], $handles[-1])
    maxHandles = ($handles | Measure-Object -Maximum).Maximum
} | ConvertTo-Json -Compress
