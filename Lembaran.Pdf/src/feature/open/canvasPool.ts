/**
 * Bounded reusable OffscreenCanvas pool for pdf.js inside the render worker.
 *
 * Implements pdf.js's CanvasFactory shape (`create`, `reset`, `destroy`) so scratch
 * canvases <= POOL_MAX_EDGE are recycled instead of triggering GC pauses on every tile,
 * while oversized transient canvases (> POOL_MAX_EDGE) release their backing store on destroy
 * so idle RAM stays bounded.
 */

export interface CanvasEntry {
  canvas: OffscreenCanvas | null;
  context: OffscreenCanvasRenderingContext2D | null;
}

export interface CanvasFactoryLike {
  create(width: number, height: number): CanvasEntry;
  reset(entry: CanvasEntry, width: number, height: number): void;
  destroy(entry: CanvasEntry): void;
}

export const POOL_MAX_ENTRIES = 6;
export const POOL_MAX_EDGE = 2048;

export class PooledCanvasFactory implements CanvasFactoryLike {
  private readonly pool: OffscreenCanvas[] = [];
  private readonly makeCanvas: (w: number, h: number) => OffscreenCanvas;

  constructor(makeCanvasOrOptions?: ((w: number, h: number) => OffscreenCanvas) | Record<string, unknown>) {
    this.makeCanvas =
      typeof makeCanvasOrOptions === 'function' ? makeCanvasOrOptions : (w, h) => new OffscreenCanvas(w, h);
  }

  get pooledCount(): number {
    return this.pool.length;
  }

  create(width: number, height: number): CanvasEntry {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    const reused = this.pool.pop();
    const canvas = reused ?? this.makeCanvas(w, h);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const context = canvas.getContext('2d');
    if (context) {
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, w, h);
    }
    return { canvas, context };
  }

  getNoAlphaContext(canvas: OffscreenCanvas): OffscreenCanvasRenderingContext2D | null {
    return canvas.getContext('2d', { alpha: false }) ?? canvas.getContext('2d');
  }

  reset(entry: CanvasEntry, width: number, height: number): void {
    if (!entry.canvas) return;
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    entry.canvas.width = w;
    entry.canvas.height = h;
  }

  destroy(entry: CanvasEntry): void {
    const canvas = entry.canvas;
    entry.canvas = null;
    entry.context = null;
    if (!canvas) return;

    const oversized = Math.max(canvas.width, canvas.height) > POOL_MAX_EDGE;
    if (!oversized && this.pool.length < POOL_MAX_ENTRIES) {
      this.pool.push(canvas);
      return;
    }
    // Release backing store immediately for oversized or surplus canvases.
    canvas.width = 0;
    canvas.height = 0;
  }

  clear(): void {
    while (this.pool.length > 0) {
      const canvas = this.pool.pop();
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    }
  }
}
