/**
 * Pure OOXML unit conversions, XML escaping, and lightweight regex/scanner helpers.
 * Canonical units:
 *  - EMU: 914,400 per inch, 12,700 per point, 9,525 per CSS px (at 96 DPI)
 *  - Twips: 1,440 per inch, 20 per point
 *  - Half-points: 2 per point (Word `w:sz`)
 *  - Hundredths of a point: 100 per point (DrawingML `sz`)
 *  - Crop percentages (`a:srcRect`): 100,000 = 100%
 */

export const EMU_PER_INCH = 914_400;
export const EMU_PER_PT = 12_700;
export const EMU_PER_PX = 9_525;
export const TWIPS_PER_INCH = 1_440;
export const TWIPS_PER_PT = 20;
export const CROP_SCALE = 100_000;

export function inToEmu(inches: number): number {
  return Number.isFinite(inches) ? Math.max(0, Math.round(inches * EMU_PER_INCH)) : 0;
}

export function emuToIn(emu: number): number {
  return Number.isFinite(emu) ? emu / EMU_PER_INCH : 0;
}

export function ptToEmu(pt: number): number {
  return Number.isFinite(pt) ? Math.max(0, Math.round(pt * EMU_PER_PT)) : 0;
}

export function emuToPx(emu: number): number {
  return Number.isFinite(emu) ? emu / EMU_PER_PX : 0;
}

export function pxToEmu(px: number): number {
  return Number.isFinite(px) ? Math.max(0, Math.round(px * EMU_PER_PX)) : 0;
}

export function ptToTwips(pt: number): number {
  return Number.isFinite(pt) ? Math.round(pt * TWIPS_PER_PT) : 0;
}

export function twipsToPt(twips: number): number {
  return Number.isFinite(twips) ? twips / TWIPS_PER_PT : 0;
}

export function inToTwips(inches: number): number {
  return Number.isFinite(inches) ? Math.round(inches * TWIPS_PER_INCH) : 0;
}

export function twipsToIn(twips: number): number {
  return Number.isFinite(twips) ? twips / TWIPS_PER_INCH : 0;
}

export function twipsToPx(twips: number): number {
  return (twips / TWIPS_PER_INCH) * 96;
}

export interface ImageCropRect {
  /** Normalized 0..1 fraction trimmed from each edge (maps directly to OOXML `<a:srcRect>`). */
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export function cropToSrcRectXml(crop?: Partial<ImageCropRect>): string {
  if (!crop) return '';
  const l = Math.round(Math.max(0, Math.min(0.95, crop.left ?? 0)) * CROP_SCALE);
  const t = Math.round(Math.max(0, Math.min(0.95, crop.top ?? 0)) * CROP_SCALE);
  const r = Math.round(Math.max(0, Math.min(0.95, crop.right ?? 0)) * CROP_SCALE);
  const b = Math.round(Math.max(0, Math.min(0.95, crop.bottom ?? 0)) * CROP_SCALE);
  if (l === 0 && t === 0 && r === 0 && b === 0) return '';
  return `<a:srcRect l="${l}" t="${t}" r="${r}" b="${b}"/>`;
}

export function parseSrcRectXml(xml: string): ImageCropRect | undefined {
  const m = xml.match(/<a:srcRect\b([^>]*)\/?>/);
  if (!m) return undefined;
  const attrs = m[1] ?? '';
  const read = (name: string): number => {
    const v = readAttr(attrs, name);
    return v !== undefined ? Math.max(0, Math.min(0.95, Number(v) / CROP_SCALE)) : 0;
  };
  const left = read('l');
  const top = read('t');
  const right = read('r');
  const bottom = read('b');
  if (left === 0 && top === 0 && right === 0 && bottom === 0) return undefined;
  return { left, top, right, bottom };
}

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function unescapeXml(text: string): string {
  return text
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

export function normalizeHexColor(color: string | undefined, fallback = '0F172A'): string {
  if (!color) return fallback;
  const clean = color.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) return clean.toUpperCase();
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return clean
      .split('')
      .map((c) => c + c)
      .join('')
      .toUpperCase();
  }
  return fallback;
}

export function readAttr(tagHeader: string, attrName: string): string | undefined {
  const escaped = attrName.replace(/[:.]/g, '\\$&');
  const re = new RegExp(`(?:^|\\s)${escaped}\\s*=\\s*"([^"]*)"`);
  const match = tagHeader.match(re);
  return match ? unescapeXml(match[1]!) : undefined;
}

export function decodeDataUrl(dataUrl: string): { mime: string; ext: string; bytes: Uint8Array } | null {
  const match = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,(.+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  const rawMime = match[1]!.toLowerCase();
  const mime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : mime === 'image/gif' ? 'gif' : 'jpeg';
  const b64 = match[2]!;
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return { mime, ext, bytes };
}

export function encodeDataUrl(mime: string, bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]!);
  return `data:${mime};base64,${btoa(bin)}`;
}
