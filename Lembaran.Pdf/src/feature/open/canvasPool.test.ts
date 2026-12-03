import { describe, expect, it } from 'vitest';
import { POOL_MAX_EDGE, POOL_MAX_ENTRIES, PooledCanvasFactory } from './canvasPool';

function fakeCanvas(width: number, height: number): OffscreenCanvas {
  return {
    width,
    height,
    getContext: () => ({
      setTransform: () => undefined,
      clearRect: () => undefined,
    }),
  } as unknown as OffscreenCanvas;
}

describe('PooledCanvasFactory', () => {
  it('reuses destroyed canvases within POOL_MAX_EDGE instead of allocating new ones', () => {
    let created = 0;
    const factory = new PooledCanvasFactory((w, h) => {
      created += 1;
      return fakeCanvas(w, h);
    });

    const a = factory.create(512, 512);
    expect(created).toBe(1);
    factory.destroy(a);
    expect(factory.pooledCount).toBe(1);

    const b = factory.create(256, 256);
    expect(created).toBe(1);
    expect(b.canvas?.width).toBe(256);
    expect(b.canvas?.height).toBe(256);
    expect(factory.pooledCount).toBe(0);
  });

  it('releases oversized scratch canvases immediately instead of pinning idle RAM', () => {
    const factory = new PooledCanvasFactory(fakeCanvas);
    const big = factory.create(POOL_MAX_EDGE + 500, 1000);
    const ref = big.canvas;
    factory.destroy(big);
    expect(factory.pooledCount).toBe(0);
    expect(ref?.width).toBe(0);
    expect(ref?.height).toBe(0);
  });

  it('caps pooled canvases at POOL_MAX_ENTRIES', () => {
    const factory = new PooledCanvasFactory(fakeCanvas);
    const entries = Array.from({ length: POOL_MAX_ENTRIES + 3 }, () => factory.create(512, 512));
    for (const entry of entries) factory.destroy(entry);
    expect(factory.pooledCount).toBe(POOL_MAX_ENTRIES);
    factory.clear();
    expect(factory.pooledCount).toBe(0);
  });

  it('provides getNoAlphaContext required by pdfjs-dist BaseCanvasFactory', () => {
    const factory = new PooledCanvasFactory(fakeCanvas);
    const canvas = fakeCanvas(100, 100);
    expect(factory.getNoAlphaContext(canvas)).toBeTruthy();
  });
});
