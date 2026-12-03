import { describe, expect, it } from 'vitest';
import { pinchScrollOffset, pinchedScale, touchDistance, touchMidpoint } from './pinch';
import { ZOOM_MAX, ZOOM_MIN } from './store';

describe('pinch zoom math', () => {
  it('computes distance and midpoint between two touches', () => {
    const a = { clientX: 100, clientY: 200 };
    const b = { clientX: 103, clientY: 204 };
    expect(touchDistance(a, b)).toBe(5);
    expect(touchMidpoint(a, b)).toEqual({ x: 101.5, y: 202 });
  });

  it('scales proportionally and clamps to reader zoom bounds', () => {
    expect(pinchedScale(1, 100, 150)).toBeCloseTo(1.5);
    expect(pinchedScale(1, 100, 50)).toBeCloseTo(0.5);
    expect(pinchedScale(2, 100, 500)).toBe(ZOOM_MAX);
    expect(pinchedScale(0.5, 100, 10)).toBe(ZOOM_MIN);
    expect(pinchedScale(1, 0, 100)).toBe(1);
  });

  it('keeps the pinch midpoint anchored in scroll coordinates', () => {
    // At scroll=100, midpoint 150px into viewport => doc point 250.
    // Scaling by 2x puts that doc point at 500, so scroll should become 500 - 150 = 350.
    expect(pinchScrollOffset(100, 150, 2)).toBe(350);
    expect(pinchScrollOffset(0, 50, 0.5)).toBe(0);
  });
});
