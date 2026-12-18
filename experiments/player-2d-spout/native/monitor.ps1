param(
    [ValidateRange(1, 86400)][int] $Seconds = 220,
    [ValidateRange(500, 60000)][int] $IntervalMs = 1000
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath "$PSScriptRoot\..\..\..").Path
$out = (New-Item -ItemType Directory -Force -Path "$PSScriptRoot\out").FullName
$log = Join-Path $out ("monitor-{0}-{1}.jsonl" -f [DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss-fff'), $PID)
$cores = [Environment]::ProcessorCount
$previous = @{}

function Read-BenchProcess {
    param([System.Diagnostics.Process] $Process)
    try {
        $name = $Process.ProcessName
        $path = $Process.Path
        if ($name -eq 'electron') {
            if (!$path -or !$path.StartsWith("$root\", [StringComparison]::OrdinalIgnoreCase)) { return }
        } elseif ($path -ne "$out\$name.exe") { return }
        $id = $Process.Id
        $started = $Process.StartTime.ToUniversalTime().ToString('o')
        $cpu = $Process.TotalProcessorTime.TotalSeconds
        $now = $clock.Elapsed.TotalSeconds
        $old = $previous[$id]
        $percent = $null
        if ($old -and $old.started -eq $started -and $now -gt $old.at) {
            $percent = [math]::Round(($cpu - $old.cpu) * 100 / ($now - $old.at) / $cores, 3)
        }
        $previous[$id] = @{ started = $started; cpu = $cpu; at = $now }
        [ordered]@{
            name = $name; pid = $id; startedUtc = $started; cpuSeconds = $cpu
            cpuPercent = $percent; workingSetBytes = $Process.WorkingSet64
            privateBytes = $Process.PrivateMemorySize64
        }
    } catch [System.InvalidOperationException] {
        # The process may exit during the snapshot.
    } finally {
        $Process.Dispose()
    }
}

$info = [System.Diagnostics.ProcessStartInfo]::new()
$info.FileName = (Get-Command nvidia-smi.exe -CommandType Application).Source
$info.Arguments = "--id=0 --loop-ms=$IntervalMs --query-gpu=timestamp,index,utilization.gpu,utilization.memory,utilization.encoder,memory.used --format=csv,noheader,nounits"
$info.UseShellExecute = $false
$info.CreateNoWindow = $true
$info.RedirectStandardOutput = $true
$gpu = [System.Diagnostics.Process]::new()
$gpu.StartInfo = $info
$writer = [IO.StreamWriter]::new($log, $false, [Text.UTF8Encoding]::new($false))
$writer.AutoFlush = $true
$running = $false
try {
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $running = $gpu.Start()
    Write-Output "Monitor log $log"
    $count = 0
    while ($clock.Elapsed.TotalSeconds -lt $Seconds) {
        $next = $gpu.StandardOutput.ReadLineAsync()
        $remaining = [math]::Ceiling($Seconds * 1000 - $clock.Elapsed.TotalMilliseconds)
        if ($remaining -le 0) { break }
        if (!$next.Wait([int][math]::Min($remaining, $IntervalMs + 5000))) {
            if ($clock.Elapsed.TotalSeconds -ge $Seconds) { break }
            throw 'Timed out reading nvidia-smi'
        }
        $line = $next.Result
        if (!$line) { throw 'nvidia-smi stopped unexpectedly' }
        $fields = $line -split ',\s*'
        if ($fields.Count -ne 6 -or $fields[1] -ne '0') { throw "Unexpected nvidia-smi result $line" }
        $utc = [DateTime]::UtcNow.ToString('o')
        $elapsed = [math]::Round($clock.Elapsed.TotalMilliseconds, 2)
        $processes = @(
            foreach ($name in 'probe', 'probe-sync', 'watch', 'electron') {
                foreach ($process in [Diagnostics.Process]::GetProcessesByName($name)) {
                    Read-BenchProcess $process
                }
            }
        )
        $record = [ordered]@{
            utc = $utc; elapsedMs = $elapsed; logicalProcessors = $cores
            gpuLocalTime = $fields[0]; gpuIndex = 0; gpuPercent = [int]$fields[2]
            memoryBusyPercent = [int]$fields[3]; encoderPercent = [int]$fields[4]
            gpuUsedMiB = [int]$fields[5]; processes = $processes
        }
        $writer.WriteLine(($record | ConvertTo-Json -Compress -Depth 4))
        ++$count
    }
    if (!$count) { throw 'No GPU samples' }
    Write-Output "Completed $count samples"
} finally {
    $writer.Dispose()
    if ($running -and !$gpu.HasExited) {
        $gpu.Kill()
        $gpu.WaitForExit()
    }
    $gpu.Dispose()
}
