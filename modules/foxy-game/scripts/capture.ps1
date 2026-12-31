param(
  [int64]$Hwnd = 0,
  [uint32]$ExpectedPid = 0,
  [string]$Region = '',
  [int]$MaxWidth = 1280,
  [int]$Quality = 65,
  [string]$Format = 'jpeg',
  [ValidateSet('auto', 'printwindow', 'screen')]
  [string]$Method = 'auto'
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [Console]::OutputEncoding
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class Win32GameCapture {
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hWnd, ref POINT point);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdc, uint flags);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
'@
[void][Win32GameCapture]::SetProcessDPIAware()

$handle = [IntPtr]$Hwnd
[uint32]$ownerId = 0
[void][Win32GameCapture]::GetWindowThreadProcessId($handle, [ref]$ownerId)
if (-not $ExpectedPid -or $ownerId -ne $ExpectedPid) { throw 'Window owner changed. Select the game window again.' }
$rect = New-Object Win32GameCapture+RECT
$origin = New-Object Win32GameCapture+POINT
if (-not $Hwnd -or [Win32GameCapture]::IsIconic($handle) -or
    -not [Win32GameCapture]::GetClientRect($handle, [ref]$rect) -or
    -not [Win32GameCapture]::ClientToScreen($handle, [ref]$origin)) { throw 'Select a valid, non-minimized window' }
$left = $origin.X; $top = $origin.Y
$width = $rect.Right; $height = $rect.Bottom
if ($width -lt 2 -or $height -lt 2) { throw 'empty capture region' }

$crop = $null
if ($Region) {
  $parts = $Region -split '[,x\s]+' | Where-Object { $_ -ne '' } | ForEach-Object { [int]$_ }
  if ($parts.Count -eq 4) {
    $crop = @{ x = $parts[0]; y = $parts[1]; w = $parts[2]; h = $parts[3] }
  }
}

$bitmap = New-Object System.Drawing.Bitmap($width, $height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$graphics.Clear([System.Drawing.Color]::Black)
$captured = $false
$methodUsed = ''
if ($Hwnd -ne 0 -and $Method -ne 'screen') {
  $hdc = $graphics.GetHdc()
  try { $captured = [Win32GameCapture]::PrintWindow([IntPtr]$Hwnd, $hdc, 3) } finally { $graphics.ReleaseHdc($hdc) }
  if ($captured) {
    $methodUsed = 'printwindow'
    if ($Method -eq 'auto') {
      # Some DirectX/GPU windows return true but paint an all-black surface.
      $dark = 0; $samples = 0
      for ($sx = 1; $sx -le 5; $sx++) {
        for ($sy = 1; $sy -le 5; $sy++) {
          $px = [Math]::Min($bitmap.Width - 1, [int]($bitmap.Width * $sx / 6))
          $py = [Math]::Min($bitmap.Height - 1, [int]($bitmap.Height * $sy / 6))
          $c = $bitmap.GetPixel($px, $py)
          $samples++
          if (($c.R + $c.G + $c.B) -lt 18) { $dark++ }
        }
      }
      if ($samples -gt 0 -and ($dark / $samples) -ge 0.9) { $captured = $false; $methodUsed = '' }
    }
  }
}
if (-not $captured -and $Method -ne 'printwindow' -and [Win32GameCapture]::GetForegroundWindow() -eq $handle) {
  try {
    $graphics.CopyFromScreen($left, $top, 0, 0, (New-Object System.Drawing.Size($width, $height)), [System.Drawing.CopyPixelOperation]::SourceCopy)
    $captured = $true
    $methodUsed = 'screen'
  } catch { $captured = $false }
}
$graphics.Dispose()
if (-not $captured) { $bitmap.Dispose(); throw 'Window capture failed. For screen capture bring the selected window to front.' }

$regionUsed = $null
if ($crop) {
  if ($crop.x -ge $width - 1 -or $crop.y -ge $height - 1) { throw 'Capture region outside window' }
  $cx = [Math]::Max(0, [Math]::Min($crop.x, $bitmap.Width - 2))
  $cy = [Math]::Max(0, [Math]::Min($crop.y, $bitmap.Height - 2))
  $cw = [Math]::Max(2, [Math]::Min($crop.w, $bitmap.Width - $cx))
  $ch = [Math]::Max(2, [Math]::Min($crop.h, $bitmap.Height - $cy))
  $regionUsed = @{ x=$cx; y=$cy; w=$cw; h=$ch; totalWidth=$width; totalHeight=$height }
  $rect = New-Object System.Drawing.Rectangle($cx, $cy, $cw, $ch)
  $cropped = $bitmap.Clone($rect, $bitmap.PixelFormat)
  $bitmap.Dispose()
  $bitmap = $cropped
}

if ($MaxWidth -gt 0 -and $bitmap.Width -gt $MaxWidth) {
  $newWidth = $MaxWidth
  $newHeight = [Math]::Max(1, [int]([Math]::Round($bitmap.Height * ($MaxWidth / $bitmap.Width))))
  $resized = New-Object System.Drawing.Bitmap($newWidth, $newHeight)
  $g = [System.Drawing.Graphics]::FromImage($resized)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.DrawImage($bitmap, 0, 0, $newWidth, $newHeight)
  $g.Dispose(); $bitmap.Dispose(); $bitmap = $resized
}

$stream = New-Object System.IO.MemoryStream
$formatName = if ($Format -eq 'png') { 'Png' } else { 'Jpeg' }
if ($formatName -eq 'Jpeg') {
  $encoder = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
  $parameters = New-Object System.Drawing.Imaging.EncoderParameters(1)
  $parameters.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [int64]$Quality)
  $bitmap.Save($stream, $encoder, $parameters)
} else {
  $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
}
$outWidth = $bitmap.Width
$outHeight = $bitmap.Height
$bytes = $stream.ToArray()
$bitmap.Dispose(); $stream.Dispose()

[ordered]@{
  ok = $true
  region = $regionUsed
  width = $outWidth
  height = $outHeight
  format = $formatName.ToLowerInvariant()
  bytes = $bytes.Length
  method = $methodUsed
  base64 = [Convert]::ToBase64String($bytes)
} | ConvertTo-Json -Compress
