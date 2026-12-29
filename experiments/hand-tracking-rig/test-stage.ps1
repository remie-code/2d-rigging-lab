param(
    [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{32}$')][string]$Build,
    [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{32}$')][string]$Model
)
. "$PSScriptRoot/private-root.ps1"
$exe = "$private\$Build\apps\player-3d\local\build\Stage3D.exe"
$path = "$private\$Model\fingers\remie\model.stage3d.json"
$modelInfo = Get-Content -Encoding UTF8 -Raw $path | ConvertFrom-Json
$observation = Get-Content -Encoding UTF8 -Raw "$PSScriptRoot\..\..\discussion\runtime-player\architecture\hand-observation-v1.json" | ConvertFrom-Json
$work = (New-Item -ItemType Directory -Path (Join-Path $private ('smoke-' + [guid]::NewGuid().ToString('N')))).FullName
Write-Output $work
$session = [guid]::NewGuid().ToString("N")
$token = [guid]::NewGuid().ToString("N")
$server = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
$server.Start()
$port = $server.LocalEndpoint.Port
$start = [Diagnostics.ProcessStartInfo]::new($exe)
$start.WorkingDirectory = $work
$start.UseShellExecute = $false
$start.CreateNoWindow = $true
$start.WindowStyle = 'Hidden'
$start.Environment['STAGE_TOKEN'] = $token
$start.Arguments = "-batchmode -force-d3d11 -logFile $work\unity.log -stagePort $port -stageSession $session"
function Send-StageRequest([int]$seq, [string]$type, [hashtable]$fields) {
    $message = @{v=1; session=$session; seq=$seq; type=$type} + $fields
    $writer.WriteLine(($message | ConvertTo-Json -Depth 12 -Compress))
}
function Read-StageReply([string]$type, [int]$seq, [int]$reply) {
    $msg = $reader.ReadLine() | ConvertFrom-Json
    if ($msg.type -cne $type -or $msg.session -cne $session -or $msg.seq -ne $seq -or
        ($reply -and $msg.replyTo -ne $reply)) { throw "Unexpected reply for $type" }
    return $msg
}
try {
    $process = [Diagnostics.Process]::Start($start)
    $accept = $server.AcceptTcpClientAsync()
    if (!$accept.Wait(30000)) { throw 'No stage connection' }
    $client = $accept.Result
    $client.ReceiveTimeout = 30000
    $client.NoDelay = $true
    $stream = $client.GetStream()
    $reader = [IO.StreamReader]::new($stream)
    $writer = [IO.StreamWriter]::new($stream, [Text.UTF8Encoding]::new($false))
    $writer.NewLine = [char]10
    $writer.AutoFlush = $true
    if ((Read-StageReply hello 1 0).token -cne $token) { throw 'Stage auth failed' }
    Send-StageRequest 1 configure @{
        manifestPath=$path; modelId=$modelInfo.modelId; sha256=$modelInfo.sha256; senderName="RiggingLab-Stage-test-$session"
        revision=0; previewVisible=$false
        frame=@{logicalWidth=1080; logicalHeight=1920; pixelWidth=720; pixelHeight=1280}
        view=@{coordinateSpace='stage-frame-center-v2'; zoomScale=1; pan=@{x=0; y=0}}
    }
    $ready = Read-StageReply ready 2 1
    if (!$ready.supportsHandTracking -or $ready.enabled) { throw 'Missing capability or unexpected output' }
    foreach ($seq in 2..9) {
        $stamp = [long][math]::Floor([Diagnostics.Stopwatch]::GetTimestamp() * 1e6 / [Diagnostics.Stopwatch]::Frequency)
        $observation.captureUs = $stamp
        $observation.left.lastDetectedUs = $stamp
        $observation.right.lastDetectedUs = $stamp - 33333
        $observation.seq = $seq
        Send-StageRequest $seq handInput @{observation=$observation; motionMirror=$false}
        $ack = (Read-StageReply handAck ($seq + 1) $seq).ack
        if ($ack.generation -ne 1 -or $ack.seq -ne $seq) { throw 'Bad hand ACK' }
        Start-Sleep -Milliseconds 30
    }
    Send-StageRequest 10 handStop @{generation=1}
    Send-StageRequest 11 ping @{}
    $null = Read-StageReply pong 11 11
    Send-StageRequest 12 stop @{}
    $null = Read-StageReply stopped 12 12
    if (!$process.WaitForExit(10000) -or $process.ExitCode -ne 0) { throw 'Stage did not exit cleanly' }
    'PASS: product ready, QPC hand observations, ACK, hand stop, render heartbeat and shutdown' |
        Tee-Object -FilePath "$work\result.txt"
} finally {
    if ($client) { $client.Dispose() }
    $server.Stop()
    if ($process -and !$process.HasExited -and !$process.WaitForExit(5000)) { $process.Kill() }
}
