// Draws the app's install icons, so the PWA has real PNGs at the sizes a browser asks for.
// No image library: a page mark (white sheet, folded corner, three rules) is scanned per pixel and
// written as RGBA PNG through zlib. Run once and commit the output; `npm run icons` regenerates it.
//
//   public/icons/icon-192.png          purpose any
//   public/icons/icon-512.png          purpose any
//   public/icons/icon-maskable-512.png purpose maskable (full bleed, content inside the safe circle)
//   public/apple-touch-icon.png        180 px, opaque, for the iOS home screen
//
// The colours are the theme's: accent #2c6a43, accent-strong #1d4c2f, surface #f2f8f1.
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = join(ROOT, 'public', 'icons');

const ACCENT = [44, 106, 67];
const ACCENT_STRONG = [29, 76, 47];
const PAPER = [242, 248, 241];

// ---- PNG -------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

function png(size, pixels) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;

  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * (stride + 1)] = 0; // filter: none
    pixels.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---- the mark ---------------------------------------------------------------

/** Rounded rectangle, in unit coordinates. */
function inRoundRect(x, y, left, top, right, bottom, radius) {
  if (x < left || x > right || y < top || y > bottom) return false;
  const cx = Math.min(Math.max(x, left + radius), right - radius);
  const cy = Math.min(Math.max(y, top + radius), bottom - radius);
  return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2;
}

/**
 * One background sample. `bleed` fills the corners (maskable, iOS); otherwise the background is a
 * rounded square so the icon reads as an app tile. `inset` shrinks the page mark toward the middle.
 */
function background(x, y, { bleed, inset }) {
  if (!bleed && !inRoundRect(x, y, 0, 0, 1, 1, 0.19)) return [0, 0, 0, 0];
  const span = 0.4 * (1 - inset);
  const half = span / 2;
  const cx = 0.5;
  const cy = 0.5;

  // the sheet
  const left = cx - half;
  const right = cx + half;
  const top = cy - half * 1.18;
  const bottom = cy + half * 1.18;
  const fold = span * (0.3 * 1.18) * 0.42;

  if (inRoundRect(x, y, left, top, right, bottom, span * 0.075)) {
    const cut = (x - (right - fold)) + ((top + fold) - y);
    if (x > right - fold && y < top + fold && cut > 0) {
      // the turned corner: the sheet stops, the fold shows the accent beneath
      return [...ACCENT_STRONG, 255];
    }
    // three rules, shorter as they go down
    const widths = [0.66, 0.54, 0.38];
    for (let i = 0; i < widths.length; i += 1) {
      const lineY = top + fold + span * (0.34 + i * 0.2);
      const lineX = left + span * 0.14;
      const lineW = span * widths[i];
      const lineH = span * 0.052;
      if (x >= lineX && x <= lineX + lineW && y >= lineY && y <= lineY + lineH) {
        return [...ACCENT, 255];
      }
    }
    return [...PAPER, 255];
  }

  return [...ACCENT, 255];
}

function render(size, options) {
  const pixels = Buffer.alloc(size * size * 4);
  const samples = 3; // supersample each pixel; the rounded edges need it
  const weight = 1 / (samples * samples);

  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < samples; sy += 1) {
        for (let sx = 0; sx < samples; sx += 1) {
          const [sr, sg, sb, sa] = background(
            (px + (sx + 0.5) / samples) / size,
            (py + (sy + 0.5) / samples) / size,
            options,
          );
          const alpha = (sa / 255) * weight;
          r += sr * alpha;
          g += sg * alpha;
          b += sb * alpha;
          a += alpha;
        }
      }
      const offset = (py * size + px) * 4;
      if (a === 0) continue;
      pixels[offset] = Math.round(r / a);
      pixels[offset + 1] = Math.round(g / a);
      pixels[offset + 2] = Math.round(b / a);
      pixels[offset + 3] = Math.round(a * 255);
    }
  }

  return png(size, pixels);
}

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="Lembaran">
  <rect width="512" height="512" rx="97" fill="#2c6a43"/>
  <path d="M154 118h136l68 68v208H154z" fill="#f2f8f1"/>
  <path d="M290 118l68 68h-68z" fill="#1d4c2f"/>
  <g fill="#2c6a43">
    <rect x="180" y="222" width="148" height="14" rx="7"/>
    <rect x="180" y="266" width="121" height="14" rx="7"/>
    <rect x="180" y="310" width="86" height="14" rx="7"/>
  </g>
</svg>
`;

mkdirSync(OUT, { recursive: true });

const outputs = [
  ['icon-192.png', 192, { bleed: false, inset: 0 }],
  ['icon-512.png', 512, { bleed: false, inset: 0 }],
  ['icon-maskable-512.png', 512, { bleed: true, inset: 0.12 }],
];

for (const [name, size, options] of outputs) {
  const file = join(OUT, name);
  writeFileSync(file, render(size, options));
  console.log(`wrote public/icons/${name} (${size}x${size})`);
}

// iOS paints this one itself, so it is opaque and full bleed
writeFileSync(join(ROOT, 'public', 'apple-touch-icon.png'), render(180, { bleed: true, inset: 0.04 }));
console.log('wrote public/apple-touch-icon.png (180x180)');

writeFileSync(join(OUT, 'icon.svg'), SVG);
console.log('wrote public/icons/icon.svg');
