/**
 * Shared 3-tier True-DOD graphics surface: WebGPU (raw WGSL) -> WebGL2 (GLSL 3.00) -> Canvas 2D.
 *
 * All three backends consume the exact same flat `PrimitiveBuffer` (`Float32Array` + `Uint32Array`)
 * with zero per-frame JS scene-graph allocations.
 */

import { isDawnDeviceLostError, type GpuBackendKind } from './diagnostics';
import {
  PRIM_STRIDE_BYTES,
  PRIM_STRIDE_LANES,
  PrimFlag,
  PrimKind,
  decodeGradientAngleDeg,
  decodeKind,
  decodeTexLayer,
  unpackColorCss,
  type PrimitiveBuffer,
} from './dod';
import { DOD_PRIMS_GLSL_FS, DOD_PRIMS_GLSL_VS, DOD_PRIMS_WGSL } from './shaders';

export type TextureImageSource = ImageBitmap | HTMLCanvasElement | OffscreenCanvas;

export interface DodSurface {
  readonly backend: GpuBackendKind;
  resize(cssWidth: number, cssHeight: number, dpr?: number): void;
  /** Upload an image/tile into a pooled texture-array layer (LRU evicted when full). Returns layer index. */
  uploadTexture(key: string, source: TextureImageSource): number;
  render(buffer: PrimitiveBuffer, clearColorCss?: string): void;
  destroy(): void;
}

const MAX_TEX_LAYERS = 64;
const TEX_SLOT_SIZE = 1024;

/**
 * Pure Canvas 2D renderer over a flat `PrimitiveBuffer`.
 * Used both as the 3rd-tier runtime fallback and for deterministic headless testing.
 */
export function renderBufferToCanvas2D(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  buffer: PrimitiveBuffer,
  textures: ReadonlyMap<number, TextureImageSource>,
  cssWidth: number,
  cssHeight: number,
  dpr = 1,
  clearColorCss = '#ffffff',
): void {
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (clearColorCss === 'transparent') {
    ctx.clearRect(0, 0, cssWidth, cssHeight);
  } else {
    ctx.fillStyle = clearColorCss;
    ctx.fillRect(0, 0, cssWidth, cssHeight);
  }

  const f = buffer.f32;
  const u = buffer.u32;
  const count = buffer.count;

  for (let i = 0; i < count; i += 1) {
    const o = i * PRIM_STRIDE_LANES;
    const x = f[o + 0]!;
    const y = f[o + 1]!;
    const w = f[o + 2]!;
    const h = f[o + 3]!;
    const radius = f[o + 4]!;
    const rot = f[o + 5]!;
    const strokeW = f[o + 6]!;
    const opacity = f[o + 7]!;

    const fillRGBA = u[o + 8]!;
    const fill2RGBA = u[o + 9]!;
    const strokeRGBA = u[o + 10]!;
    const kindFlags = u[o + 11]!;
    const kind = decodeKind(kindFlags);
    const hasGradient = (kindFlags & PrimFlag.Gradient) !== 0;
    const hasStroke = (kindFlags & PrimFlag.Stroke) !== 0 && strokeW > 0;
    const hasShadow = (kindFlags & PrimFlag.Shadow) !== 0;

    ctx.save();
    ctx.globalAlpha = opacity;
    if (rot !== 0) {
      const cx = x + w * 0.5;
      const cy = y + h * 0.5;
      ctx.translate(cx, cy);
      ctx.rotate(rot);
      ctx.translate(-cx, -cy);
    }
    if (hasShadow) {
      ctx.shadowColor = 'rgba(15, 23, 42, 0.16)';
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 3;
    }

    if (kind === PrimKind.Image) {
      const layer = decodeTexLayer(kindFlags);
      const src = textures.get(layer);
      if (src) {
        const u0 = f[o + 12]!;
        const v0 = f[o + 13]!;
        const u1 = f[o + 14]!;
        const v1 = f[o + 15]!;
        const sx = u0 * src.width;
        const sy = v0 * src.height;
        const sw = Math.max(1, (u1 - u0) * src.width);
        const sh = Math.max(1, (v1 - v0) * src.height);
        ctx.drawImage(src as CanvasImageSource, sx, sy, sw, sh, x, y, w, h);
      }
      ctx.restore();
      continue;
    }

    ctx.beginPath();
    if (kind === PrimKind.Ellipse) {
      ctx.ellipse(x + w * 0.5, y + h * 0.5, Math.abs(w) * 0.5, Math.abs(h) * 0.5, 0, 0, Math.PI * 2);
    } else if (kind === PrimKind.Triangle) {
      ctx.moveTo(x + w * 0.5, y);
      ctx.lineTo(x + w, y + h);
      ctx.lineTo(x, y + h);
      ctx.closePath();
    } else if (kind === PrimKind.Diamond) {
      ctx.moveTo(x + w * 0.5, y);
      ctx.lineTo(x + w, y + h * 0.5);
      ctx.lineTo(x + w * 0.5, y + h);
      ctx.lineTo(x, y + h * 0.5);
      ctx.closePath();
    } else if (kind === PrimKind.RoundRect && radius > 0) {
      const r = Math.min(radius, w * 0.5, h * 0.5);
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    } else {
      ctx.rect(x, y, w, h);
    }

    if (hasGradient) {
      const ang = (decodeGradientAngleDeg(kindFlags) * Math.PI) / 180;
      const dx = Math.cos(ang) * w * 0.5;
      const dy = Math.sin(ang) * h * 0.5;
      const cx = x + w * 0.5;
      const cy = y + h * 0.5;
      const grad = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
      grad.addColorStop(0, unpackColorCss(fillRGBA));
      grad.addColorStop(1, unpackColorCss(fill2RGBA));
      ctx.fillStyle = grad;
      ctx.fill();
    } else if (fillRGBA !== 0) {
      ctx.fillStyle = unpackColorCss(fillRGBA);
      ctx.fill();
    }

    if (hasStroke) {
      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = unpackColorCss(strokeRGBA);
      ctx.lineWidth = strokeW;
      ctx.stroke();
    }

    ctx.restore();
  }

  ctx.restore();
}

/** LRU texture slot allocator shared across all backends. */
export class TextureSlotPool {
  private readonly maxLayers: number;
  private readonly keyToSlot = new Map<string, number>();
  private readonly slotToKey: (string | null)[];
  private readonly order: number[] = [];

  constructor(maxLayers = MAX_TEX_LAYERS) {
    this.maxLayers = maxLayers;
    this.slotToKey = new Array<string | null>(maxLayers).fill(null);
  }

  allocate(key: string): { slot: number; reused: boolean } {
    const existing = this.keyToSlot.get(key);
    if (existing !== undefined) {
      const pos = this.order.indexOf(existing);
      if (pos >= 0) {
        this.order.splice(pos, 1);
        this.order.push(existing);
      }
      return { slot: existing, reused: true };
    }
    let slot = this.slotToKey.indexOf(null);
    if (slot === -1) {
      slot = this.order.shift() ?? 0;
      const evictedKey = this.slotToKey[slot];
      if (evictedKey) this.keyToSlot.delete(evictedKey);
    }
    this.keyToSlot.set(key, slot);
    this.slotToKey[slot] = key;
    this.order.push(slot);
    return { slot, reused: false };
  }

  clear(): void {
    this.keyToSlot.clear();
    this.slotToKey.fill(null);
    this.order.length = 0;
  }

  get size(): number {
    return this.keyToSlot.size;
  }

  get capacity(): number {
    return this.maxLayers;
  }
}

/* ---------- Minimal structural WebGPU types ---------- */

interface WgpuNavigator {
  gpu?: {
    getPreferredCanvasFormat(): string;
    requestAdapter(): Promise<WgpuAdapter | null>;
  };
}
interface WgpuAdapter {
  requestDevice(): Promise<WgpuDevice>;
}
interface WgpuDevice {
  queue: {
    writeBuffer(buf: unknown, offset: number, data: ArrayBufferView | ArrayBufferLike): void;
    copyExternalImageToTexture(
      src: { source: TextureImageSource },
      dst: { texture: WgpuTex; origin?: [number, number, number] },
      size: [number, number],
    ): void;
    submit(cmds: unknown[]): void;
  };
  lost: Promise<unknown>;
  createShaderModule(d: { code: string }): unknown;
  createSampler(d: Record<string, unknown>): unknown;
  createRenderPipeline(d: Record<string, unknown>): { getBindGroupLayout(i: number): unknown };
  createTexture(d: Record<string, unknown>): WgpuTex;
  createBuffer(d: { size: number; usage: number }): WgpuBuf;
  createBindGroup(d: Record<string, unknown>): unknown;
  createCommandEncoder(): {
    beginRenderPass(d: Record<string, unknown>): {
      setPipeline(p: unknown): void;
      setBindGroup(i: number, g: unknown): void;
      draw(v: number, inst: number): void;
      end(): void;
    };
    finish(): unknown;
  };
}
interface WgpuTex {
  createView(d?: Record<string, unknown>): unknown;
  destroy(): void;
}
interface WgpuBuf {
  destroy(): void;
}

interface SharedWgpu {
  device: WgpuDevice;
  format: string;
  pipeline: { getBindGroupLayout(i: number): unknown };
  sampler: unknown;
}

let sharedWgpuPromise: Promise<SharedWgpu | null> | null = null;

function getSharedWebGpu(): Promise<SharedWgpu | null> {
  if (sharedWgpuPromise) return sharedWgpuPromise;
  sharedWgpuPromise = (async () => {
    try {
      const gpu = (globalThis.navigator as unknown as WgpuNavigator | undefined)?.gpu;
      if (!gpu) return null;
      const adapter = await gpu.requestAdapter();
      if (!adapter) return null;
      const device = await adapter.requestDevice();
      const format = gpu.getPreferredCanvasFormat();
      const module = device.createShaderModule({ code: DOD_PRIMS_WGSL });
      const pipeline = device.createRenderPipeline({
        layout: 'auto',
        vertex: { module, entryPoint: 'vs' },
        fragment: {
          module,
          entryPoint: 'fs',
          targets: [
            {
              format,
              blend: {
                color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
                alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
              },
            },
          ],
        },
        primitive: { topology: 'triangle-list' },
      });
      const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
      void device.lost.then(() => {
        sharedWgpuPromise = null;
      });
      return { device, format, pipeline, sampler };
    } catch {
      return null;
    }
  })();
  return sharedWgpuPromise;
}

function createCanvas2DSurface(canvas: HTMLCanvasElement | OffscreenCanvas): DodSurface {
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  const pool = new TextureSlotPool(MAX_TEX_LAYERS);
  const textures = new Map<number, TextureImageSource>();
  let cssW = canvas.width || 1;
  let cssH = canvas.height || 1;
  let curDpr = 1;

  return {
    backend: 'canvas2d',
    resize(w, h, dpr = 1) {
      cssW = Math.max(1, w);
      cssH = Math.max(1, h);
      curDpr = dpr;
      const bw = Math.max(1, Math.round(cssW * dpr));
      const bh = Math.max(1, Math.round(cssH * dpr));
      if (canvas.width !== bw) canvas.width = bw;
      if (canvas.height !== bh) canvas.height = bh;
      if ('style' in canvas) {
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${cssH}px`;
      }
    },
    uploadTexture(key, source) {
      const { slot } = pool.allocate(key);
      textures.set(slot, source);
      return slot;
    },
    render(buffer, clearColorCss = '#ffffff') {
      renderBufferToCanvas2D(ctx, buffer, textures, cssW, cssH, curDpr, clearColorCss);
    },
    destroy() {
      pool.clear();
      textures.clear();
    },
  };
}

function createWebGL2Surface(canvas: HTMLCanvasElement | OffscreenCanvas): DodSurface | null {
  const gl = canvas.getContext('webgl2', { antialias: true, premultipliedAlpha: true }) as WebGL2RenderingContext | null;
  if (!gl) return null;

  const compile = (type: number, src: string): WebGLShader | null => {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  };

  const vs = compile(gl.VERTEX_SHADER, DOD_PRIMS_GLSL_VS);
  const fs = compile(gl.FRAGMENT_SHADER, DOD_PRIMS_GLSL_FS);
  if (!vs || !fs) return null;

  const prog = gl.createProgram();
  if (!prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }

  const vao = gl.createVertexArray();
  const vbo = gl.createBuffer();
  const texArray = gl.createTexture();
  if (!vao || !vbo || !texArray) return null;

  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 4, gl.FLOAT, false, PRIM_STRIDE_BYTES, 0);
  gl.vertexAttribDivisor(0, 1);

  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 4, gl.FLOAT, false, PRIM_STRIDE_BYTES, 16);
  gl.vertexAttribDivisor(1, 1);

  gl.enableVertexAttribArray(2);
  gl.vertexAttribIPointer(2, 4, gl.UNSIGNED_INT, PRIM_STRIDE_BYTES, 32);
  gl.vertexAttribDivisor(2, 1);

  gl.enableVertexAttribArray(3);
  gl.vertexAttribPointer(3, 4, gl.FLOAT, false, PRIM_STRIDE_BYTES, 48);
  gl.vertexAttribDivisor(3, 1);
  gl.bindVertexArray(null);

  gl.bindTexture(gl.TEXTURE_2D_ARRAY, texArray);
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, TEX_SLOT_SIZE, TEX_SLOT_SIZE, MAX_TEX_LAYERS);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  const uViewport = gl.getUniformLocation(prog, 'uViewport');
  const uTexArray = gl.getUniformLocation(prog, 'uTexArray');
  const pool = new TextureSlotPool(MAX_TEX_LAYERS);
  let cssW = canvas.width || 1;
  let cssH = canvas.height || 1;

  return {
    backend: 'webgl2',
    resize(w, h, dpr = 1) {
      cssW = Math.max(1, w);
      cssH = Math.max(1, h);
      const bw = Math.max(1, Math.round(cssW * dpr));
      const bh = Math.max(1, Math.round(cssH * dpr));
      if (canvas.width !== bw) canvas.width = bw;
      if (canvas.height !== bh) canvas.height = bh;
      if ('style' in canvas) {
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${cssH}px`;
      }
      gl.viewport(0, 0, bw, bh);
    },
    uploadTexture(key, source) {
      const { slot } = pool.allocate(key);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, texArray);
      gl.texSubImage3D(
        gl.TEXTURE_2D_ARRAY,
        0,
        0,
        0,
        slot,
        Math.min(TEX_SLOT_SIZE, source.width),
        Math.min(TEX_SLOT_SIZE, source.height),
        1,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        source as TexImageSource,
      );
      return slot;
    },
    render(buffer, clearColorCss = '#ffffff') {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      if (clearColorCss === 'transparent') gl.clearColor(0, 0, 0, 0);
      else gl.clearColor(1, 1, 1, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (buffer.count === 0) return;

      gl.useProgram(prog);
      gl.uniform2f(uViewport, cssW, cssH);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, texArray);
      gl.uniform1i(uTexArray, 0);

      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, buffer.activeBytes(), gl.DYNAMIC_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, buffer.count);
      gl.bindVertexArray(null);
    },
    destroy() {
      pool.clear();
      gl.deleteTexture(texArray);
      gl.deleteBuffer(vbo);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(prog);
    },
  };
}

/**
 * Create a True-DOD graphics surface: prefers raw WGSL WebGPU, falls back to WebGL2, then Canvas 2D.
 * Automatically classifies Dawn lost-device errors and recovers on the fallback backend.
 */
export async function createDodSurface(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  options: { preferBackend?: GpuBackendKind } = {},
): Promise<DodSurface> {
  if (options.preferBackend === 'canvas2d') return createCanvas2DSurface(canvas);
  if (options.preferBackend === 'webgl2') {
    return createWebGL2Surface(canvas) ?? createCanvas2DSurface(canvas);
  }

  try {
    const shared = await getSharedWebGpu();
    const ctx = shared
      ? (canvas.getContext('webgpu') as {
          configure(c: { device: WgpuDevice; format: string; alphaMode?: string }): void;
          getCurrentTexture(): WgpuTex;
          unconfigure?(): void;
        } | null)
      : null;

    if (shared && ctx) {
      ctx.configure({ device: shared.device, format: shared.format, alphaMode: 'premultiplied' });
      const vpBuf = shared.device.createBuffer({ size: 16, usage: 0x48 }); // UNIFORM | COPY_DST
      let primCapacityBytes = 256 * PRIM_STRIDE_BYTES;
      let primBuf = shared.device.createBuffer({ size: primCapacityBytes, usage: 0x88 }); // STORAGE | COPY_DST
      const texArray = shared.device.createTexture({
        size: [TEX_SLOT_SIZE, TEX_SLOT_SIZE, MAX_TEX_LAYERS],
        format: 'rgba8unorm',
        usage: 0x16, // TEXTURE_BINDING | COPY_DST | RENDER_ATTACHMENT
      });
      const texView = texArray.createView({ dimension: '2d-array' });
      const makeBindGroup = () =>
        shared.device.createBindGroup({
          layout: shared.pipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: vpBuf } },
            { binding: 1, resource: { buffer: primBuf } },
            { binding: 2, resource: shared.sampler },
            { binding: 3, resource: texView },
          ],
        });
      let bindGroup = makeBindGroup();
      const pool = new TextureSlotPool(MAX_TEX_LAYERS);
      const vpData = new Float32Array(4);
      let cssW = canvas.width || 1;
      let cssH = canvas.height || 1;

      return {
        backend: 'webgpu',
        resize(w, h, dpr = 1) {
          cssW = Math.max(1, w);
          cssH = Math.max(1, h);
          const bw = Math.max(1, Math.round(cssW * dpr));
          const bh = Math.max(1, Math.round(cssH * dpr));
          if (canvas.width !== bw) canvas.width = bw;
          if (canvas.height !== bh) canvas.height = bh;
          if ('style' in canvas) {
            canvas.style.width = `${cssW}px`;
            canvas.style.height = `${cssH}px`;
          }
          vpData[0] = cssW;
          vpData[1] = cssH;
          shared.device.queue.writeBuffer(vpBuf, 0, vpData);
        },
        uploadTexture(key, source) {
          const { slot } = pool.allocate(key);
          shared.device.queue.copyExternalImageToTexture(
            { source },
            { texture: texArray, origin: [0, 0, slot] },
            [Math.min(TEX_SLOT_SIZE, source.width), Math.min(TEX_SLOT_SIZE, source.height)],
          );
          return slot;
        },
        render(buffer, clearColorCss = '#ffffff') {
          const bytes = buffer.activeBytes();
          if (bytes.byteLength > primCapacityBytes) {
            primBuf.destroy();
            while (primCapacityBytes < bytes.byteLength) primCapacityBytes *= 2;
            primBuf = shared.device.createBuffer({ size: primCapacityBytes, usage: 0x88 });
            bindGroup = makeBindGroup();
          }
          if (bytes.byteLength > 0) {
            shared.device.queue.writeBuffer(primBuf, 0, bytes);
          }
          const enc = shared.device.createCommandEncoder();
          const clear = clearColorCss === 'transparent' ? { r: 0, g: 0, b: 0, a: 0 } : { r: 1, g: 1, b: 1, a: 1 };
          const pass = enc.beginRenderPass({
            colorAttachments: [
              {
                view: ctx.getCurrentTexture().createView(),
                clearValue: clear,
                loadOp: 'clear',
                storeOp: 'store',
              },
            ],
          });
          if (buffer.count > 0) {
            pass.setPipeline(shared.pipeline);
            pass.setBindGroup(0, bindGroup);
            pass.draw(6, buffer.count);
          }
          pass.end();
          shared.device.queue.submit([enc.finish()]);
        },
        destroy() {
          pool.clear();
          vpBuf.destroy();
          primBuf.destroy();
          texArray.destroy();
          ctx.unconfigure?.();
        },
      };
    }
  } catch (error) {
    if (isDawnDeviceLostError(error)) {
      sharedWgpuPromise = null;
    }
  }

  return createWebGL2Surface(canvas) ?? createCanvas2DSurface(canvas);
}
