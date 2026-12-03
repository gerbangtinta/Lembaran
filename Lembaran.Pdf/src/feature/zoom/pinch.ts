import { clampZoom } from './store';

export interface TouchPoint {
  clientX: number;
  clientY: number;
}

/** Euclidean distance between two touch points. */
export function touchDistance(a: TouchPoint, b: TouchPoint): number {
  return Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY);
}

/** Midpoint between two touch points in client coordinates. */
export function touchMidpoint(a: TouchPoint, b: TouchPoint): { x: number; y: number } {
  return { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
}

/** Computes the clamped reader scale from a two-finger pinch gesture. */
export function pinchedScale(startScale: number, startDistance: number, currentDistance: number): number {
  if (!Number.isFinite(startDistance) || startDistance <= 0 || !Number.isFinite(currentDistance) || currentDistance <= 0) {
    return clampZoom(startScale);
  }
  return clampZoom(startScale * (currentDistance / startDistance));
}

/** Computes the new scroll offset along one axis so the pinch midpoint stays anchored. */
export function pinchScrollOffset(scroll: number, midpointOffset: number, ratio: number): number {
  if (!Number.isFinite(ratio) || ratio <= 0) return Math.max(0, scroll);
  return Math.max(0, (scroll + midpointOffset) * ratio - midpointOffset);
}
