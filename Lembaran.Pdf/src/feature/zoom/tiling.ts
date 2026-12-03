/**
 * Pure geometry for viewport-culled tiled PDF rendering.
 *
 * Large engineering drawings (e.g. A1 at 400% zoom = ~19,000 × 13,500 px) exceed browser
 * canvas and GPU texture limits if rendered as one surface. Instead, every page gets:
 *  1. A capped base preview texture (<= 2048 px edge, <= 4M px area) for instant display.
 *  2. On-demand 512×512 px high-res tiles for only the region currently visible on screen.
 */

export const BASE_MAX_EDGE = 4096;
export const BASE_MAX_AREA = 12_000_000;
export const TILE_PX = 512;
export const SURFACE_MAX_EDGE = 4096;

/** A rectangle in normalised [0, 1] page coordinates. */
export interface NormRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface TileSpec {
  key: string;
  col: number;
  row: number;
  /** Integer pixel coordinates inside the full-resolution page raster. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Normalised [0, 1] destination rectangle on the page surface. */
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

/**
 * Largest pixel scale <= `targetPixelScale` that fits within `BASE_MAX_EDGE` and `BASE_MAX_AREA`.
 * `pageWidthPt` and `pageHeightPt` are the page dimensions at scale 1 (with rotation applied).
 */
export function baseRenderScale(pageWidthPt: number, pageHeightPt: number, targetPixelScale: number): number {
  if (pageWidthPt <= 0 || pageHeightPt <= 0 || targetPixelScale <= 0) return 1;
  const maxEdge = Math.max(pageWidthPt, pageHeightPt);
  const edgeLimit = BASE_MAX_EDGE / maxEdge;
  const areaLimit = Math.sqrt(BASE_MAX_AREA / (pageWidthPt * pageHeightPt));
  return Math.min(targetPixelScale, edgeLimit, areaLimit);
}

/** True when the requested pixel resolution exceeds the safe base preview cap and needs tiles. */
export function needsTiling(pageWidthPt: number, pageHeightPt: number, targetPixelScale: number): boolean {
  const base = baseRenderScale(pageWidthPt, pageHeightPt, targetPixelScale);
  return base < targetPixelScale * 0.98;
}

/** Backing-store pixel size for the GPU display canvas, capped to stay within safe GPU limits. */
export function surfaceBackingSize(
  cssWidth: number,
  cssHeight: number,
  dpr: number,
): { width: number; height: number } {
  const rawW = Math.max(1, Math.round(cssWidth * dpr));
  const rawH = Math.max(1, Math.round(cssHeight * dpr));
  const maxDim = Math.max(rawW, rawH);
  if (maxDim <= SURFACE_MAX_EDGE) return { width: rawW, height: rawH };
  const ratio = SURFACE_MAX_EDGE / maxDim;
  return {
    width: Math.max(1, Math.round(rawW * ratio)),
    height: Math.max(1, Math.round(rawH * ratio)),
  };
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/**
 * Computes the subset of `tilePx × tilePx` tiles intersecting `visibleRect` (normalised [0, 1]).
 * `overscan` adds a ring of neighbour tiles (in tile units) so short pans stay crisp.
 */
export function visibleTiles(
  fullWidthPx: number,
  fullHeightPx: number,
  visibleRect: NormRect,
  tilePx = TILE_PX,
  overscan = 0,
): TileSpec[] {
  const w = Math.max(1, Math.floor(fullWidthPx));
  const h = Math.max(1, Math.floor(fullHeightPx));
  const left = clamp01(visibleRect.left);
  const top = clamp01(visibleRect.top);
  const right = clamp01(visibleRect.right);
  const bottom = clamp01(visibleRect.bottom);
  if (right <= left || bottom <= top) return [];

  const cols = Math.ceil(w / tilePx);
  const rows = Math.ceil(h / tilePx);

  const minCol = Math.max(0, Math.floor((left * w) / tilePx) - overscan);
  const maxCol = Math.min(cols - 1, Math.floor(((right * w) - 0.001) / tilePx) + overscan);
  const minRow = Math.max(0, Math.floor((top * h) / tilePx) - overscan);
  const maxRow = Math.min(rows - 1, Math.floor(((bottom * h) - 0.001) / tilePx) + overscan);

  const tiles: TileSpec[] = [];
  for (let row = minRow; row <= maxRow; row += 1) {
    const y = row * tilePx;
    const tileH = Math.min(tilePx, h - y);
    for (let col = minCol; col <= maxCol; col += 1) {
      const x = col * tilePx;
      const tileW = Math.min(tilePx, w - x);
      tiles.push({
        key: `${col}:${row}`,
        col,
        row,
        x,
        y,
        width: tileW,
        height: tileH,
        u0: x / w,
        v0: y / h,
        u1: (x + tileW) / w,
        v1: (y + tileH) / h,
      });
    }
  }
  return tiles;
}
