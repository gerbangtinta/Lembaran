// Install icons come from the supplied logo `logo_lembaran_512px.png` in
// `Lembaran.App/public/icons/`. These derived files are resized from it and committed
// (Windows: System.Drawing; no image library in the repo):
//
//   icons/icon-128.png          128 px, transparent, favicon & hub header logo
//   icons/icon-192.png          192 px, transparent, purpose any
//   icons/icon-maskable-512.png 512 px, 10% padding on #2c6a43, purpose maskable
//   apple-touch-icon.png        180 px, 10% padding opaque on #2c6a43, for the iOS home screen
//
// Pass `--write` on Windows to regenerate the derived PNGs; default verifies that source and
// derived files exist.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const PUBLIC = join(resolve(import.meta.dirname, '..'), 'Lembaran.App', 'public');
const SOURCE = join(PUBLIC, 'icons', 'logo_lembaran_512px.png');

if (!existsSync(SOURCE)) {
  console.error('missing Lembaran.App/public/icons/logo_lembaran_512px.png');
  process.exit(1);
}

if (process.argv.includes('--write')) {
  if (process.platform !== 'win32') {
    console.error('icon generation with System.Drawing requires Windows; verifying existing files only.');
    process.exitCode = 1;
  } else {
    const script = `
Add-Type -AssemblyName System.Drawing
$publicDir = '${PUBLIC.replace(/'/g, "''")}'
$iconsDir = Join-Path $publicDir 'icons'
$src = [System.Drawing.Bitmap]::FromFile('${SOURCE.replace(/'/g, "''")}')
function Save-Resized([string]$outPath, [int]$size, [bool]$opaqueBg, [int]$padPx) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
  if ($opaqueBg) { $g.Clear([System.Drawing.ColorTranslator]::FromHtml('#2c6a43')) } else { $g.Clear([System.Drawing.Color]::Transparent) }
  $inner = $size - (2 * $padPx)
  $destRect = New-Object System.Drawing.Rectangle($padPx, $padPx, $inner, $inner)
  $ia = New-Object System.Drawing.Imaging.ImageAttributes
  $ia.SetWrapMode([System.Drawing.Drawing2D.WrapMode]::TileFlipXY)
  $g.DrawImage($src, $destRect, 0, 0, $src.Width, $src.Height, [System.Drawing.GraphicsUnit]::Pixel, $ia)
  $ia.Dispose()
  $g.Dispose()
  $bmp.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}
Save-Resized (Join-Path $iconsDir 'icon-128.png') 128 $false 0
Save-Resized (Join-Path $iconsDir 'icon-192.png') 192 $false 0
Save-Resized (Join-Path $iconsDir 'icon-maskable-512.png') 512 $true 51
Save-Resized (Join-Path $publicDir 'apple-touch-icon.png') 180 $true 18
$src.Dispose()
`;
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: 'inherit' });
  }
}

for (const file of ['icons/icon-128.png', 'icons/icon-192.png', 'icons/icon-maskable-512.png', 'apple-touch-icon.png']) {
  if (!existsSync(join(PUBLIC, file))) {
    console.error(`missing Lembaran.App/public/${file}`);
    process.exitCode = 1;
  }
}
