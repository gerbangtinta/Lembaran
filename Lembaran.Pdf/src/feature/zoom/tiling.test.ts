import { describe, expect, it } from 'vitest';
import {
  BASE_MAX_AREA,
  BASE_MAX_EDGE,
  SURFACE_MAX_EDGE,
  TILE_PX,
  baseRenderScale,
  needsTiling,
  surfaceBackingSize,
  visibleTiles,
} from './tiling';

describe('tiling geometry', () => {
  it('does not tile an A4 page at 100% scale (dpr 2)', () => {
    // A4 = 599 x 847 pt; at 2x = 1198 x 1694 px (<= 2048 edge, ~2.03M px <= 4M area)
    expect(needsTiling(599, 847, 2)).toBe(false);
    expect(baseRenderScale(599, 847, 2)).toBe(2);
  });

  it('caps base texture and enables tiling for an A1 shop drawing above base cap', () => {
    // samples/shop drawing.pdf page 2 = 2381.8 x 1684.8 pt
    // At target scale 2 (100% @ dpr 2) -> 4763 x 3369 px (> 4096 edge), tiling engages.
    // At target scale 1 (50% Fit @ dpr 2) -> 2382 x 1685 px (<= 4096 edge), single worker pass!
    const w = 2381.8;
    const h = 1684.8;
    expect(needsTiling(w, h, 1)).toBe(false);
    for (const target of [2, 4, 8]) {
      expect(needsTiling(w, h, target)).toBe(true);
      const base = baseRenderScale(w, h, target);
      expect(w * base).toBeLessThanOrEqual(BASE_MAX_EDGE + 0.01);
      expect(h * base).toBeLessThanOrEqual(BASE_MAX_EDGE + 0.01);
      expect(w * base * (h * base)).toBeLessThanOrEqual(BASE_MAX_AREA + 1);
    }
  });

  it('caps GPU display surface backing size to SURFACE_MAX_EDGE while keeping aspect', () => {
    const size = surfaceBackingSize(9527, 6739, 2);
    expect(size.width).toBe(SURFACE_MAX_EDGE);
    expect(size.height).toBeLessThanOrEqual(SURFACE_MAX_EDGE);
    expect(size.width / size.height).toBeCloseTo(9527 / 6739, 2);
  });

  it('returns only tiles intersecting the visible viewport rect', () => {
    // Full A1 at 400% (dpr 2): ~19054 x 13478 px (~38 x 27 = 1026 total tiles)
    // Viewport shows 10% x 10% slice in the middle
    const tiles = visibleTiles(19054, 13478, { left: 0.45, top: 0.45, right: 0.55, bottom: 0.55 }, TILE_PX, 0);
    expect(tiles.length).toBeGreaterThan(0);
    expect(tiles.length).toBeLessThanOrEqual(25);
    for (const tile of tiles) {
      expect(tile.width).toBeLessThanOrEqual(TILE_PX);
      expect(tile.height).toBeLessThanOrEqual(TILE_PX);
      expect(tile.u0).toBeGreaterThanOrEqual(0);
      expect(tile.u1).toBeLessThanOrEqual(1);
      expect(tile.v0).toBeGreaterThanOrEqual(0);
      expect(tile.v1).toBeLessThanOrEqual(1);
    }
  });

  it('returns empty array when visible rect is empty or out of bounds', () => {
    expect(visibleTiles(4000, 4000, { left: 0.5, top: 0.5, right: 0.5, bottom: 0.8 })).toEqual([]);
    expect(visibleTiles(4000, 4000, { left: 1.2, top: 0, right: 1.5, bottom: 0.5 })).toEqual([]);
  });
});
