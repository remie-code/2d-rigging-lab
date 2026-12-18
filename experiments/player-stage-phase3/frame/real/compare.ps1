# Diagnostic plate from check.mjs's straight-alpha PNGs. Preserve source pixel coordinates.
param([Parameter(Mandatory)][ValidatePattern('^run-[a-zA-Z0-9]+$')][string]$Run)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$dir = Join-Path $PSScriptRoot "local/$Run"
$stats = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $dir 'report.json') | ConvertFrom-Json
$bitmap = [System.Drawing.Bitmap]::new(2290, 790)
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$font = [System.Drawing.Font]::new('Yu Gothic UI Semibold', 34, [System.Drawing.GraphicsUnit]::Pixel)
$small = [System.Drawing.Font]::new('Yu Gothic UI', 25, [System.Drawing.GraphicsUnit]::Pixel)
$red = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(184, 49, 45))
$green = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(0, 112, 95))
$gray = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(229, 232, 235))
$ink = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(25, 35, 48))
try {
  $graphics.Clear([System.Drawing.Color]::White)
  $graphics.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
  $panels = @(
    @{ Label = 'neutral'; X = 24; Width = 630; Title = '正面　1080 × 1920'; Color = $ink },
    @{ Label = 'old'; X = 694; Width = 630; Title = '傾き　1080 × 1920'; Color = $red },
    @{ Label = 'wide'; X = 1364; Width = 900; Title = '同じ傾きで左右に各 270 px 拡張　1620 × 1920'; Color = $green }
  )
  foreach ($panel in $panels) {
    $x = $panel.X
    $width = $panel.Width
    $label = $panel.Label
    $graphics.DrawString($panel.Title, $font, $ink, $x, 12)
    $image = [System.Drawing.Image]::FromFile((Join-Path $dir "$label-transparent.png"))
    try {
      # All panels start at the same logical x and y. Clip at each actual right edge.
      $rect = [System.Drawing.Rectangle]::new($x, 76, $width, 640)
      $graphics.FillRectangle($gray, $rect)
      $graphics.SetClip($rect)
      $graphics.DrawImageUnscaled($image, ($x + $width - $image.Width), (76 - 460))
      $graphics.ResetClip()
    } finally { $image.Dispose() }
    $graphics.FillRectangle($panel.Color, ($x + $width), 76, 4, 640)
    $margin = $stats.head.$label.margin
    $caption = if ($label -eq 'old') { '右端で片目が切れる' } else { "頭部の右余白　$margin px" }
    $graphics.DrawString($caption, $small, $panel.Color, $x, 731)
  }
  # Short marks in the margins point to the old boundary without painting over the face.
  $graphics.FillRectangle($red, 1994, 62, 4, 14)
  $graphics.FillRectangle($red, 1994, 716, 4, 14)
  $graphics.DrawString('旧枠の右端 ↑', $small, $red, 1853, 731)
  $bitmap.Save((Join-Path $dir 'comparison.png'), [System.Drawing.Imaging.ImageFormat]::Png)
} finally {
  foreach ($item in @($graphics, $bitmap, $font, $small, $red, $green, $gray, $ink)) { $item.Dispose() }
}
