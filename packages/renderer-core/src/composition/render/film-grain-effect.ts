import { compositionEffectDefinition } from "@still-shift/scene-contract";
import {
  allocateRenderPixels,
  readRenderImageData,
  releaseRenderPixels,
} from "../../managed-memory-context.ts";
import {
  applyFilmGrain,
  applyFilmGrainFields,
  fillFilmGrainFields,
  filmGrainFieldCount,
  filmGrainPlan,
  filmGrainWorkLength,
  type FilmGrainParams,
  type FilmGrainPlan,
} from "./film-grain.ts";
import { EFFECT_SCRATCH_SIDE, effectScratchPixels } from "./effect-shared.ts";
import type {
  CompositionEffectPlugin,
  GpuEffectContext,
} from "./effect-plugins.ts";
import type { WebglSurface } from "./webgl-device.ts";
import type { EffectShare } from "./exposure-share.ts";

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

/** Everything the grain fields depend on; `amount` and `response` apply later. */
const fieldKey = (params: Params, width: number, height: number) =>
  JSON.stringify([
    GRAIN,
    width,
    height,
    params.seed,
    params.evolution,
    params.size,
    params.chroma,
    params.bandpass,
  ]);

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

/** Horizontal pass: hashed noise ⊗ kernel, for rows from screen row `top`. */
const HORIZONTAL_SHADER = `${INTEGER_TEXELS}
uniform float keyLow;
uniform float keyHigh;
uniform float radius;
uniform float top;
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
  uint y = wrap(p.y + int(top));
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
 * coverage = shared field, input3–5 = R, G, B fields when CHROMA. The fields
 * cover one strip of the frame; pixels outside it keep their earlier value.
 */
const finalShader = (chroma: boolean) => `${INTEGER_TEXELS}
uniform float sigma;
uniform float mono;
uniform float channel;
uniform float stripTop;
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
  ivec2 t = p - ivec2(0, int(stripTop));
  if (t.y < 0 || t.y >= textureSize(coverage, 0).y) discard;
  ivec4 stored = ivec4(floor(texelFetch(source, p, 0) * 255.0 + 0.5));
  int a = stored.a;
  if (a == 0) { pixel = vec4(0.0); return; }
  ivec3 s = (stored.rgb * 510 + a) / (2 * a);
  int luma = (54 * s.r + 183 * s.g + 19 * s.b + 128) >> 8;
  int strength = weight(backdrop, luma);
  int shared = decodeInt(coverage, t);
  ivec3 g = ivec3(
    grain(shared, ${chroma ? "decodeInt(input3, t)" : "0"}),
    grain(shared, ${chroma ? "decodeInt(input4, t)" : "0"}),
    grain(shared, ${chroma ? "decodeInt(input5, t)" : "0"}));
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

const kernelRadius = (kernel: Int32Array | undefined) =>
  kernel ? (kernel.length - 1) / 2 : 0;

/**
 * Rows per strip for the shader passes. A strip owns row and field textures;
 * the input, the output and the kernel tables cover the frame. Strips are as
 * tall as the effect's scratch budget and texture side allow, so most frames
 * need one, and every frame the budget admits can use the shaders.
 */
export function filmGrainStripHeight(
  grain: FilmGrainPlan,
  width: number,
  height: number,
): number {
  const narrow = kernelRadius(grain.narrow),
    wide = kernelRadius(grain.wide);
  const tables = grain.narrow.length + (grain.wide?.length ?? 0) + 256;
  const budget =
    effectScratchPixels({ width, height }) - 2 * width * height - tables;
  // Finished planes, the current field and its first epoch, then row textures.
  const layers =
    grain.keys[0]!.length + (grain.fade1 ? 1 : 0) + (grain.wide ? 2 : 1);
  const rows = Math.min(
    height,
    EFFECT_SCRATCH_SIDE - 2 * Math.max(narrow, wide),
    Math.floor((budget / width - 2 * (narrow + wide)) / layers),
  );
  if (rows < 1)
    throw Error("comp-effect-surface: scratch surface budget exceeded");
  return rows;
}

function renderGpuPasses(
  context: GpuEffectContext,
  input: WebglSurface,
  grain: FilmGrainPlan,
  shareKey: string,
): WebglSurface {
  const { width, height } = input,
    planeCount = grain.keys[0]!.length,
    { share } = context;
  // An earlier shutter sample's planes, strip by strip.
  const kept = share?.get(shareKey),
    keep = !kept && share?.open(shareKey, planeCount * width * height * 4);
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
  const narrowRadius = kernelRadius(grain.narrow),
    wideRadius = kernelRadius(grain.wide);
  try {
    const narrow = kept ? undefined : table(grain.narrow),
      wide = !kept && grain.wide ? table(grain.wide) : undefined,
      response = table(grain.response),
      output = create(width, height);
    const rows = (
      key: number,
      weights: WebglSurface,
      radius: number,
      top: number,
      count: number,
    ) => {
      const surface = create(width, count + 2 * radius);
      context.pass(SHADERS.horizontal, surface, [weights], {
        keyLow: key & 65535,
        keyHigh: key >>> 16,
        radius,
        top: top - radius,
      });
      return surface;
    };
    const field = (
      key: number,
      top: number,
      count: number,
      first: WebglSurface | undefined,
    ) => {
      const narrowRows = rows(key, narrow!, narrowRadius, top, count);
      const wideRows = wide
        ? rows(key, wide, wideRadius, top, count)
        : undefined;
      const result = create(width, count);
      const inputs = [narrowRows, narrow!];
      if (wideRows) inputs.push(wideRows, wide!);
      if (first) inputs.push(first);
      context.pass(
        SHADERS.vertical[(wideRows ? 2 : 0) + (first ? 1 : 0)]!,
        result,
        inputs,
        {
          narrowRadius,
          wideRadius,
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
    const strip = filmGrainStripHeight(grain, width, height);
    const strips = Math.ceil(height / strip);
    for (let index = 0; index < strips; index++) {
      const top = index * strip,
        count = Math.min(strip, height - top);
      const planes = grain.keys[0]!.map((_, plane) => {
        if (kept) return kept[index * planeCount + plane]!;
        const first = field(grain.keys[0]![plane]!, top, count, undefined);
        if (!grain.fade1) return first;
        const faded = field(grain.keys[1]![plane]!, top, count, first);
        release(first);
        return faded;
      });
      context.pass(
        SHADERS.final[planes.length > 1 ? 1 : 0]!,
        output,
        [input, response, ...planes],
        {
          sigma: grain.sigma,
          mono: grain.mono,
          channel: grain.channel,
          stripTop: top,
        },
      );
      for (const plane of planes)
        if (keep) {
          share!.add(shareKey, plane);
          owned.delete(plane);
        } else release(plane);
    }
    owned.delete(output);
    return output;
  } finally {
    for (const surface of [...owned]) release(surface);
  }
}

function withWork(
  grain: FilmGrainPlan,
  width: number,
  use: (work: Int32Array) => void,
) {
  const length = filmGrainWorkLength(grain, width);
  const work = allocateRenderPixels(
    length * Int32Array.BYTES_PER_ELEMENT,
    () => new Int32Array(length),
  );
  try {
    use(work);
  } finally {
    releaseRenderPixels(work);
  }
}

/** During motion blur, the frame's grain fields; computed by its first sample. */
function sharedFields(
  share: EffectShare<Int16Array> | undefined,
  { width, height }: { width: number; height: number },
  grain: FilmGrainPlan,
  params: Params,
): readonly Int16Array[] | undefined {
  if (!share) return undefined;
  const key = fieldKey(params, width, height),
    kept = share.get(key);
  if (kept) return kept;
  const count = filmGrainFieldCount(grain),
    bytes = width * height * Int16Array.BYTES_PER_ELEMENT;
  if (!share.open(key, count * bytes)) return undefined;
  for (let i = 0; i < count; i++)
    share.add(
      key,
      allocateRenderPixels(bytes, () => new Int16Array(width * height), true),
    );
  const fields = share.get(key)!;
  withWork(grain, width, (work) =>
    fillFilmGrainFields(grain, fields, width, height, work),
  );
  return fields;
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
      return renderGpuPasses(
        context,
        input,
        grain,
        fieldKey(params, input.width, input.height),
      );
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
          // Opaque bytes are already straight, and clear pixels get no grain.
          if (alpha === 255 || alpha === 0) continue;
          // Recover the stored premultiplied byte, then round as the GPU does.
          for (let c = 0; c < 3; c++)
            data[i + c] = straight(
              Math.round((data[i + c]! * alpha) / 255),
              alpha,
            );
        }
        const fields = sharedFields(context.share, input, grain, params);
        if (fields)
          applyFilmGrainFields(grain, data, input.width, input.height, fields);
        else
          withWork(grain, input.width, (work) =>
            applyFilmGrain(grain, data, input.width, input.height, 0, 0, work),
          );
        // The input is this effect's own copy, so it can carry the result.
        input.ctx.putImageData(image, 0, 0);
        return input;
      } finally {
        releaseRenderPixels(image.data);
      }
    },
  } satisfies CompositionEffectPlugin);
  return kernel;
}
