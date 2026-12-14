/**
 * True Data-Oriented Design (DOD) packed primitive buffer for `@lembaran/graphics`.
 *
 * Every visual primitive (rect, rounded rect, ellipse, line, gradient, cropped image, tile)
 * occupies a fixed 64-byte (16 x 32-bit lane) cache-line-aligned record inside a single
 * contiguous ArrayBuffer (or SharedArrayBuffer).
 *
 * Layout per instance (stride = 16 lanes = 64 bytes):
 *   f32[0..3]  bounds:  x, y, w, h               (surface CSS pixels)
 *   f32[4..7]  geom:    cornerRadius, rotRad, strokeWidth, opacity
 *   u32[8..11] style:   fillRGBA, fill2RGBA, strokeRGBA, kindFlags
 *   f32[12..15] uvCrop: u0, v0, u1, v1           (OOXML <a:srcRect> normalized crop / tile UV)
 *
 * `kindFlags` bit layout:
 *   bits  0..7 : PrimKind (0=rect, 1=roundRect, 2=ellipse, 3=line, 4=image, 5=triangle, 6=diamond)
 *   bits  8..15: flags (bit 8 = gradient, bit 9 = stroke, bit 10 = flipH, bit 11 = flipV, bit 12 = shadow)
 *   bits 16..23: texture array layer index (0..255)
 *   bits 24..31: quantized linear gradient angle (0..255 => 0..360 deg)
 *
 * Zero per-frame JS object allocations. Feeds WebGPU (WGSL storage buffer), WebGL2 (instanced),
 * and Canvas 2D fallback from the exact same flat buffer.
 */

export const PRIM_STRIDE_LANES = 16;
export const PRIM_STRIDE_BYTES = PRIM_STRIDE_LANES * 4; // 64 bytes

export const enum PrimKind {
  Rect = 0,
  RoundRect = 1,
  Ellipse = 2,
  Line = 3,
  Image = 4,
  Triangle = 5,
  Diamond = 6,
}

export const enum PrimFlag {
  None = 0,
  Gradient = 1 << 8,
  Stroke = 1 << 9,
  FlipH = 1 << 10,
  FlipV = 1 << 11,
  Shadow = 1 << 12,
}

export interface PrimPushCommon {
  x: number;
  y: number;
  w: number;
  h: number;
  rotationRad?: number;
  opacity?: number;
  fill?: string | number;
  fill2?: string | number;
  gradientAngleDeg?: number;
  stroke?: string | number;
  strokeWidth?: number;
  cornerRadius?: number;
  shadow?: boolean;
  flipH?: boolean;
  flipV?: boolean;
  /** Optional logical element ID tracked in a parallel dense array for hit-testing (not sent to GPU). */
  elementId?: string;
}

export interface PrimImagePush extends PrimPushCommon {
  texLayer: number;
  u0?: number;
  v0?: number;
  u1?: number;
  v1?: number;
}

/** Pack `#RRGGBB`, `#RRGGBBAA`, `#RGB`, or 0xRRGGBBAA into a 32-bit uint (R in high byte, A in low byte). */
export function packColor(color: string | number | undefined, defaultAlpha = 255): number {
  if (color === undefined) return 0;
  if (typeof color === 'number') return color >>> 0;
  const raw = color.trim();
  if (!raw || raw === 'none' || raw === 'transparent') return 0;
  const hex = raw.startsWith('#') ? raw.slice(1) : raw;
  if (hex.length === 3) {
    const r = Number.parseInt(hex[0]! + hex[0]!, 16);
    const g = Number.parseInt(hex[1]! + hex[1]!, 16);
    const b = Number.parseInt(hex[2]! + hex[2]!, 16);
    return (((r & 0xff) << 24) | ((g & 0xff) << 16) | ((b & 0xff) << 8) | (defaultAlpha & 0xff)) >>> 0;
  }
  if (hex.length === 6) {
    const rgb = Number.parseInt(hex, 16);
    if (!Number.isFinite(rgb)) return 0;
    return (((rgb & 0xffffff) << 8) | (defaultAlpha & 0xff)) >>> 0;
  }
  if (hex.length === 8) {
    const rgba = Number.parseInt(hex, 16);
    return Number.isFinite(rgba) ? rgba >>> 0 : 0;
  }
  return 0;
}

export function unpackColorCss(rgba: number): string {
  const r = (rgba >>> 24) & 0xff;
  const g = (rgba >>> 16) & 0xff;
  const b = (rgba >>> 8) & 0xff;
  const a = (rgba & 0xff) / 255;
  return a >= 0.999 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${a.toFixed(3)})`;
}

export function encodeKindFlags(
  kind: PrimKind,
  flags: number,
  texLayer = 0,
  gradientAngleDeg = 0,
): number {
  const angleByte = Math.round(((((gradientAngleDeg % 360) + 360) % 360) / 360) * 255) & 0xff;
  return ((kind & 0xff) | (flags & 0xff00) | ((texLayer & 0xff) << 16) | (angleByte << 24)) >>> 0;
}

export function decodeKind(kindFlags: number): PrimKind {
  return (kindFlags & 0xff) as PrimKind;
}

export function decodeTexLayer(kindFlags: number): number {
  return (kindFlags >>> 16) & 0xff;
}

export function decodeGradientAngleDeg(kindFlags: number): number {
  return (((kindFlags >>> 24) & 0xff) / 255) * 360;
}

/**
 * Contiguous flat primitive buffer with dual Float32 / Uint32 views over one ArrayBufferLike.
 * Grows geometrically only when capacity is exceeded; `reset()` reuses memory with 0 allocations.
 */
export class PrimitiveBuffer {
  private buf: ArrayBufferLike;
  private f32View: Float32Array;
  private u32View: Uint32Array;
  private cap: number;
  private len = 0;
  private readonly shared: boolean;
  private readonly ids: (string | undefined)[] = [];

  constructor(initialCapacity = 256, options: { shared?: boolean } = {}) {
    this.cap = Math.max(16, initialCapacity);
    this.shared = Boolean(options.shared && typeof SharedArrayBuffer !== 'undefined');
    this.buf = this.shared
      ? new SharedArrayBuffer(this.cap * PRIM_STRIDE_BYTES)
      : new ArrayBuffer(this.cap * PRIM_STRIDE_BYTES);
    this.f32View = new Float32Array(this.buf);
    this.u32View = new Uint32Array(this.buf);
  }

  /** Wrap an already-packed buffer (e.g., transferred zero-copy from a worker). */
  static fromBuffer(buffer: ArrayBufferLike, count: number, ids?: readonly (string | undefined)[]): PrimitiveBuffer {
    const cap = Math.max(1, Math.floor(buffer.byteLength / PRIM_STRIDE_BYTES));
    const inst = Object.create(PrimitiveBuffer.prototype) as PrimitiveBuffer;
    inst.buf = buffer;
    inst.f32View = new Float32Array(buffer);
    inst.u32View = new Uint32Array(buffer);
    inst.cap = cap;
    inst.len = Math.min(count, cap);
    (inst as unknown as { shared: boolean }).shared =
      typeof SharedArrayBuffer !== 'undefined' && buffer instanceof SharedArrayBuffer;
    (inst as unknown as { ids: (string | undefined)[] }).ids = ids ? [...ids] : [];
    return inst;
  }

  get count(): number {
    return this.len;
  }

  get capacity(): number {
    return this.cap;
  }

  get byteLength(): number {
    return this.len * PRIM_STRIDE_BYTES;
  }

  get buffer(): ArrayBufferLike {
    return this.buf;
  }

  get f32(): Float32Array {
    return this.f32View;
  }

  get u32(): Uint32Array {
    return this.u32View;
  }

  get isShared(): boolean {
    return this.shared;
  }

  /** Tight byte view of only the active primitives — ready for `device.queue.writeBuffer`. */
  activeBytes(): Uint8Array {
    return new Uint8Array(this.buf, 0, this.len * PRIM_STRIDE_BYTES);
  }

  /** Reset count to 0 without freeing or reallocating backing memory. */
  reset(): void {
    this.len = 0;
    this.ids.length = 0;
  }

  private ensureCapacity(needed: number): void {
    if (needed <= this.cap) return;
    let nextCap = this.cap;
    while (nextCap < needed) nextCap *= 2;
    const nextBuf = this.shared
      ? new SharedArrayBuffer(nextCap * PRIM_STRIDE_BYTES)
      : new ArrayBuffer(nextCap * PRIM_STRIDE_BYTES);
    new Uint8Array(nextBuf).set(new Uint8Array(this.buf, 0, this.len * PRIM_STRIDE_BYTES));
    this.buf = nextBuf;
    this.f32View = new Float32Array(nextBuf);
    this.u32View = new Uint32Array(nextBuf);
    this.cap = nextCap;
  }

  push(kind: PrimKind, p: PrimPushCommon, texLayer = 0, u0 = 0, v0 = 0, u1 = 1, v1 = 1): number {
    const idx = this.len;
    this.ensureCapacity(idx + 1);
    const o = idx * PRIM_STRIDE_LANES;

    const fill = packColor(p.fill);
    const fill2 = packColor(p.fill2);
    const stroke = packColor(p.stroke);
    const strokeW = stroke !== 0 ? Math.max(0, p.strokeWidth ?? 1) : 0;

    let flags = PrimFlag.None;
    if (fill2 !== 0) flags |= PrimFlag.Gradient;
    if (stroke !== 0 && strokeW > 0) flags |= PrimFlag.Stroke;
    if (p.flipH) flags |= PrimFlag.FlipH;
    if (p.flipV) flags |= PrimFlag.FlipV;
    if (p.shadow) flags |= PrimFlag.Shadow;

    this.f32View[o + 0] = p.x;
    this.f32View[o + 1] = p.y;
    this.f32View[o + 2] = p.w;
    this.f32View[o + 3] = p.h;

    this.f32View[o + 4] = p.cornerRadius ?? 0;
    this.f32View[o + 5] = p.rotationRad ?? 0;
    this.f32View[o + 6] = strokeW;
    this.f32View[o + 7] = p.opacity ?? 1;

    this.u32View[o + 8] = fill;
    this.u32View[o + 9] = fill2;
    this.u32View[o + 10] = stroke;
    this.u32View[o + 11] = encodeKindFlags(kind, flags, texLayer, p.gradientAngleDeg ?? 0);

    this.f32View[o + 12] = u0;
    this.f32View[o + 13] = v0;
    this.f32View[o + 14] = u1;
    this.f32View[o + 15] = v1;

    this.ids[idx] = p.elementId;
    this.len = idx + 1;
    return idx;
  }

  pushRect(p: PrimPushCommon): number {
    return this.push(p.cornerRadius && p.cornerRadius > 0 ? PrimKind.RoundRect : PrimKind.Rect, p);
  }

  pushEllipse(p: PrimPushCommon): number {
    return this.push(PrimKind.Ellipse, p);
  }

  pushLine(x1: number, y1: number, x2: number, y2: number, stroke: string | number, strokeWidth = 1, elementId?: string): number {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const length = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx);
    return this.push(PrimKind.Line, {
      x: x1,
      y: y1 - strokeWidth * 0.5,
      w: length,
      h: Math.max(1, strokeWidth),
      rotationRad: angle,
      fill: stroke,
      stroke,
      strokeWidth,
      elementId,
    });
  }

  pushImage(p: PrimImagePush): number {
    return this.push(
      PrimKind.Image,
      p,
      p.texLayer,
      p.u0 ?? 0,
      p.v0 ?? 0,
      p.u1 ?? 1,
      p.v1 ?? 1,
    );
  }

  elementIdAt(index: number): string | undefined {
    return this.ids[index];
  }

  /**
   * Zero-allocation back-to-front hit test over the flat Float32Array.
   * Returns the top-most primitive index (and optional elementId) containing (px, py).
   */
  hitTest(px: number, py: number): { index: number; elementId?: string } | null {
    const f = this.f32View;
    for (let i = this.len - 1; i >= 0; i -= 1) {
      const o = i * PRIM_STRIDE_LANES;
      const x = f[o + 0]!;
      const y = f[o + 1]!;
      const w = f[o + 2]!;
      const h = f[o + 3]!;
      const rot = f[o + 5]!;

      let lx = px;
      let ly = py;
      if (rot !== 0) {
        const cx = x + w * 0.5;
        const cy = y + h * 0.5;
        const cos = Math.cos(-rot);
        const sin = Math.sin(-rot);
        const dx = px - cx;
        const dy = py - cy;
        lx = cx + dx * cos - dy * sin;
        ly = cy + dx * sin + dy * cos;
      }

      if (lx >= x && lx <= x + w && ly >= y && ly <= y + h) {
        return { index: i, elementId: this.ids[i] };
      }
    }
    return null;
  }

  /** Produce a tight transferable ArrayBuffer copy (or slice) for Worker -> Main zero-copy transfer. */
  toTransferable(): { buffer: ArrayBuffer; count: number; ids: (string | undefined)[] } {
    const out = new ArrayBuffer(this.len * PRIM_STRIDE_BYTES);
    new Uint8Array(out).set(new Uint8Array(this.buf, 0, this.len * PRIM_STRIDE_BYTES));
    return { buffer: out, count: this.len, ids: this.ids.slice(0, this.len) };
  }
}
