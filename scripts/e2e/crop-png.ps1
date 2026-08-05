param([string]$in, [string]$out, [int]$margin = 36)
Add-Type -AssemblyName System.Drawing
$bmp = [System.Drawing.Bitmap]::FromFile($in)
$w = $bmp.Width; $h = $bmp.Height
$bg = $bmp.GetPixel(3, 3)
$contentBottom = 0
# 从底部向上扫描，找到最后一行有内容的位置（行 step 6，列 step 16，命中即停）
for ($y = $h - 1; $y -ge 0; $y -= 6) {
  $hit = $false
  for ($x = 0; $x -lt $w; $x += 16) {
    $p = $bmp.GetPixel($x, $y)
    if ([math]::Abs($p.R - $bg.R) + [math]::Abs($p.G - $bg.G) + [math]::Abs($p.B - $bg.B) -gt 26) { $hit = $true; break }
  }
  if ($hit) { $contentBottom = $y; break }
}
$cropH = [math]::Min($h, $contentBottom + $margin)
if ($cropH -lt 200) { $cropH = $h }
$rect = New-Object System.Drawing.Rectangle 0, 0, $w, $cropH
$crop = $bmp.Clone($rect, $bmp.PixelFormat)
$bmp.Dispose()
$crop.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
$crop.Dispose()
Write-Output "$w x $cropH"
