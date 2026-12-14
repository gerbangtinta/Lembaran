/**
 * GPU diagnostics & Dawn lost-device classification.
 *
 * Chromium's Dawn WebGPU wire client reports `size (N) is too large ... when mappedAtCreation == true`
 * whenever the adapter/device has already been lost and returns nullptr. Classifying that wording
 * ensures we fall back cleanly to WebGL2 / Canvas 2D instead of misdiagnosing a tiny buffer size.
 */

export type GpuBackendKind = 'webgpu' | 'webgl2' | 'canvas2d';

export function isDawnDeviceLostError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  const lower = message.toLowerCase();
  return (
    lower.includes('device is lost') ||
    lower.includes('device was lost') ||
    (lower.includes('is too large') && lower.includes('mappedatcreation')) ||
    lower.includes('gpu device lost') ||
    lower.includes('lost context')
  );
}
