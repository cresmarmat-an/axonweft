<#
    Generates spec-compliant Windows multi-resolution ICO files (DIB frames for <=128px,
    PNG frame for 256px) and 24-bit uncompressed RGB BMP setup wizard artwork for both
    NSIS (sidebar + header) and WiX MSI (welcome/exit dialog + top banner) installers
    from the official Axonweft app icon.
#>
[CmdletBinding()]
param(
    [string]$PreviewDir = ''
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$repoRoot = Split-Path -Parent $PSScriptRoot
$iconsDir = Join-Path $repoRoot 'src-tauri\icons'
$nsisDir = Join-Path $repoRoot 'src-tauri\nsis'
$wixDir = Join-Path $repoRoot 'src-tauri\wix'

New-Item -ItemType Directory -Force -Path $nsisDir | Out-Null
New-Item -ItemType Directory -Force -Path $wixDir | Out-Null

$sourcePng = Join-Path $iconsDir 'icon.png'
if (-not (Test-Path -LiteralPath $sourcePng)) {
    throw "Official Axonweft icon not found at $sourcePng"
}

$sourceImg = [System.Drawing.Bitmap]::FromFile($sourcePng)

function New-ResizedIcon {
    param(
        [System.Drawing.Image]$Image,
        [int]$Size
    )
    $bmp = New-Object System.Drawing.Bitmap($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)
    $g.DrawImage($Image, (New-Object System.Drawing.Rectangle(0, 0, $Size, $Size)))
    $g.Dispose()
    return $bmp
}

function ConvertTo-IcoDibFrame {
    param(
        [System.Drawing.Bitmap]$Bitmap
    )
    $w = $Bitmap.Width
    $h = $Bitmap.Height
    $andStride = [int]([Math]::Floor(($w + 31) / 32) * 4)
    $xorSize = $w * $h * 4
    $andSize = $andStride * $h

    $ms = New-Object System.IO.MemoryStream
    $bw = New-Object System.IO.BinaryWriter($ms)

    $bw.Write([UInt32]40)
    $bw.Write([Int32]$w)
    $bw.Write([Int32]($h * 2))
    $bw.Write([UInt16]1)
    $bw.Write([UInt16]32)
    $bw.Write([UInt32]0)
    $bw.Write([UInt32]($xorSize + $andSize))
    $bw.Write([Int32]0)
    $bw.Write([Int32]0)
    $bw.Write([UInt32]0)
    $bw.Write([UInt32]0)

    $andBuf = New-Object byte[] $andSize
    for ($y = $h - 1; $y -ge 0; $y--) {
        $rowOff = ($h - 1 - $y) * $andStride
        for ($x = 0; $x -lt $w; $x++) {
            $c = $Bitmap.GetPixel($x, $y)
            $bw.Write([byte]$c.B)
            $bw.Write([byte]$c.G)
            $bw.Write([byte]$c.R)
            $bw.Write([byte]$c.A)
            if ($c.A -eq 0) {
                $byteIdx = $rowOff + [int][Math]::Floor($x / 8)
                $bitMask = [byte](1 -shl (7 - ($x % 8)))
                $andBuf[$byteIdx] = $andBuf[$byteIdx] -bor $bitMask
            }
        }
    }
    $bw.Write($andBuf)
    $bw.Flush()
    $bytes = $ms.ToArray()
    $bw.Dispose()
    $ms.Dispose()
    return ,$bytes
}

function ConvertTo-IcoPngFrame {
    param(
        [System.Drawing.Bitmap]$Bitmap
    )
    $ms = New-Object System.IO.MemoryStream
    $Bitmap.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $bytes = $ms.ToArray()
    $ms.Dispose()
    return ,$bytes
}

function Write-SpecCompliantIco {
    param(
        [System.Drawing.Image]$Image,
        [string]$OutPath
    )
    $sizes = @(16, 24, 32, 48, 64, 128, 256)
    $frames = New-Object System.Collections.ArrayList
    foreach ($sz in $sizes) {
        $resized = New-ResizedIcon -Image $Image -Size $sz
        try {
            if ($sz -ge 256) {
                $data = ConvertTo-IcoPngFrame -Bitmap $resized
            } else {
                $data = ConvertTo-IcoDibFrame -Bitmap $resized
            }
            [void]$frames.Add(@{ Size = $sz; Data = $data })
        } finally {
            $resized.Dispose()
        }
    }

    $ms = New-Object System.IO.MemoryStream
    $bw = New-Object System.IO.BinaryWriter($ms)
    $bw.Write([UInt16]0)
    $bw.Write([UInt16]1)
    $bw.Write([UInt16]$frames.Count)

    $offset = 6 + ($frames.Count * 16)
    foreach ($frame in $frames) {
        $bDim = if ($frame.Size -ge 256) { [byte]0 } else { [byte]$frame.Size }
        $bw.Write($bDim)
        $bw.Write($bDim)
        $bw.Write([byte]0)
        $bw.Write([byte]0)
        $bw.Write([UInt16]1)
        $bw.Write([UInt16]32)
        $bw.Write([UInt32]$frame.Data.Length)
        $bw.Write([UInt32]$offset)
        $offset += $frame.Data.Length
    }
    foreach ($frame in $frames) {
        $bw.Write([byte[]]$frame.Data)
    }
    $bw.Flush()
    [System.IO.File]::WriteAllBytes($OutPath, $ms.ToArray())
    $bw.Dispose()
    $ms.Dispose()
}

function Draw-SidebarPanel {
    param(
        [System.Drawing.Graphics]$Graphics,
        [System.Drawing.Image]$LogoImage,
        [int]$PanelWidth,
        [int]$PanelHeight
    )
    $rect = New-Object System.Drawing.Rectangle(0, 0, $PanelWidth, $PanelHeight)
    $topColor = [System.Drawing.Color]::FromArgb(255, 11, 22, 40)
    $bottomColor = [System.Drawing.Color]::FromArgb(255, 7, 14, 26)
    $bgBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        $rect,
        $topColor,
        $bottomColor,
        [System.Drawing.Drawing2D.LinearGradientMode]::Vertical
    )
    $Graphics.FillRectangle($bgBrush, $rect)
    $bgBrush.Dispose()

    $glowPath = New-Object System.Drawing.Drawing2D.GraphicsPath
    $glowPath.AddEllipse(8, 36, ($PanelWidth - 16), 160)
    $glowBrush = New-Object System.Drawing.Drawing2D.PathGradientBrush($glowPath)
    $glowBrush.CenterColor = [System.Drawing.Color]::FromArgb(72, 30, 96, 178)
    $glowBrush.SurroundColors = @([System.Drawing.Color]::FromArgb(0, 11, 22, 40))
    $Graphics.FillPath($glowBrush, $glowPath)
    $glowBrush.Dispose()
    $glowPath.Dispose()

    $iconSize = 108
    $iconX = [int](($PanelWidth - $iconSize) / 2)
    $iconY = 62
    $Graphics.DrawImage($LogoImage, (New-Object System.Drawing.Rectangle($iconX, $iconY, $iconSize, $iconSize)))

    $titleFont = New-Object System.Drawing.Font('Segoe UI', 16.5, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Point)
    $titleBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 248, 250, 252))
    $sf = New-Object System.Drawing.StringFormat
    $sf.Alignment = [System.Drawing.StringAlignment]::Center
    $sf.LineAlignment = [System.Drawing.StringAlignment]::Near

    $titleRect = New-Object System.Drawing.RectangleF(0, 186, $PanelWidth, 34)
    $Graphics.DrawString('Axonweft', $titleFont, $titleBrush, $titleRect, $sf)

    $subFont = New-Object System.Drawing.Font('Segoe UI', 8.5, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Point)
    $subBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 148, 176, 212))
    $subRect = New-Object System.Drawing.RectangleF(0, 220, $PanelWidth, 22)
    $Graphics.DrawString('Setup', $subFont, $subBrush, $subRect, $sf)

    $subBrush.Dispose()
    $subFont.Dispose()
    $sf.Dispose()
    $titleBrush.Dispose()
    $titleFont.Dispose()
}

function Save-Verified24BitBmp {
    param(
        [System.Drawing.Bitmap]$Bitmap,
        [string]$OutPath,
        [string]$PreviewPngPath = ''
    )
    $Bitmap.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Bmp)
    if (-not [string]::IsNullOrWhiteSpace($PreviewPngPath)) {
        $previewParent = Split-Path -Parent $PreviewPngPath
        if (-not [string]::IsNullOrWhiteSpace($previewParent)) {
            New-Item -ItemType Directory -Force -Path $previewParent | Out-Null
        }
        $Bitmap.Save($PreviewPngPath, [System.Drawing.Imaging.ImageFormat]::Png)
    }

    $raw = [System.IO.File]::ReadAllBytes($OutPath)
    $magic = [System.Text.Encoding]::ASCII.GetString($raw, 0, 2)
    $dibSize = [BitConverter]::ToUInt32($raw, 14)
    $width = [BitConverter]::ToInt32($raw, 18)
    $height = [BitConverter]::ToInt32($raw, 22)
    $bpp = [BitConverter]::ToUInt16($raw, 28)
    $compression = [BitConverter]::ToUInt32($raw, 30)

    if ($magic -ne 'BM' -or $dibSize -ne 40 -or $bpp -ne 24 -or $compression -ne 0) {
        throw "Invalid BMP format for $OutPath (magic=$magic dib=$dibSize bpp=$bpp comp=$compression)"
    }
    Write-Host "BMP_OK=$(Split-Path -Leaf $OutPath) ${width}x${height} ${bpp}bpp BI_RGB ($($raw.Length) bytes)"
}

try {
    $iconIcoPath = Join-Path $iconsDir 'icon.ico'
    Write-SpecCompliantIco -Image $sourceImg -OutPath $iconIcoPath
    $axonIcoPath = Join-Path $iconsDir 'axonweft.ico'
    if (Test-Path -LiteralPath $axonIcoPath) {
        Copy-Item -LiteralPath $iconIcoPath -Destination $axonIcoPath -Force
    }
    $assetsIcoPath = Join-Path $repoRoot 'assets\icons\axonweft.ico'
    if (Test-Path -LiteralPath $assetsIcoPath) {
        Copy-Item -LiteralPath $iconIcoPath -Destination $assetsIcoPath -Force
    }

    $icoRaw = [System.IO.File]::ReadAllBytes($iconIcoPath)
    $icoCount = [BitConverter]::ToUInt16($icoRaw, 4)
    Write-Host "ICO_OK=icon.ico frames=$icoCount bytes=$($icoRaw.Length)"
    for ($i = 0; $i -lt $icoCount; $i++) {
        $off = 6 + ($i * 16)
        $w = if ($icoRaw[$off] -eq 0) { 256 } else { [int]$icoRaw[$off] }
        $sz = [BitConverter]::ToUInt32($icoRaw, $off + 8)
        $imgOff = [BitConverter]::ToUInt32($icoRaw, $off + 12)
        $isPng = ($icoRaw[$imgOff] -eq 0x89 -and $icoRaw[$imgOff + 1] -eq 0x50)
        $kind = if ($isPng) { 'PNG' } else { 'DIB' }
        Write-Host "  ICO_FRAME[$i]=${w}x${w} $kind ($sz bytes)"
    }

    $sidebarBmp = New-Object System.Drawing.Bitmap(164, 314, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $g = [System.Drawing.Graphics]::FromImage($sidebarBmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    Draw-SidebarPanel -Graphics $g -LogoImage $sourceImg -PanelWidth 164 -PanelHeight 314
    $g.Dispose()
    $prevSidebar = if ($PreviewDir) { Join-Path $PreviewDir 'nsis-sidebar.png' } else { '' }
    Save-Verified24BitBmp -Bitmap $sidebarBmp -OutPath (Join-Path $nsisDir 'sidebar.bmp') -PreviewPngPath $prevSidebar
    $sidebarBmp.Dispose()

    $headerBmp = New-Object System.Drawing.Bitmap(150, 57, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $g = [System.Drawing.Graphics]::FromImage($headerBmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.Clear([System.Drawing.Color]::White)
    $g.DrawImage($sourceImg, (New-Object System.Drawing.Rectangle(97, 8, 41, 41)))
    $g.Dispose()
    $prevHeader = if ($PreviewDir) { Join-Path $PreviewDir 'nsis-header.png' } else { '' }
    Save-Verified24BitBmp -Bitmap $headerBmp -OutPath (Join-Path $nsisDir 'header.bmp') -PreviewPngPath $prevHeader
    $headerBmp.Dispose()

    $dialogBmp = New-Object System.Drawing.Bitmap(493, 312, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $g = [System.Drawing.Graphics]::FromImage($dialogBmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    $g.Clear([System.Drawing.Color]::White)
    Draw-SidebarPanel -Graphics $g -LogoImage $sourceImg -PanelWidth 164 -PanelHeight 312
    $sepPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 203, 213, 225), 1)
    $g.DrawLine($sepPen, 164, 0, 164, 312)
    $sepPen.Dispose()
    $g.Dispose()
    $prevDialog = if ($PreviewDir) { Join-Path $PreviewDir 'wix-dialog.png' } else { '' }
    Save-Verified24BitBmp -Bitmap $dialogBmp -OutPath (Join-Path $wixDir 'dialog.bmp') -PreviewPngPath $prevDialog
    $dialogBmp.Dispose()

    $bannerBmp = New-Object System.Drawing.Bitmap(493, 58, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $g = [System.Drawing.Graphics]::FromImage($bannerBmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.Clear([System.Drawing.Color]::White)
    $g.DrawImage($sourceImg, (New-Object System.Drawing.Rectangle(439, 8, 42, 42)))
    $g.Dispose()
    $prevBanner = if ($PreviewDir) { Join-Path $PreviewDir 'wix-banner.png' } else { '' }
    Save-Verified24BitBmp -Bitmap $bannerBmp -OutPath (Join-Path $wixDir 'banner.bmp') -PreviewPngPath $prevBanner
    $bannerBmp.Dispose()
} finally {
    $sourceImg.Dispose()
}
