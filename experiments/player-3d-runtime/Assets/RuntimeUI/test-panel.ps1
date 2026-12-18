# Compile against the installed managed assemblies. No Unity process, receiver or sender.
$ErrorActionPreference = 'Stop'
$managed = 'C:/Program Files/Unity/Hub/Editor/2022.3.22f1/Editor/Data/Managed/UnityEngine'
$modules = 'Core', 'IMGUI', 'TextRendering' | ForEach-Object {
    Join-Path $managed "UnityEngine.$($_)Module.dll"
}
$source = Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot 'RuntimePanel.cs')
$test = @'
public static class PanelTests
{
    public static object Layout(int width) => new RuntimePanel.Layout(width);

    public static void Run()
    {
        for (int i = 0; i < 8; ++i)
            if (RuntimePanel.CanCalibrate((i & 1) != 0, (i & 2) != 0, (i & 4) != 0) != (i == 3))
                throw new Exception("calibration state " + i);
        foreach (string status in new[] { "受信失敗", "送信失敗", "保存失敗", "信号途絶", "エラー",
                                          "校正中断", "設定を読み込めず初期値に戻しました" })
            if (!RuntimePanel.Error(status)) throw new Exception(status);
        if (RuntimePanel.Error("受信中　60 Hz") || RuntimePanel.Height != 96) throw new Exception("status/height");
    }
}
'@
Add-Type -TypeDefinition ($source + "`n" + $test) -ReferencedAssemblies ($modules + 'netstandard.dll')
Add-Type -Path $modules
[PanelTests]::Run()

# GDI+ is an estimate of the Win32 font metrics. Check both sides of each breakpoint.
$bitmap = [System.Drawing.Bitmap]::new(1, 1)
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
function Test-PanelText([string] $text, [int] $size, [int] $space) {
    $font = [System.Drawing.Font]::new('Meiryo', $size, [System.Drawing.GraphicsUnit]::Pixel)
    try {
        $box = $graphics.MeasureString($text, $font, 9999, [System.Drawing.StringFormat]::GenericTypographic)
        if ($box.Width -gt $space) { throw "$width px / $text needs $($box.Width) px in $space px" }
    } finally { $font.Dispose() }
}
try {
    foreach ($width in 320, 359, 360, 439, 440, 559, 560, 600, 788, 1920) {
        $ui = [PanelTests]::Layout($width)
        Test-PanelText 'ライブ' ($ui.Size - 1) $ui.Badge
        Test-PanelText '記録を再生' $ui.Size $ui.ModeWidth
        Test-PanelText '正面校正' $ui.Size $ui.ModeWidth
        Test-PanelText 'Spout2 を開始' $ui.Size $ui.SendWidth
        Test-PanelText '終了' $ui.Size $ui.QuitWidth
        if ($ui.Sender) { Test-PanelText 'Spout2 送信中' 15 $ui.Sender }
        $size = if ($width -eq 600) { 16 } else { 12 }
        Test-PanelText '受信失敗　再生に切り替えてから再試行' $size $ui.StatusWidth
        Test-PanelText '未受信　iPhone の送信を待っています' $size $ui.StatusWidth
        if ($width -eq 600) { Test-PanelText '保存失敗　今回の変更は次回に引き継げません' $size $ui.StatusWidth }
    }
} finally {
    $graphics.Dispose()
    $bitmap.Dispose()
}
'PASS 8 calibration states, error labels, 10 panel widths (320..1920 px)'
