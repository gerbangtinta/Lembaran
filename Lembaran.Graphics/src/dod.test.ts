import { describe, expect, it } from 'vitest';
import {
  PRIM_STRIDE_BYTES,
  PRIM_STRIDE_LANES,
  PrimFlag,
  PrimKind,
  PrimitiveBuffer,
  TextureSlotPool,
  decodeGradientAngleDeg,
  decodeKind,
  decodeTexLayer,
  isDawnDeviceLostError,
  packColor,
  unpackColorCss,
} from './index';

describe('Lembaran.Graphics True-DOD PrimitiveBuffer', () => {
  it('packs 64-byte aligned primitives and round-trips through transferable buffer', () => {
    const buf = new PrimitiveBuffer(4);
    buf.pushRect({
      x: 10,
      y: 20,
      w: 120,
      h: 60,
      cornerRadius: 8,
      fill: '#1E3A8A',
      fill2: '#0F172A',
      gradientAngleDeg: 90,
      stroke: '#FFFFFF',
      strokeWidth: 2,
      elementId: 'hero-card',
    });
    buf.pushImage({
      x: 150,
      y: 20,
      w: 200,
      h: 100,
      texLayer: 7,
      u0: 0.1,
      v0: 0.2,
      u1: 0.9,
      v1: 0.8,
      elementId: 'cropped-photo',
    });

    expect(buf.count).toBe(2);
    expect(buf.byteLength).toBe(2 * PRIM_STRIDE_BYTES);

    const xfer = buf.toTransferable();
    const restored = PrimitiveBuffer.fromBuffer(xfer.buffer, xfer.count, xfer.ids);
    expect(restored.count).toBe(2);
    expect(restored.f32[0]).toBe(10);
    expect(restored.f32[4]).toBe(8);

    const kf0 = restored.u32[11]!;
    expect(decodeKind(kf0)).toBe(PrimKind.RoundRect);
    expect((kf0 & PrimFlag.Gradient) !== 0).toBe(true);
    expect((kf0 & PrimFlag.Stroke) !== 0).toBe(true);
    expect(Math.round(decodeGradientAngleDeg(kf0))).toBe(90);

    const o1 = PRIM_STRIDE_LANES;
    expect(decodeKind(restored.u32[o1 + 11]!)).toBe(PrimKind.Image);
    expect(decodeTexLayer(restored.u32[o1 + 11]!)).toBe(7);
    expect(restored.f32[o1 + 12]).toBeCloseTo(0.1);
    expect(restored.f32[o1 + 14]).toBeCloseTo(0.9);
  });

  it('performs zero-allocation back-to-front hit testing', () => {
    const buf = new PrimitiveBuffer(8);
    buf.pushRect({ x: 0, y: 0, w: 100, h: 100, fill: '#111111', elementId: 'back' });
    buf.pushRect({ x: 20, y: 20, w: 40, h: 40, fill: '#222222', elementId: 'front' });

    expect(buf.hitTest(30, 30)?.elementId).toBe('front');
    expect(buf.hitTest(5, 5)?.elementId).toBe('back');
    expect(buf.hitTest(200, 200)).toBeNull();
  });

  it('grows dynamically and resets without reallocation', () => {
    const buf = new PrimitiveBuffer(16);
    for (let i = 0; i < 40; i += 1) {
      buf.pushRect({ x: i, y: 0, w: 10, h: 10, fill: '#334455' });
    }
    expect(buf.count).toBe(40);
    expect(buf.capacity).toBeGreaterThanOrEqual(40);
    const prevBuffer = buf.buffer;
    buf.reset();
    expect(buf.count).toBe(0);
    expect(buf.buffer).toBe(prevBuffer);
  });

  it('packs/unpacks colors and evicts LRU texture slots cleanly', () => {
    expect(unpackColorCss(packColor('#FF8000'))).toBe('rgb(255,128,0)');
    expect(packColor('transparent')).toBe(0);

    const pool = new TextureSlotPool(2);
    const a = pool.allocate('img-a');
    const b = pool.allocate('img-b');
    expect(a.slot).toBe(0);
    expect(b.slot).toBe(1);
    // Touch img-a so img-b becomes LRU
    expect(pool.allocate('img-a').reused).toBe(true);
    const c = pool.allocate('img-c');
    expect(c.slot).toBe(1);
  });

  it('classifies Chromium Dawn lost-device error wording accurately', () => {
    expect(
      isDawnDeviceLostError(new Error('size (96) is too large for buffer when mappedAtCreation == true')),
    ).toBe(true);
    expect(isDawnDeviceLostError(new Error('GPU device lost'))).toBe(true);
    expect(isDawnDeviceLostError(new Error('invalid XML tag'))).toBe(false);
  });
});
