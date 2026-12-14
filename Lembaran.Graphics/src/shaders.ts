/**
 * WebGPU (WGSL) and WebGL2 (GLSL ES 3.00) shaders for True-DOD instanced 2D SDF rendering.
 *
 * One single instanced draw call (`draw(6, instanceCount)`) renders every rect, rounded rect,
 * ellipse, triangle, diamond, line, linear gradient, stroke border, and `<a:srcRect>` cropped
 * image from a contiguous 64-byte-per-primitive storage/attribute buffer.
 */

export const DOD_PRIMS_WGSL = /* wgsl */ `
struct Viewport {
  size: vec2<f32>,   // CSS width, CSS height
  _pad: vec2<f32>,
};

struct Prim {
  bounds: vec4<f32>, // x, y, w, h
  geom: vec4<f32>,   // cornerRadius, rotRad, strokeWidth, opacity
  style: vec4<u32>,  // fillRGBA, fill2RGBA, strokeRGBA, kindFlags
  uvCrop: vec4<f32>, // u0, v0, u1, v1
};

@group(0) @binding(0) var<uniform> vp: Viewport;
@group(0) @binding(1) var<storage, read> prims: array<Prim>;
@group(0) @binding(2) var texSampler: sampler;
@group(0) @binding(3) var texArray: texture_2d_array<f32>;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) localPx: vec2<f32>,
  @location(1) sizePx: vec2<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) @interpolate(flat) fillCol: vec4<f32>,
  @location(4) @interpolate(flat) fill2Col: vec4<f32>,
  @location(5) @interpolate(flat) strokeCol: vec4<f32>,
  @location(6) @interpolate(flat) params: vec4<f32>, // radius, strokeW, opacity, gradAngle
  @location(7) @interpolate(flat) meta: vec3<u32>,   // kind, flags, texLayer
};

fn unpackRGBA(c: u32) -> vec4<f32> {
  return vec4<f32>(
    f32((c >> 24u) & 255u) / 255.0,
    f32((c >> 16u) & 255u) / 255.0,
    f32((c >> 8u) & 255u) / 255.0,
    f32(c & 255u) / 255.0
  );
}

@vertex
fn vs(@builtin(vertex_index) vid: u32, @builtin(instance_index) iid: u32) -> VsOut {
  var corners = array<vec2<f32>, 6>(
    vec2<f32>(0.0, 0.0), vec2<f32>(1.0, 0.0), vec2<f32>(0.0, 1.0),
    vec2<f32>(0.0, 1.0), vec2<f32>(1.0, 0.0), vec2<f32>(1.0, 1.0),
  );
  let p = prims[iid];
  let c = corners[vid];
  let sz = max(p.bounds.zw, vec2<f32>(0.001, 0.001));
  let center = p.bounds.xy + sz * 0.5;
  let local = (c - vec2<f32>(0.5, 0.5)) * sz;

  let rot = p.geom.y;
  let cs = cos(rot);
  let sn = sin(rot);
  let world = center + vec2<f32>(local.x * cs - local.y * sn, local.x * sn + local.y * cs);

  let ndc = vec2<f32>(
    (world.x / vp.size.x) * 2.0 - 1.0,
    1.0 - (world.y / vp.size.y) * 2.0
  );

  let kf = p.style.w;
  let kind = kf & 255u;
  let flags = (kf >> 8u) & 255u;
  let texLayer = (kf >> 16u) & 255u;
  let angleRad = (f32((kf >> 24u) & 255u) / 255.0) * 6.2831853;

  var u = mix(p.uvCrop.x, p.uvCrop.z, c.x);
  var v = mix(p.uvCrop.y, p.uvCrop.w, c.y);
  if ((flags & 4u) != 0u) { u = mix(p.uvCrop.z, p.uvCrop.x, c.x); }
  if ((flags & 8u) != 0u) { v = mix(p.uvCrop.w, p.uvCrop.y, c.y); }

  var out: VsOut;
  out.pos = vec4<f32>(ndc, 0.0, 1.0);
  out.localPx = local;
  out.sizePx = sz;
  out.uv = vec2<f32>(u, v);
  out.fillCol = unpackRGBA(p.style.x);
  out.fill2Col = unpackRGBA(p.style.y);
  out.strokeCol = unpackRGBA(p.style.z);
  out.params = vec4<f32>(p.geom.x, p.geom.z, p.geom.w, angleRad);
  out.meta = vec3<u32>(kind, flags, texLayer);
  return out;
}

fn sdRoundBox(p: vec2<f32>, b: vec2<f32>, r: f32) -> f32 {
  let rr = min(r, min(b.x, b.y));
  let q = abs(p) - b + vec2<f32>(rr, rr);
  return min(max(q.x, q.y), 0.0) + length(max(q, vec2<f32>(0.0, 0.0))) - rr;
}

fn sdEllipseApprox(p: vec2<f32>, b: vec2<f32>) -> f32 {
  let k = length(p / max(b, vec2<f32>(0.001, 0.001)));
  return (k - 1.0) * min(b.x, b.y);
}

@fragment
fn fs(in: VsOut) -> @location(0) vec4<f32> {
  let halfSz = in.sizePx * 0.5;
  let kind = in.meta.x;
  let flags = in.meta.y;

  var dist = sdRoundBox(in.localPx, halfSz, in.params.x);
  if (kind == 2u) {
    dist = sdEllipseApprox(in.localPx, halfSz);
  } else if (kind == 6u) {
    let q = abs(in.localPx) / max(halfSz, vec2<f32>(0.001, 0.001));
    dist = (q.x + q.y - 1.0) * min(halfSz.x, halfSz.y) * 0.7071;
  }

  let aa = max(fwidth(dist), 0.75);
  let fillAlpha = 1.0 - smoothstep(-aa, aa, dist);
  if (fillAlpha <= 0.001) { discard; }

  var col = in.fillCol;
  if (kind == 4u) {
    col = textureSample(texArray, texSampler, in.uv, in.meta.z);
  } else if ((flags & 1u) != 0u) {
    let dir = vec2<f32>(cos(in.params.w), sin(in.params.w));
    let normPos = in.localPx / max(in.sizePx, vec2<f32>(1.0, 1.0));
    let t = clamp(dot(normPos, dir) + 0.5, 0.0, 1.0);
    col = mix(in.fillCol, in.fill2Col, t);
  }

  let strokeW = in.params.y;
  if ((flags & 2u) != 0u && strokeW > 0.0) {
    let innerAlpha = 1.0 - smoothstep(-aa, aa, dist + strokeW);
    let borderMix = clamp(fillAlpha - innerAlpha, 0.0, 1.0);
    col = mix(col, in.strokeCol, borderMix);
  }

  let finalAlpha = col.a * fillAlpha * in.params.z;
  return vec4<f32>(col.rgb * finalAlpha, finalAlpha);
}
`;

export const DOD_PRIMS_GLSL_VS = `#version 300 es
precision highp float;
precision highp int;

uniform vec2 uViewport;

layout(location = 0) in vec4 aBounds;
layout(location = 1) in vec4 aGeom;
layout(location = 2) in uvec4 aStyle;
layout(location = 3) in vec4 aUvCrop;

out vec2 vLocalPx;
out vec2 vSizePx;
out vec2 vUv;
flat out vec4 vFillCol;
flat out vec4 vFill2Col;
flat out vec4 vStrokeCol;
flat out vec4 vParams;
flat out uvec3 vMeta;

vec4 unpackRGBA(uint c) {
  return vec4(
    float((c >> 24u) & 255u) / 255.0,
    float((c >> 16u) & 255u) / 255.0,
    float((c >> 8u) & 255u) / 255.0,
    float(c & 255u) / 255.0
  );
}

void main() {
  const vec2 corners[6] = vec2[6](
    vec2(0.0, 0.0), vec2(1.0, 0.0), vec2(0.0, 1.0),
    vec2(0.0, 1.0), vec2(1.0, 0.0), vec2(1.0, 1.0)
  );
  vec2 c = corners[gl_VertexID];
  vec2 sz = max(aBounds.zw, vec2(0.001));
  vec2 center = aBounds.xy + sz * 0.5;
  vec2 local = (c - vec2(0.5)) * sz;
  float cs = cos(aGeom.y);
  float sn = sin(aGeom.y);
  vec2 world = center + vec2(local.x * cs - local.y * sn, local.x * sn + local.y * cs);
  vec2 ndc = vec2((world.x / uViewport.x) * 2.0 - 1.0, 1.0 - (world.y / uViewport.y) * 2.0);
  gl_Position = vec4(ndc, 0.0, 1.0);

  uint kf = aStyle.w;
  uint kind = kf & 255u;
  uint flags = (kf >> 8u) & 255u;
  uint texLayer = (kf >> 16u) & 255u;
  float angleRad = (float((kf >> 24u) & 255u) / 255.0) * 6.2831853;

  vLocalPx = local;
  vSizePx = sz;
  vUv = vec2(mix(aUvCrop.x, aUvCrop.z, c.x), mix(aUvCrop.y, aUvCrop.w, c.y));
  vFillCol = unpackRGBA(aStyle.x);
  vFill2Col = unpackRGBA(aStyle.y);
  vStrokeCol = unpackRGBA(aStyle.z);
  vParams = vec4(aGeom.x, aGeom.z, aGeom.w, angleRad);
  vMeta = uvec3(kind, flags, texLayer);
}
`;

export const DOD_PRIMS_GLSL_FS = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DArray;

uniform sampler2DArray uTexArray;

in vec2 vLocalPx;
in vec2 vSizePx;
in vec2 vUv;
flat in vec4 vFillCol;
flat in vec4 vFill2Col;
flat in vec4 vStrokeCol;
flat in vec4 vParams;
flat in uvec3 vMeta;

out vec4 fragColor;

float sdRoundBox(vec2 p, vec2 b, float r) {
  float rr = min(r, min(b.x, b.y));
  vec2 q = abs(p) - b + vec2(rr);
  return min(max(q.x, q.y), 0.0) + length(max(q, vec2(0.0))) - rr;
}

void main() {
  vec2 halfSz = vSizePx * 0.5;
  float dist = sdRoundBox(vLocalPx, halfSz, vParams.x);
  if (vMeta.x == 2u) {
    float k = length(vLocalPx / max(halfSz, vec2(0.001)));
    dist = (k - 1.0) * min(halfSz.x, halfSz.y);
  }
  float aa = max(fwidth(dist), 0.75);
  float fillAlpha = 1.0 - smoothstep(-aa, aa, dist);
  if (fillAlpha <= 0.001) discard;

  vec4 col = vFillCol;
  if (vMeta.x == 4u) {
    col = texture(uTexArray, vec3(vUv, float(vMeta.z)));
  } else if ((vMeta.y & 1u) != 0u) {
    vec2 dir = vec2(cos(vParams.w), sin(vParams.w));
    float t = clamp(dot(vLocalPx / max(vSizePx, vec2(1.0)), dir) + 0.5, 0.0, 1.0);
    col = mix(vFillCol, vFill2Col, t);
  }

  float strokeW = vParams.y;
  if ((vMeta.y & 2u) != 0u && strokeW > 0.0) {
    float innerAlpha = 1.0 - smoothstep(-aa, aa, dist + strokeW);
    col = mix(col, vStrokeCol, clamp(fillAlpha - innerAlpha, 0.0, 1.0));
  }

  float a = col.a * fillAlpha * vParams.z;
  fragColor = vec4(col.rgb * a, a);
}
`;
