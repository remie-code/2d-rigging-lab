param(
    [string]$SpoutRoot = $env:SPOUT2_ROOT,
    [switch]$Isolated,
    [switch]$WaitBaseline,
    [switch]$CpuTest
)
$ErrorActionPreference = "Stop"
if ($WaitBaseline -and (!$Isolated -or $CpuTest)) { throw "WaitBaseline requires -Isolated without -CpuTest." }
if (!$SpoutRoot) { throw "Specify -SpoutRoot or SPOUT2_ROOT (Spout2 2.007.017)." }
$sdk = (Resolve-Path -LiteralPath $SpoutRoot).Path
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$vs) { throw "Install Visual Studio C++ x64 build tools and Windows SDK." }
$suffix = if ($CpuTest) { "-cpu" } elseif ($Isolated) { "-isolated" } else { "" }
$out = (New-Item -ItemType Directory -Force -Path "$PSScriptRoot\..\local\native$suffix").FullName
$obj = (New-Item -ItemType Directory -Force -Path "$out\obj").FullName
$encoding = [Text.Encoding]::GetEncoding(28591)

function Read-ReviewedUnit([string]$Path, [string]$Sha256) {
    $source = [IO.File]::ReadAllText($Path, $encoding).Replace("`r`n", "`n")
    $sha = [Security.Cryptography.SHA256]::Create()
    try { $digest = [BitConverter]::ToString($sha.ComputeHash($encoding.GetBytes($source))).Replace('-', '') }
    finally { $sha.Dispose() }
    if ($digest -ne $Sha256) { throw "Unexpected SDK source: $Path" }
    return $source
}

function Edit-ReviewedUnit([string]$Code, [string]$Before, [string]$After) {
    if ([regex]::Matches($Code, [regex]::Escape($Before)).Count -ne 1) { throw "Check SDK patch: $Before" }
    return $Code.Replace($Before, $After)
}

$dx = Read-ReviewedUnit "$sdk\SpoutDX\SpoutDX.cpp" "9092BA39FC71E167298B5908B690E3E3088EA32C0211B8BF35D7D575CEDFAE68"
$names = Read-ReviewedUnit "$sdk\SpoutGL\SpoutSenderNames.cpp" "87DD3715AFDD81CA7BD703850D3BEECA16EE180FA2D34B12EB19742239A22259"
$memory = Read-ReviewedUnit "$sdk\SpoutGL\SpoutSharedMemory.cpp" "A8DEA8D6DB97953102EC1B2750B945C97C996B1B75B0CF053FDA0CEF59ADF35C"
$frame = Read-ReviewedUnit "$sdk\SpoutGL\SpoutFrameCount.cpp" "222319A8D9E898EE489C0B75D36EABC6E09E5D08BE0DEEE9CC40615F5D1087FD"
# WAIT_ABANDONED grants ownership even though the protected data may be inconsistent.
# Reject this attempt and return the mutex so that a new inspection can proceed.
$memory = Edit-ReviewedUnit $memory 'if (waitResult != WAIT_OBJECT_0) {' 'if (waitResult != WAIT_OBJECT_0) { if (waitResult == WAIT_ABANDONED) ReleaseMutex(m_hMutex);'
$frame = Edit-ReviewedUnit $frame 'SpoutLogError("spoutFrameCount::CheckAccess - WAIT_ABANDONED");' 'ReleaseMutex(m_hAccessMutex);'
# Capture the actual wait result before the SDK reduces it to false.
$wait = 'const DWORD dwWaitResult = WaitForSingleObject(m_hAccessMutex, 67);'
$frame = Edit-ReviewedUnit $frame $wait ($wait + @'

    if (dwWaitResult != WAIT_OBJECT_0) {
        extern void StageWaitFailed(DWORD, DWORD);
        StageWaitFailed(dwWaitResult, dwWaitResult == WAIT_FAILED ? GetLastError() : 0);
    }
'@)
$dx = Edit-ReviewedUnit $dx 'sendernames.CleanSenders();' '// Do not sweep other stages.'
# Never delete a peer or write a sender mapping after a failed registration.
$names = Edit-ReviewedUnit $names "cleanSenderSet();`n`t`treadSenderSetFromBuffer(pBuf, SenderNames, m_MaxSenders);`n`t`tret = SenderNames.insert(Sendername);" "m_senderNames.Unlock(); return false;"
$names = Edit-ReviewedUnit $names "`t`tm_senderNames.Unlock();`n`t`treturn true;`n`t}`n`n`t// Check for name" "`t`tm_senderNames.Unlock();`n`t`treturn false;`n`t}`n`n`t// Check for name"
# Keep registration, mapping creation and rollback atomic with respect to other SDK clients.
$names = Edit-ReviewedUnit $names 'RegisterSenderName(sendername, true);' @'
if (!CreateSenderSet() || !m_senderNames.Lock()) return false;
    struct UnlockList {
        SpoutSharedMemory& list;
        ~UnlockList() { list.Unlock(); }
    } guard{m_senderNames};
    if (!RegisterSenderName(sendername, true)) return false;
'@
$names = Edit-ReviewedUnit $names "if (!UpdateSender(sendername, width, height, hSharehandle, dwFormat))`n`t`treturn false;" 'if (!UpdateSender(sendername, width, height, hSharehandle, dwFormat)) { ReleaseSenderName(sendername); return false; }'
$names = Edit-ReviewedUnit $names "if (result == SPOUT_CREATE_FAILED) {`n`t`t`tdelete senderInfoMem;`n`t`t`tm_senderNames.Unlock();" 'if (result != SPOUT_CREATE_SUCCESS) { delete senderInfoMem;'
# Under the sender-set lock, leave any existing selection untouched, even if unreadable.
$names = Edit-ReviewedUnit $names 'SetActiveSender(Sendername);' 'if (SenderNames.size() == 1) setActiveSenderName(Sendername);'
$names = Edit-ReviewedUnit $names '|| SenderNames.size() == 1' ''
$registry = @('SpoutSenderNames', 'ActiveSenderName')
$keys = if ($CpuTest) {
    $id = [Guid]::NewGuid().ToString("N")
    @("StageCpuList$id", "StageCpuActive$id")
} elseif ($Isolated) { @('RiggingLabPhase2SenderList', 'RiggingLabPhase2Active') } else { $registry }
foreach ($method in 'm_senderNames.Create("SpoutSenderNames",', 'm_activeSender.Create("ActiveSenderName",', 'm_activeSender.Open("ActiveSenderName")') {
    $replacement = $method.Replace($registry[0], $keys[0]).Replace($registry[1], $keys[1])
    $names = Edit-ReviewedUnit $names $method $replacement
}
[IO.File]::WriteAllText("$obj\SpoutDX.cpp", $dx, $encoding)
[IO.File]::WriteAllText("$obj\SpoutSenderNames.cpp", $names, $encoding)
[IO.File]::WriteAllText("$obj\SpoutSharedMemory.cpp", $memory, $encoding)
[IO.File]::WriteAllText("$obj\SpoutFrameCount.cpp", $frame, $encoding)
$target = if ($CpuTest) { "StageCpu.exe" } else { "StageSpout.dll" }
Push-Location -LiteralPath $obj
try {
    $options = @(
        '/nologo /std:c++17 /EHsc /O2 /MT /source-charset:.1252'
        '/DSPOUT_BUILD_STATIC /DNOMINMAX /DWIN32 /D_WINDOWS /wd4244 /wd4267 /wd4996'
        if ($Isolated -or $CpuTest) { '/DRIGGINGLAB_ISOLATED' }
        if ($WaitBaseline) { '/DSTAGE_WAIT_BASELINE' }
        if ($CpuTest) { '/DSTAGE_CPU_TEST' }
        if (!$CpuTest) { '/LD' }
        "/I`"$sdk\SpoutDX`" /I`"$sdk\SpoutGL`" `"$PSScriptRoot\sender.cpp`" SpoutDX.cpp SpoutSenderNames.cpp"
        if ($CpuTest) { "`"$PSScriptRoot\test.cpp`"" }
        'SpoutSharedMemory.cpp SpoutFrameCount.cpp'
        foreach ($unit in 'SpoutCopy', 'SpoutDirectX', 'SpoutUtils') {
            "`"$sdk\SpoutGL\$unit.cpp`""
        }
        "/Fe:$target /link /MANIFEST:EMBED d3d11.lib dxgi.lib dxguid.lib d3d9.lib opengl32.lib winmm.lib"
        'comctl32.lib psapi.lib shell32.lib user32.lib advapi32.lib gdi32.lib ole32.lib'
    )
    $options | Set-Content -LiteralPath 'build.rsp' -Encoding Unicode
    & $env:ComSpec /d /c "call `"$vs\VC\Auxiliary\Build\vcvars64.bat`" && cl @build.rsp"
    if ($LASTEXITCODE -ne 0) { throw "StageSpout build failed ($LASTEXITCODE)." }
    $binary = [IO.File]::ReadAllText("$obj\$target", $encoding)
    foreach ($key in $registry + $keys + @('RiggingLabPhase2SenderList', 'RiggingLabPhase2Active')) {
        if ($binary.Contains($key + [char]0) -ne ($key -in $keys)) { throw "Unexpected registry key: $key" }
    }
    if ($CpuTest) {
        & "$obj\$target"
        if ($LASTEXITCODE -ne 0) { throw "StageSpout CPU test failed ($LASTEXITCODE)." }
        & "$obj\$target" owner
        if ($LASTEXITCODE -ne 0) { throw "StageSpout ownership test failed ($LASTEXITCODE)." }
    } else {
        $notice = [regex]::Match($dx, '(?s)Copyright \(c\) 2014-2025.*?OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE\.').Value
        $frameNotice = [regex]::Match($frame, '(?s)Copyright \(c\) 2019-2025.*?OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE\.').Value
        if (!$notice -or !$frameNotice) { throw "Missing SDK notice" }
        $license = [IO.File]::ReadAllText("$sdk\LICENSE") + "`n`nSpoutDX.cpp, SpoutSenderNames.cpp and SpoutSharedMemory.cpp`n" + $notice + "`n`nSpoutFrameCount.cpp`n" + $frameNotice
        [IO.File]::WriteAllText("$out\Spout2-LICENSE.txt", $license, [Text.UTF8Encoding]::new($false))
        Copy-Item -LiteralPath $target -Destination $out
    }
} finally { Pop-Location }
