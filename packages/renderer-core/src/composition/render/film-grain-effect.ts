import { compositionEffectDefinition } from "@still-shift/scene-contract";
import {
  readRenderImageData,
  releaseRenderPixels,
} from "../../managed-memory-context.ts";
import {
  applyFilmGrain,
  filmGrainPlan,
  type FilmGrainParams,
  type FilmGrainPlan,
} from "./film-grain.ts";
import {
  EFFECT_SCRATCH_SIDE,
  EFFECT_SCRATCH_SURFACES,
  effectScratchPixels,
} from "./effect-shared.ts";
import type {
  CompositionEffectPlugin,
  GpuEffectContext,
} from "./effect-plugins.ts";
import type { WebglSurface } from "./webgl-device.ts";

type Params = Parameters<CompositionEffectPlugin["renderGpu"]>[2];

const GRAIN = "stylize.grain";
let kernel: Readonly<CompositionEffectPlugin> | undefined;

function plan(params: Params) {
  return filmGrainPlan({
    amount: params.amount,
    seed: params.seed,
    evolution: params.evolution,
    size: params.size,
    chroma: params.chroma,
    response: params.response,
    bandpass: params.bandpass,
  } as FilmGrainParams);
}

/**
 * Convert a stored premultiplied byte to a straight byte with half-up rounding,
 * the convention the color effects share on both backends
 * (`colorEffectChannel`, and the GPU color shader).
 */
const straight = (stored: number, alpha: number) =>
  alpha ? Math.floor((stored * 255) / alpha + 0.5) : 0;

/*
 * GPU passes. Every value is an integer computed exactly as in film-grain.ts.
 * Signed intermediates travel between passes as 24-bit offset integers in the
 * RGB bytes of RGBA8 textures (byte/255 round-trips exactly). Uniforms are
 * floats, so every integer uniform stays below 2²⁴ and 32-bit hash keys are
 * split into 16-bit halves.
 */
const INTEGER_TEXELS = `
const int OFFSET = 8388608;
vec4 encodeInt(int value) {
  uint u = uint(value + OFFSET);
  return vec4(float(u & 255u), float((u >> 8) & 255u), float(u >> 16), 255.0) / 255.0;
}
int decodeInt(sampler2D values, ivec2 at) {
  uvec4 b = uvec4(floor(texelFetch(values, at, 0) * 255.0 + 0.5));
  return int(b.r | (b.g << 8) | (b.b << 16)) - OFFSET;
}
int weight(sampler2D table, int index) {
  uvec4 b = uvec4(floor(texelFetch(table, ivec2(index, 0), 0) * 255.0 + 0.5));
  return int(b.r | (b.g << 8));
}`;

/** Horizontal pass over rows [−radius, height + radius): hashed noise ⊗ kernel. */
const HORIZONTAL_SHADER = `${INTEGER_TEXELS}
uniform float keyLow;
uniform float keyHigh;
uniform float radius;
uvec3 pcg3d(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
uint wrap(int value) { return value >= 0 ? uint(value) : ~uint(-value - 1); }
uint byteSum(uint w) { return (w & 255u) + ((w >> 8) & 255u) + ((w >> 16) & 255u) + (w >> 24); }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int r = int(radius);
  uint key = uint(keyLow) | (uint(keyHigh) << 16);
  uint y = wrap(p.y - r);
  int sum = 0;
  for (int i = 0; i <= 2 * r; i++) {
    uvec3 h = pcg3d(uvec3(wrap(p.x - r + i), y, key));
    sum += weight(source, i) * (int(byteSum(h.x) + byteSum(h.y)) - 1020);
  }
  pixel = encodeInt((sum + 8) >> 4);
}`;

/**
 * Vertical pass: finishes the narrow (and wide) blur from the horizontal
 * textures, applies band-pass and normalisation, and crossfades with the first
 * epoch's field when FADE is set.
 * Inputs: source = narrow rows, backdrop = narrow kernel, then either
 * coverage = wide rows, input3 = wide kernel, input4 = first epoch, or
 * (without band-pass) coverage = first epoch.
 */
const verticalShader = (wide: boolean, fade: boolean) => `${INTEGER_TEXELS}
uniform float narrowRadius;
uniform float wideRadius;
uniform float band;
uniform float scale;
uniform float shift;
uniform float fade0;
uniform float fade1;
${wide ? "uniform sampler2D input3;" : ""}
${fade && wide ? "uniform sampler2D input4;" : ""}
int vertical(sampler2D rows, sampler2D table, int r, ivec2 p) {
  int sum = 0;
  for (int i = 0; i <= 2 * r; i++) sum += weight(table, i) * decodeInt(rows, ivec2(p.x, p.y + i));
  return (sum + 8192) >> 14;
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int d = vertical(source, backdrop, int(narrowRadius), p);
  ${wide ? "d -= (int(band) * vertical(coverage, input3, int(wideRadius), p) + 128) >> 8;" : ""}
  int s = int(shift);
  int f = clamp((d * int(scale) + (1 << (s - 1))) >> s, -2048, 2048);
  ${
    fade
      ? `int first = decodeInt(${wide ? "input4" : "coverage"}, p);
  f = clamp((int(fade0) * first + int(fade1) * f + 128) >> 8, -2048, 2048);`
      : ""
  }
  pixel = encodeInt(f);
}`;

/**
 * Final pass. Inputs: source = premultiplied input, backdrop = response table,
 * coverage = shared field, input3–5 = R, G, B fields when CHROMA.
 */
const finalShader = (chroma: boolean) => `${INTEGER_TEXELS}
uniform float sigma;
uniform float mono;
uniform float channel;
${chroma ? "uniform sampler2D input3; uniform sampler2D input4; uniform sampler2D input5;" : ""}
int grain(int shared, int own) {
  ${chroma ? "return (int(mono) * shared + int(channel) * own + 128) >> 8;" : "return shared;"}
}
int delta(int g, int strength) {
  int scaled = (g * int(sigma) + 128) >> 8;
  return (((scaled * strength + 128) >> 8) + 128) >> 8;
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec4 stored = ivec4(floor(texelFetch(source, p, 0) * 255.0 + 0.5));
  int a = stored.a;
  if (a == 0) { pixel = vec4(0.0); return; }
  ivec3 s = (stored.rgb * 510 + a) / (2 * a);
  int luma = (54 * s.r + 183 * s.g + 19 * s.b + 128) >> 8;
  int strength = weight(backdrop, luma);
  int shared = decodeInt(coverage, p);
  ivec3 g = ivec3(
    grain(shared, ${chroma ? "decodeInt(input3, p)" : "0"}),
    grain(shared, ${chroma ? "decodeInt(input4, p)" : "0"}),
    grain(shared, ${chroma ? "decodeInt(input5, p)" : "0"}));
  ivec3 o = clamp(s + ivec3(delta(g.r, strength), delta(g.g, strength), delta(g.b, strength)), 0, 255);
  pixel = vec4(vec3((o * 2 * a + 255) / 510), float(a)) / 255.0;
}`;

const SHADERS = {
  horizontal: HORIZONTAL_SHADER,
  vertical: [
    verticalShader(false, false),
    verticalShader(false, true),
    verticalShader(true, false),
    verticalShader(true, true),
  ],
  final: [finalShader(false), finalShader(true)],
};

/** Two-byte little-endian integer table in a `length × 1` texture. */
function tableBytes(values: Int32Array) {
  const bytes = new Uint8Array(values.length * 4);
  for (let i = 0; i < values.length; i++) {
    bytes[i * 4] = values[i]! & 255;
    bytes[i * 4 + 1] = values[i]! >> 8;
    bytes[i * 4 + 3] = 255;
  }
  return bytes;
}

/**
 * Whether the shader passes fit the effect's scratch budget. Peak: the input,
 * previously finished planes, and the current plane's row textures, first
 * epoch and output field; or all planes plus the final output.
 */
export function filmGrainFitsGpu(
  grain: FilmGrainPlan,
  width: number,
  height: number,
): boolean {
  const area = width * height,
    planes = grain.keys[0]!.length,
    fade = grain.fade1 > 0;
  const rows = (k: Int32Array | undefined) =>
    k ? width * (height + k.length - 1) : 0;
  const taps = Math.max(grain.narrow.length, grain.wide?.length ?? 0);
  if (height + taps - 1 > EFFECT_SCRATCH_SIDE || taps > EFFECT_SCRATCH_SIDE)
    return false;
  const tables = grain.narrow.length + (grain.wide?.length ?? 0) + 256;
  const transient =
    rows(grain.narrow) + rows(grain.wide) + (fade ? 2 : 1) * area;
  const peak =
    area +
    tables +
    Math.max((planes - 1) * area + transient, (planes + 1) * area);
  const surfaces = 1 + 3 + (planes - 1) + 4 + 1;
  return (
    peak <= effectScratchPixels({ width, height }) &&
    surfaces <= EFFECT_SCRATCH_SURFACES
  );
}

function renderGpuPasses(
  context: GpuEffectContext,
  input: WebglSurface,
  grain: FilmGrainPlan,
): WebglSurface {
  const { width, height } = input;
  const owned = new Set<WebglSurface>();
  const create = (w: number, h: number) => {
    const surface = context.createSurface(w, h);
    owned.add(surface);
    return surface;
  };
  const release = (surface: WebglSurface | undefined) => {
    if (!surface || !owned.has(surface)) return;
    owned.delete(surface);
    context.releaseSurface(surface);
  };
  const table = (values: Int32Array) => {
    const surface = create(values.length, 1);
    context.uploadBytes(surface, tableBytes(values));
    return surface;
  };
  let output: WebglSurface | undefined;
  try {
    const narrow = table(grain.narrow),
      wide = grain.wide ? table(grain.wide) : undefined,
      response = table(grain.response);
    const radius = (k: Int32Array) => (k.length - 1) / 2;
    const rows = (key: number, k: Int32Array, weights: WebglSurface) => {
      const surface = create(width, height + k.length - 1);
      context.pass(SHADERS.horizontal, surface, [weights], {
        keyLow: key & 65535,
        keyHigh: key >>> 16,
        radius: radius(k),
      });
      return surface;
    };
    const field = (key: number, first: WebglSurface | undefined) => {
      const narrowRows = rows(key, grain.narrow, narrow);
      const wideRows = grain.wide ? rows(key, grain.wide, wide!) : undefined;
      const result = create(width, height);
      const inputs = [narrowRows, narrow];
      if (wideRows) inputs.push(wideRows, wide!);
      if (first) inputs.push(first);
      context.pass(
        SHADERS.vertical[(wideRows ? 2 : 0) + (first ? 1 : 0)]!,
        result,
        inputs,
        {
          narrowRadius: radius(grain.narrow),
          wideRadius: grain.wide ? radius(grain.wide) : 0,
          band: grain.band,
          scale: grain.scale,
          shift: grain.shift,
          fade0: grain.fade0,
          fade1: grain.fade1,
        },
      );
      release(narrowRows);
      release(wideRows);
      return result;
    };
    const planes = grain.keys[0]!.map((_, plane) => {
      const first = field(grain.keys[0]![plane]!, undefined);
      if (!grain.fade1) return first;
      const faded = field(grain.keys[1]![plane]!, first);
      release(first);
      return faded;
    });
    release(narrow);
    release(wide);
    output = create(width, height);
    context.pass(
      SHADERS.final[planes.length > 1 ? 1 : 0]!,
      output,
      [input, response, ...planes],
      { sigma: grain.sigma, mono: grain.mono, channel: grain.channel },
    );
    owned.delete(output);
    return output;
  } finally {
    for (const surface of [...owned]) release(surface);
  }
}

/** The CPU kernel on read-back bytes: used when the passes exceed the budget. */
function renderGpuReadback(
  context: GpuEffectContext,
  input: WebglSurface,
  grain: FilmGrainPlan,
): WebglSurface {
  const bytes = context.readBytes(input);
  for (let i = 0; i < bytes.length; i += 4) {
    const alpha = bytes[i + 3]!;
    for (let c = 0; c < 3; c++) bytes[i + c] = straight(bytes[i + c]!, alpha);
  }
  applyFilmGrain(grain, bytes, input.width, input.height);
  for (let i = 0; i < bytes.length; i += 4) {
    const alpha = bytes[i + 3]!;
    for (let c = 0; c < 3; c++)
      bytes[i + c] = Math.round((bytes[i + c]! * alpha) / 255);
  }
  const output = context.createSurface(input.width, input.height);
  context.uploadBytes(output, bytes);
  return output;
}

/**
 * `stylize.grain` 2.0.0. Grain is screen-space: non-layer-space effects run on
 * a surface aligned with the scope viewport (window effects crop back to it),
 * so surface pixel coordinates are the grain coordinates and the origin is 0.
 */
export function filmGrainEffectKernel(
  id: string,
): Readonly<CompositionEffectPlugin> | undefined {
  if (id !== GRAIN) return undefined;
  if (kernel) return kernel;
  const definition = compositionEffectDefinition(GRAIN);
  if (!definition) return undefined;
  kernel = Object.freeze({
    id: GRAIN,
    definition,
    renderGpu(context, input, params) {
      const grain = plan(params);
      if (!grain.sigma) return input;
      return filmGrainFitsGpu(grain, input.width, input.height)
        ? renderGpuPasses(context, input, grain)
        : renderGpuReadback(context, input, grain);
    },
    renderCanvas(context, input, params) {
      const grain = plan(params);
      if (!grain.sigma) return input;
      const image = readRenderImageData(
        input.ctx,
        0,
        0,
        input.width,
        input.height,
      );
      try {
        const data = image.data;
        for (let i = 0; i < data.length; i += 4) {
          const alpha = data[i + 3]!;
          // Recover the stored premultiplied byte, then round as the GPU does.
          for (let c = 0; c < 3; c++)
            data[i + c] = straight(
              Math.round((data[i + c]! * alpha) / 255),
              alpha,
            );
        }
        applyFilmGrain(grain, data, input.width, input.height);
        const output = context.createSurface(input.width, input.height);
        output.ctx.putImageData(image, 0, 0);
        return output;
      } finally {
        releaseRenderPixels(image.data);
      }
    },
  } satisfies CompositionEffectPlugin);
  return kernel;
}
