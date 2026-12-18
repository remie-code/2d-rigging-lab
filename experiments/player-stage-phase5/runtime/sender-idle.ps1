param([Parameter(Mandatory)][ValidatePattern('^test-[a-f0-9-]{36}$')][string]$Slot)
$ErrorActionPreference = 'Stop'
# OpenExisting with read-only access cannot create, register or remove a sender.
foreach ($name in 'SpoutSenderNames', 'ActiveSenderName', "RiggingLab-Stage-$Slot") {
    try {
        $handle = [IO.MemoryMappedFiles.MemoryMappedFile]::OpenExisting(
            $name, [IO.MemoryMappedFiles.MemoryMappedFileRights]::Read)
        $handle.Dispose()
        throw 'Spout mapping present'
    } catch [System.IO.FileNotFoundException] {
        continue
    }
}
'true'
