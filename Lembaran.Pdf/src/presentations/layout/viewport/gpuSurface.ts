/**
 * Zero-allocation GPU tile compositor for a single PDF page canvas.
 *
 * WebGPU path:
 *  - Single shared GPUDevice across all pages.
 *  - 1 full-page base texture + 1 lazily allocated `texture_2d_array` (512 × 512 × 48).
 *  - 1 pre-allocated Float32Array instance span + 1 storage GPUBuffer.
 *  - Uploading a tile writes straight into layer `slot` via `copyExternalImageToTexture`
 *    with ZERO `createTexture`, ZERO `createBuffer`, ZERO `createBindGroup`, and
 *    ZERO JS typed-array allocations during pan/zoom.
 *  - Renders the base + all visible tiles in at most 2 GPU draw calls (1 instanced draw).
 *
 * Automatic fallback: WebGPU -> WebGL2 (pooled texture slots) -> Canvas 2D.
 */
import { isDawnDeviceLostError } from '@lembaran/graphics';

export interface TileRect {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

export type TileSource = ImageBitmap | HTMLCanvasElement;

export interface GpuTileSurface {
  readonly backend: 'webgpu' | 'webgl2' | 'canvas2d';
  resize(backingW: number, backingH: number, cssW: number, cssH: number): void;
  setBase(source: TileSource): void;
  setTile(key: string, rect: TileRect, source: TileSource): void;
  clearTiles(): void;
  hasTile(key: string): boolean;
  render(): void;
  destroy(): void;
}

const MAX_TILES = 48;
const TILE_LAYER_PX = 512;
const FLOATS_PER_INSTANCE = 8;
const BYTES_PER_INSTANCE = FLOATS_PER_INSTANCE * 4;
const FULL_RECT: TileRect = { u0: 0, v0: 0, u1: 1, v1: 1 };

function closeSource(source: TileSource): void {
  if (typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap) {
    source.close();
  }
}

function sourceSize(source: TileSource): { width: number; height: number } {
  return { width: Math.max(1, source.width), height: Math.max(1, source.height) };
}

/* ---------- Minimal structural WebGPU types (avoids adding @webgpu/types) ---------- */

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
  queue: WgpuQueue;
  lost: Promise<unknown>;
  createShaderModule(desc: { code: string }): unknown;
  createSampler(desc: Record<string, unknown>): unknown;
  createRenderPipeline(desc: Record<string, unknown>): WgpuRenderPipeline;
  createTexture(desc: Record<string, unknown>): WgpuTexture;
  createBuffer(desc: { size: number; usage: number }): WgpuBuffer;
  createBindGroup(desc: Record<string, unknown>): unknown;
  createCommandEncoder(): WgpuCommandEncoder;
}
interface WgpuQueue {
  writeBuffer(
    buffer: WgpuBuffer,
    bufferOffset: number,
    data: BufferSource,
    dataOffset?: number,
    size?: number,
  ): void;
  copyExternalImageToTexture(
    source: { source: TileSource },
    dest: { texture: WgpuTexture; origin?: [number, number, number] },
    size: [number, number],
  ): void;
  submit(commands: unknown[]): void;
}
interface WgpuRenderPipeline {
  getBindGroupLayout(index: number): unknown;
}
interface WgpuTexture {
  createView(desc?: Record<string, unknown>): unknown;
  destroy(): void;
}
interface WgpuBuffer {
  destroy(): void;
}
interface WgpuCommandEncoder {
  beginRenderPass(desc: Record<string, unknown>): WgpuRenderPass;
  finish(): unknown;
}
interface WgpuRenderPass {
  setPipeline(pipeline: WgpuRenderPipeline): void;
  setBindGroup(index: number, group: unknown): void;
  draw(vertexCount: number, instanceCount?: number): void;
  end(): void;
}
interface WgpuCanvasContext {
  configure(config: { device: WgpuDevice; format: string; alphaMode?: string }): void;
  getCurrentTexture(): WgpuTexture;
  unconfigure?(): void;
}

/* ---------- Shared WebGPU device + dual pipelines (base + instanced 2D array) ---------- */

const BASE_WGSL = /* wgsl */ `
@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var tex: texture_2d<f32>;

struct Out {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs(@builtin(vertex_index) idx: u32) -> Out {
  var corners = array<vec2<f32>, 6>(
    vec2<f32>(0.0, 0.0), vec2<f32>(1.0, 0.0), vec2<f32>(0.0, 1.0),
    vec2<f32>(0.0, 1.0), vec2<f32>(1.0, 0.0), vec2<f32>(1.0, 1.0),
  );
  let c = corners[idx];
  var out: Out;
  out.pos = vec4<f32>(c.x * 2.0 - 1.0, 1.0 - c.y * 2.0, 0.0, 1.0);
  out.uv = c;
  return out;
}

@fragment
fn fs(in: Out) -> @location(0) vec4<f32> {
  return textureSample(tex, samp, in.uv);
}
`;

const TILE_ARRAY_WGSL = /* wgsl */ `
struct TileInstance {
  bounds: vec4<f32>,  // u0, v0, u1, v1
  uvLayer: vec4<f32>, // uvScaleX, uvScaleY, layerIndex, 0
};

@group(0) @binding(0) var<storage, read> instances: array<TileInstance>;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var tileArray: texture_2d_array<f32>;

struct Out {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) @interpolate(flat) layer: u32,
};

@vertex
fn vs(@builtin(vertex_index) idx: u32, @builtin(instance_index) inst: u32) -> Out {
  var corners = array<vec2<f32>, 6>(
    vec2<f32>(0.0, 0.0), vec2<f32>(1.0, 0.0), vec2<f32>(0.0, 1.0),
    vec2<f32>(0.0, 1.0), vec2<f32>(1.0, 0.0), vec2<f32>(1.0, 1.0),
  );
  let t = instances[inst];
  let c = corners[idx];
  let u = mix(t.bounds.x, t.bounds.z, c.x);
  let v = mix(t.bounds.y, t.bounds.w, c.y);
  var out: Out;
  out.pos = vec4<f32>(u * 2.0 - 1.0, 1.0 - v * 2.0, 0.0, 1.0);
  out.uv = vec2<f32>(c.x * t.uvLayer.x, c.y * t.uvLayer.y);
  out.layer = u32(t.uvLayer.z + 0.5);
  return out;
}

@fragment
fn fs(in: Out) -> @location(0) vec4<f32> {
  return textureSample(tileArray, samp, in.uv, in.layer);
}
`;

// GPUBufferUsage.STORAGE (0x80) | COPY_DST (0x08)
const STORAGE_COPY_DST = 0x88;
// GPUTextureUsage.TEXTURE_BINDING (0x04) | COPY_DST (0x02) | RENDER_ATTACHMENT (0x10)
const TEX_USAGE = 0x16;

interface SharedWebGpu {
  device: WgpuDevice;
  format: string;
  basePipeline: WgpuRenderPipeline;
  tilePipeline: WgpuRenderPipeline;
  nearestSampler: unknown;
  linearSampler: unknown;
}

let sharedGpuPromise: Promise<SharedWebGpu | null> | null = null;

function getSharedWebGpu(): Promise<SharedWebGpu | null> {
  if (sharedGpuPromise) return sharedGpuPromise;
  sharedGpuPromise = (async () => {
    try {
      const gpu = (navigator as unknown as WgpuNavigator).gpu;
      if (!gpu) return null;
      const adapter = await gpu.requestAdapter();
      if (!adapter) return null;
      const device = await adapter.requestDevice();
      const format = gpu.getPreferredCanvasFormat();

      const baseModule = device.createShaderModule({ code: BASE_WGSL });
      const basePipeline = device.createRenderPipeline({
        layout: 'auto',
        vertex: { module: baseModule, entryPoint: 'vs' },
        fragment: { module: baseModule, entryPoint: 'fs', targets: [{ format }] },
        primitive: { topology: 'triangle-list' },
      });

      const tileModule = device.createShaderModule({ code: TILE_ARRAY_WGSL });
      const tilePipeline = device.createRenderPipeline({
        layout: 'auto',
        vertex: { module: tileModule, entryPoint: 'vs' },
        fragment: { module: tileModule, entryPoint: 'fs', targets: [{ format }] },
        primitive: { topology: 'triangle-list' },
      });

      const nearestSampler = device.createSampler({
        magFilter: 'nearest',
        minFilter: 'nearest',
        addressModeU: 'clamp-to-edge',
        addressModeV: 'clamp-to-edge',
      });
      const linearSampler = device.createSampler({
        magFilter: 'linear',
        minFilter: 'linear',
        addressModeU: 'clamp-to-edge',
        addressModeV: 'clamp-to-edge',
      });

      void device.lost.then(() => {
        sharedGpuPromise = null;
      });
      return { device, format, basePipeline, tilePipeline, nearestSampler, linearSampler };
    } catch {
      return null;
    }
  })();
  return sharedGpuPromise;
}

/* ---------- WebGPU Surface (Texture2DArray + Pre-allocated Instance Span) ---------- */

interface TileSlotRecord {
  layer: number;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  uvScaleX: number;
  uvScaleY: number;
}

const ownerMap = new WeakMap<HTMLCanvasElement, symbol>();

function createWebGpuSurface(canvas: HTMLCanvasElement, shared: SharedWebGpu): GpuTileSurface | null {
  const ctx = canvas.getContext('webgpu') as unknown as WgpuCanvasContext | null;
  if (!ctx) return null;

  const owner = Symbol('webgpu-surface');
  ownerMap.set(canvas, owner);
  let configured = false;
  let destroyed = false;

  // Base preview texture (reused in-place when dimensions match)
  let baseTex: WgpuTexture | null = null;
  let baseTexW = 0;
  let baseTexH = 0;
  let baseBindGroupNearest: unknown = null;
  let baseBindGroupLinear: unknown = null;

  // Lazily allocated 2D Texture Array + pre-allocated instance buffer & typed span
  let tileArray: WgpuTexture | null = null;
  let instanceBuf: WgpuBuffer | null = null;
  let tileBindGroup: unknown = null;
  const instanceSpan = new Float32Array(MAX_TILES * FLOATS_PER_INSTANCE);
  const freeLayers: number[] = [];
  for (let i = MAX_TILES - 1; i >= 0; i -= 1) freeLayers.push(i);
  const tiles = new Map<string, TileSlotRecord>();
  let instancesDirty = false;

  const configure = () => {
    if (destroyed || canvas.width <= 0 || canvas.height <= 0) return;
    ctx.configure({ device: shared.device, format: shared.format, alphaMode: 'opaque' });
    configured = true;
  };

  const ensureTileResources = () => {
    if (tileArray) return;
    tileArray = shared.device.createTexture({
      size: [TILE_LAYER_PX, TILE_LAYER_PX, MAX_TILES],
      dimension: '2d',
      format: 'rgba8unorm',
      usage: TEX_USAGE,
    });
    instanceBuf = shared.device.createBuffer({
      size: MAX_TILES * BYTES_PER_INSTANCE,
      usage: STORAGE_COPY_DST,
    });
    tileBindGroup = shared.device.createBindGroup({
      layout: shared.tilePipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: instanceBuf } },
        { binding: 1, resource: shared.linearSampler },
        { binding: 2, resource: tileArray.createView({ dimension: '2d-array' }) },
      ],
    });
  };

  return {
    backend: 'webgpu',
    resize(backingW, backingH, cssW, cssH) {
      if (destroyed) return;
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;
      if (canvas.width !== backingW || canvas.height !== backingH || !configured) {
        canvas.width = backingW;
        canvas.height = backingH;
        configure();
      }
    },
    setBase(source) {
      if (destroyed) {
        closeSource(source);
        return;
      }
      const { width, height } = sourceSize(source);
      if (!baseTex || baseTexW !== width || baseTexH !== height) {
        baseTex?.destroy();
        baseTex = shared.device.createTexture({
          size: [width, height, 1],
          format: 'rgba8unorm',
          usage: TEX_USAGE,
        });
        baseTexW = width;
        baseTexH = height;
        const view = baseTex.createView();
        baseBindGroupNearest = shared.device.createBindGroup({
          layout: shared.basePipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: shared.nearestSampler },
            { binding: 1, resource: view },
          ],
        });
        baseBindGroupLinear = shared.device.createBindGroup({
          layout: shared.basePipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: shared.linearSampler },
            { binding: 1, resource: view },
          ],
        });
      }
      shared.device.queue.copyExternalImageToTexture({ source }, { texture: baseTex }, [width, height]);
      closeSource(source);
    },
    setTile(key, rect, source) {
      if (destroyed) {
        closeSource(source);
        return;
      }
      ensureTileResources();
      if (!tileArray) {
        closeSource(source);
        return;
      }

      const { width, height } = sourceSize(source);
      const copyW = Math.min(width, TILE_LAYER_PX);
      const copyH = Math.min(height, TILE_LAYER_PX);

      let layer: number;
      const existing = tiles.get(key);
      if (existing) {
        layer = existing.layer;
        tiles.delete(key);
      } else if (freeLayers.length > 0) {
        layer = freeLayers.pop()!;
      } else {
        // Evict LRU tile slot without destroying any GPU texture.
        const oldestKey = tiles.keys().next().value!;
        const oldest = tiles.get(oldestKey)!;
        layer = oldest.layer;
        tiles.delete(oldestKey);
      }

      shared.device.queue.copyExternalImageToTexture(
        { source },
        { texture: tileArray, origin: [0, 0, layer] },
        [copyW, copyH],
      );
      closeSource(source);

      tiles.set(key, {
        layer,
        u0: rect.u0,
        v0: rect.v0,
        u1: rect.u1,
        v1: rect.v1,
        uvScaleX: copyW / TILE_LAYER_PX,
        uvScaleY: copyH / TILE_LAYER_PX,
      });
      instancesDirty = true;
    },
    clearTiles() {
      for (const rec of tiles.values()) freeLayers.push(rec.layer);
      tiles.clear();
      instancesDirty = true;
    },
    hasTile: (key) => tiles.has(key),
    render() {
      if (destroyed || (!baseBindGroupNearest && tiles.size === 0)) return;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          if (!configured) configure();
          if (!configured) return;
          const count = tiles.size;
          if (count > 0 && instancesDirty && instanceBuf) {
            let offset = 0;
            for (const rec of tiles.values()) {
              instanceSpan[offset] = rec.u0;
              instanceSpan[offset + 1] = rec.v0;
              instanceSpan[offset + 2] = rec.u1;
              instanceSpan[offset + 3] = rec.v1;
              instanceSpan[offset + 4] = rec.uvScaleX;
              instanceSpan[offset + 5] = rec.uvScaleY;
              instanceSpan[offset + 6] = rec.layer;
              instanceSpan[offset + 7] = 0;
              offset += FLOATS_PER_INSTANCE;
            }
            shared.device.queue.writeBuffer(
              instanceBuf,
              0,
              instanceSpan.buffer,
              0,
              count * BYTES_PER_INSTANCE,
            );
            instancesDirty = false;
          }

          const view = ctx.getCurrentTexture().createView();
          const encoder = shared.device.createCommandEncoder();
          const pass = encoder.beginRenderPass({
            colorAttachments: [
              {
                view,
                clearValue: { r: 1, g: 1, b: 1, a: 1 },
                loadOp: 'clear',
                storeOp: 'store',
              },
            ],
          });
          const isOneToOne = baseTexW === canvas.width && baseTexH === canvas.height;
          const activeBaseGroup = isOneToOne ? baseBindGroupNearest : baseBindGroupLinear;
          if (activeBaseGroup) {
            pass.setPipeline(shared.basePipeline);
            pass.setBindGroup(0, activeBaseGroup);
            pass.draw(6);
          }
          if (count > 0 && tileBindGroup) {
            pass.setPipeline(shared.tilePipeline);
            pass.setBindGroup(0, tileBindGroup);
            pass.draw(6, count);
          }
          pass.end();
          shared.device.queue.submit([encoder.finish()]);
          return;
        } catch {
          configured = false;
        }
      }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      baseTex?.destroy();
      baseTex = null;
      baseBindGroupNearest = null;
      baseBindGroupLinear = null;
      tileArray?.destroy();
      tileArray = null;
      instanceBuf?.destroy();
      instanceBuf = null;
      tileBindGroup = null;
      tiles.clear();
      // Only unconfigure if no newer surface (e.g. React StrictMode remount) owns this canvas.
      if (ownerMap.get(canvas) === owner) {
        ownerMap.delete(canvas);
        ctx.unconfigure?.();
      }
    },
  };
}

/* ---------- WebGL2 Fallback Surface (Pooled Texture Slots) ---------- */

const GLSL_VS = `#version 300 es
uniform vec4 uRect;
out vec2 vUv;
void main() {
  vec2 corners[6] = vec2[6](
    vec2(0.0, 0.0), vec2(1.0, 0.0), vec2(0.0, 1.0),
    vec2(0.0, 1.0), vec2(1.0, 0.0), vec2(1.0, 1.0)
  );
  vec2 c = corners[gl_VertexID];
  float u = mix(uRect.x, uRect.z, c.x);
  float v = mix(uRect.y, uRect.w, c.y);
  gl_Position = vec4(u * 2.0 - 1.0, 1.0 - v * 2.0, 0.0, 1.0);
  vUv = c;
}`;

const GLSL_FS = `#version 300 es
precision mediump float;
uniform sampler2D uTex;
in vec2 vUv;
out vec4 outColor;
void main() {
  outColor = texture(uTex, vUv);
}`;

interface GlTileEntry {
  texture: WebGLTexture;
  w: number;
  h: number;
  rect: TileRect;
}

function createWebGl2Surface(canvas: HTMLCanvasElement): GpuTileSurface | null {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: false });
  if (!gl) return null;

  const compile = (type: number, src: string): WebGLShader | null => {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  };

  const vs = compile(gl.VERTEX_SHADER, GLSL_VS);
  const fs = compile(gl.FRAGMENT_SHADER, GLSL_FS);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }

  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }

  const vao = gl.createVertexArray();
  const uRectLoc = gl.getUniformLocation(program, 'uRect');
  const uTexLoc = gl.getUniformLocation(program, 'uTex');

  let base: GlTileEntry | null = null;
  const tiles = new Map<string, GlTileEntry>();
  const freeTextures: WebGLTexture[] = [];
  let destroyed = false;

  const makeTexture = (): WebGLTexture | null => {
    const texture = freeTextures.pop() ?? gl.createTexture();
    if (!texture) return null;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return texture;
  };

  const uploadInto = (entry: GlTileEntry, source: TileSource) => {
    const { width, height } = sourceSize(source);
    gl.bindTexture(gl.TEXTURE_2D, entry.texture);
    if (entry.w === width && entry.h === height) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      entry.w = width;
      entry.h = height;
    }
  };

  const drawEntry = (entry: GlTileEntry) => {
    gl.uniform4f(uRectLoc, entry.rect.u0, entry.rect.v0, entry.rect.u1, entry.rect.v1);
    gl.bindTexture(gl.TEXTURE_2D, entry.texture);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  };

  return {
    backend: 'webgl2',
    resize(backingW, backingH, cssW, cssH) {
      if (destroyed) return;
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;
      if (canvas.width !== backingW || canvas.height !== backingH) {
        canvas.width = backingW;
        canvas.height = backingH;
      }
      gl.viewport(0, 0, backingW, backingH);
    },
    setBase(source) {
      if (destroyed) {
        closeSource(source);
        return;
      }
      if (!base) {
        const texture = makeTexture();
        if (!texture) {
          closeSource(source);
          return;
        }
        base = { texture, w: 0, h: 0, rect: FULL_RECT };
      }
      uploadInto(base, source);
      closeSource(source);
    },
    setTile(key, rect, source) {
      if (destroyed) {
        closeSource(source);
        return;
      }
      let entry = tiles.get(key);
      if (entry) {
        tiles.delete(key);
      } else if (tiles.size >= MAX_TILES) {
        const oldestKey = tiles.keys().next().value!;
        entry = tiles.get(oldestKey)!;
        tiles.delete(oldestKey);
      } else {
        const texture = makeTexture();
        if (!texture) {
          closeSource(source);
          return;
        }
        entry = { texture, w: 0, h: 0, rect };
      }
      entry.rect = rect;
      uploadInto(entry, source);
      closeSource(source);
      tiles.set(key, entry);
    },
    clearTiles() {
      for (const entry of tiles.values()) {
        if (freeTextures.length < MAX_TILES) freeTextures.push(entry.texture);
        else gl.deleteTexture(entry.texture);
      }
      tiles.clear();
    },
    hasTile: (key) => tiles.has(key),
    render() {
      if (destroyed || (!base && tiles.size === 0)) return;
      gl.clearColor(1, 1, 1, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(program);
      gl.bindVertexArray(vao);
      gl.activeTexture(gl.TEXTURE0);
      gl.uniform1i(uTexLoc, 0);
      if (base) {
        const filter = base.w === canvas.width && base.h === canvas.height ? gl.NEAREST : gl.LINEAR;
        gl.bindTexture(gl.TEXTURE_2D, base.texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
        drawEntry(base);
      }
      for (const entry of tiles.values()) {
        gl.bindTexture(gl.TEXTURE_2D, entry.texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        drawEntry(entry);
      }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (base) gl.deleteTexture(base.texture);
      base = null;
      for (const entry of tiles.values()) gl.deleteTexture(entry.texture);
      tiles.clear();
      for (const tex of freeTextures) gl.deleteTexture(tex);
      freeTextures.length = 0;
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
    },
  };
}

/* ---------- Canvas 2D Fallback Surface ---------- */

function createCanvas2dSurface(canvas: HTMLCanvasElement): GpuTileSurface {
  const ctx = canvas.getContext('2d');
  let base: TileSource | null = null;
  const tiles = new Map<string, { rect: TileRect; source: TileSource }>();
  let destroyed = false;

  return {
    backend: 'canvas2d',
    resize(backingW, backingH, cssW, cssH) {
      if (destroyed) return;
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;
      if (canvas.width !== backingW || canvas.height !== backingH) {
        canvas.width = backingW;
        canvas.height = backingH;
      }
    },
    setBase(source) {
      if (destroyed) {
        closeSource(source);
        return;
      }
      if (base) closeSource(base);
      base = source;
    },
    setTile(key, rect, source) {
      if (destroyed) {
        closeSource(source);
        return;
      }
      const existing = tiles.get(key);
      if (existing) {
        closeSource(existing.source);
        tiles.delete(key);
      }
      while (tiles.size >= MAX_TILES) {
        const oldest = tiles.keys().next().value;
        if (oldest === undefined) break;
        const entry = tiles.get(oldest);
        if (entry) closeSource(entry.source);
        tiles.delete(oldest);
      }
      tiles.set(key, { rect, source });
    },
    clearTiles() {
      for (const entry of tiles.values()) closeSource(entry.source);
      tiles.clear();
    },
    hasTile: (key) => tiles.has(key),
    render() {
      if (destroyed || !ctx) return;
      const w = canvas.width;
      const h = canvas.height;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      if (base) ctx.drawImage(base, 0, 0, w, h);
      for (const { rect, source } of tiles.values()) {
        ctx.drawImage(
          source,
          rect.u0 * w,
          rect.v0 * h,
          (rect.u1 - rect.u0) * w,
          (rect.v1 - rect.v0) * h,
        );
      }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (base) closeSource(base);
      base = null;
      for (const entry of tiles.values()) closeSource(entry.source);
      tiles.clear();
    },
  };
}

/**
 * Acquires the best available GPU tile surface for `canvas`: WebGPU -> WebGL2 -> Canvas 2D.
 * Always succeeds so the reader never fails on headless or software-rendered browsers.
 */
export async function createGpuTileSurface(canvas: HTMLCanvasElement): Promise<GpuTileSurface> {
  try {
    const shared = await getSharedWebGpu();
    if (shared) {
      const webgpu = createWebGpuSurface(canvas, shared);
      if (webgpu) return webgpu;
    }
  } catch (error) {
    if (isDawnDeviceLostError(error)) {
      sharedGpuPromise = null;
    }
  }
  const webgl2 = createWebGl2Surface(canvas);
  if (webgl2) return webgl2;
  return createCanvas2dSurface(canvas);
}
