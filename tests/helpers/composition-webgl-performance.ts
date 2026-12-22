import { createCanvas2dBackend } from "../../packages/renderer-core/src/composition/render/canvas2d.ts";
import { WebglBounds } from "../../packages/renderer-core/src/composition/render/webgl-bounds.ts";
import {
  WebglDevice,
  type WebglSurface,
} from "../../packages/renderer-core/src/composition/render/webgl-device.ts";
import { WebglEffects } from "../../packages/renderer-core/src/composition/render/webgl-effects.ts";
import {
  closeExposureShare,
  openExposureShare,
} from "../../packages/renderer-core/src/composition/render/exposure-share.ts";
import type { Rgba } from "../../packages/renderer-core/src/composition/evaluate/types.ts";
import {
  applyFilmGrain,
  filmGrainPlan,
  type FilmGrainParams,
} from "../../packages/renderer-core/src/composition/render/film-grain.ts";

const COPY = "void main() { pixel = texture(source, uv); }";

function content(width: number, height: number, seed: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  const pixels = ctx.createImageData(width, height);
  let state = seed >>> 0;
  for (let i = 0; i < pixels.data.length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    pixels.data[i] = state >>> 24;
  }
  // Include fully transparent, opaque and edge alpha bytes.
  for (let i = 3; i < pixels.data.length; i += 4 * 7) pixels.data[i] = 0;
  for (let i = 3 + 4 * 3; i < pixels.data.length; i += 4 * 11)
    pixels.data[i] = 255;
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}

/**
 * WebGL `stylize.grain` 2.0.0 must equal the integer reference kernel byte for
 * byte, on layer textures and the canvas, including transparent and edge
 * alpha. Grain coordinates are top-down surface pixels.
 */
export function checkWebglFilmGrain() {
  const results: { id: string; pixels: number }[] = [];
  const raster = createCanvas2dBackend({
    images: { images: new Map(), sizes: new Map() },
    drawText: () => {},
  });
  const reference = (
    stored: Uint8Array,
    width: number,
    height: number,
    params: FilmGrainParams,
  ) => {
    const bytes = stored.slice();
    for (let i = 0; i < bytes.length; i += 4) {
      const alpha = bytes[i + 3]!;
      for (let c = 0; c < 3; c++)
        bytes[i + c] = alpha
          ? Math.floor((bytes[i + c]! * 255) / alpha + 0.5)
          : 0;
    }
    applyFilmGrain(filmGrainPlan(params), bytes, width, height);
    for (let i = 0; i < bytes.length; i += 4)
      for (let c = 0; c < 3; c++)
        bytes[i + c] = Math.round((bytes[i + c]! * bytes[i + 3]!) / 255);
    return bytes;
  };
  for (const [width, height] of [
    [301, 257],
    [128, 128],
    [97, 31],
    // Taller than a row texture allows, so wide kernels need two strips.
    [40, 8192],
  ] as const) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const device = new WebglDevice(canvas);
    const screen = device.surface(width, height, false, true, true);
    const bounds = new WebglBounds(screen);
    const effects = new WebglEffects(device, raster, bounds);
    const read = (surface: WebglSurface) =>
      device.readRegion(surface, 0, 0, width, height);
    try {
      for (const params of [
        {
          amount: 0.045,
          seed: 37,
          evolution: 0,
          size: 1,
          chroma: 0,
          response: 1,
          bandpass: 0,
        },
        {
          amount: 0.5,
          seed: 37,
          evolution: 17.9,
          size: 2.5,
          chroma: 0.6,
          response: 2,
          bandpass: 0.4,
        },
        {
          amount: 1,
          seed: 2147483647,
          evolution: 3,
          size: 0.5,
          chroma: 1,
          response: 0,
          bandpass: 1,
        },
        {
          amount: 0.2,
          seed: 123456789,
          evolution: -65535.25,
          size: 8,
          chroma: 0,
          response: 1,
          bandpass: 0,
        },
        {
          amount: 0.7,
          seed: 5,
          evolution: 8.5,
          size: 8,
          chroma: 0.5,
          response: 1,
          bandpass: 1,
        },
      ] satisfies FilmGrainParams[]) {
        const source = device.surface(width, height);
        device.upload(source, content(width, height, params.seed ^ width));
        for (const target of ["layer", "screen"] as const) {
          const surface =
            target === "screen" ? screen : device.surface(width, height);
          device.pass(COPY, surface, [source]);
          const expected = reference(read(surface), width, height, params);
          effects.apply(surface, [
            { id: "grain", effect: "stylize.grain", enabled: true, params },
          ]);
          const compare = (pass: string) => {
            const actual = read(surface);
            // The opaque canvas keeps alpha at one; compare color there.
            const differing = expected.findIndex(
              (v, i) =>
                v !== actual[i] && !(target === "screen" && i % 4 === 3),
            );
            if (differing >= 0)
              throw new Error(
                `grain ${pass} ${target} ${width}x${height} ${JSON.stringify(params)} differs at byte ${differing}: ${expected[differing]} != ${actual[differing]}`,
              );
          };
          compare("alone");
          // Shutter samples: the first fills the shared fields, the next reuses them.
          openExposureShare(effects, surface, (kept) => device.release(kept));
          try {
            for (const pass of ["first sample", "next sample"]) {
              device.pass(COPY, surface, [source]);
              effects.apply(surface, [
                { id: "grain", effect: "stylize.grain", enabled: true, params },
              ]);
              compare(pass);
            }
          } finally {
            closeExposureShare(effects);
          }
          results.push({
            id: `${target}/${width}x${height}/${JSON.stringify(params)}`,
            pixels: width * height,
          });
          if (surface !== screen) device.release(surface);
        }
        device.release(source);
      }
    } finally {
      device.dispose();
    }
  }
  raster.dispose();
  return results.length;
}

/** Independent separable integer convolution with the raster reciprocal division. */
function referenceBlur(
  source: Uint8Array,
  width: number,
  height: number,
  lengths: number[],
) {
  let weights = [1];
  for (const length of lengths) {
    const next = Array<number>(weights.length + length - 1).fill(0);
    for (let i = 0; i < weights.length; i++)
      for (let j = 0; j < length; j++) next[i + j]! += weights[i]!;
    weights = next;
  }
  const radius = (weights.length - 1) / 2,
    divisor = lengths.reduce((a, b) => a * b, 1);
  const factor = BigInt(Math.round(4294967296 / divisor)),
    half = Math.floor((divisor + 1) / 2);
  let input = source;
  for (const [dx, dy] of [
    [1, 0],
    [0, 1],
  ] as const) {
    const output = new Uint8Array(source.length);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++)
        for (let channel = 0; channel < 4; channel++) {
          let sum = half;
          for (let tap = 0; tap < weights.length; tap++) {
            const sx = x + dx * (tap - radius),
              sy = y + dy * (tap - radius);
            if (sx >= 0 && sx < width && sy >= 0 && sy < height)
              sum += weights[tap]! * input[(sy * width + sx) * 4 + channel]!;
          }
          output[(y * width + x) * 4 + channel] = Number(
            (BigInt(sum) * factor) >> 32n,
          );
        }
    input = output;
  }
  return input;
}

/** Regrouped box sums must equal an independent byte-level convolution. */
export async function checkWebglBoxBlurSteps() {
  const { boxBlur, boxSteps } = await import(
    "../../packages/renderer-core/src/composition/render/webgl-box-blur.ts"
  );
  const { blurKernel } = await import(
    "../../packages/renderer-core/src/composition/render/webgl-blur-kernel.ts"
  );
  for (let length = 2; length <= 600; length++) {
    let count = 1;
    for (const { multiple, extra } of boxSteps(length)) {
      if (multiple < 2 || multiple > 8 || extra < 0 || extra >= multiple)
        throw new Error(`invalid box step for ${length}`);
      count = count * multiple + extra;
    }
    if (count !== length) throw new Error(`box steps miss ${length}`);
  }
  const width = 137,
    height = 109,
    canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const device = new WebglDevice(canvas);
  const results: { sigma: number; bounded: boolean; passes: number }[] = [];
  try {
    for (const sigma of [1, 2.2, 3.2, 4.2, 5, 8, 12, 16, 21.3, 22])
      for (const bounded of [false, true])
        for (const seed of [17, 29]) {
          const kernel = blurKernel(sigma);
          const region = bounded
            ? { left: 31, top: 27, right: 83, bottom: 65 }
            : undefined;
          const bitmap = document.createElement("canvas");
          bitmap.width = width;
          bitmap.height = height;
          const ctx = bitmap.getContext("2d")!,
            image = ctx.createImageData(width, height);
          let random = seed;
          for (let y = 0; y < height; y++)
            for (let x = 0; x < width; x++) {
              if (
                region &&
                (x < region.left ||
                  x >= region.right ||
                  y < region.top ||
                  y >= region.bottom)
              )
                continue;
              for (let channel = 0; channel < 4; channel++) {
                random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
                image.data[(y * width + x) * 4 + channel] = random >>> 24;
              }
            }
          ctx.putImageData(image, 0, 0);
          const surface = device.surface(width, height);
          try {
            device.upload(surface, bitmap);
            const initial = device.read(surface);
            const before = device.passes;
            if (!boxBlur(device, surface, kernel, region)) {
              // Short boxes and sums beyond exact Float32 integers deliberately
              // use the generic weighted kernel.
              if (
                kernel.lengths.some((length) => length < 4) ||
                kernel.divisor * 255 >= 16777216
              )
                continue;
              throw new Error(`box blur declined sigma ${sigma}`);
            }
            const expected = referenceBlur(
                initial,
                width,
                height,
                kernel.lengths,
              ),
              actual = device.read(surface);
            const differing = expected.findIndex((v, i) => v !== actual[i]);
            if (differing >= 0)
              throw new Error(
                `box blur sigma ${sigma} bounded ${bounded} differs at byte ${differing}: ${expected[differing]} != ${actual[differing]}`,
              );
            results.push({ sigma, bounded, passes: device.passes - before });
          } finally {
            device.release(surface);
            bitmap.width = bitmap.height = 0;
          }
        }
  } finally {
    device.dispose();
  }
  return results;
}

/** Bounded particle neighborhoods must equal the full-canvas primitive blend. */
export async function checkWebglBoundedParticles() {
  const { paintRisingParticles } = await import(
    "../../packages/renderer-core/src/pixel-generators.ts"
  );
  const { blendShader } = await import(
    "../../packages/renderer-core/src/composition/render/webgl-blend.ts"
  );
  const { cssColor } = await import(
    "../../packages/renderer-core/src/composition/render/canvas2d.ts"
  );
  const raster = createCanvas2dBackend({
    images: { images: new Map(), sizes: new Map() },
    drawText: () => {},
  });
  let checked = 0;
  for (const [width, height] of [
    [1080, 1350],
    [301, 257],
  ] as const) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const device = new WebglDevice(canvas);
    const screen = device.surface(width, height, false, true, true);
    const effects = new WebglEffects(device, raster, new WebglBounds(screen));
    const backdrop = device.surface(width, height);
    device.upload(backdrop, content(width, height, width ^ height));
    const reset = () =>
      device.pass(
        "void main() { pixel = texelFetch(source, ivec2(gl_FragCoord.xy), 0); }",
        screen,
        [backdrop],
      );
    try {
      for (const params of [
        { progress: 0, count: 48, radius: 3, opacity: 0.24, seed: 37 },
        { progress: 0.37, count: 48, radius: 3, opacity: 0.24, seed: 37 },
        { progress: 0.999, count: 400, radius: 9, opacity: 0.8, seed: 5 },
        { progress: 0.5, count: 64, radius: 40, opacity: 1, seed: 11 },
        { progress: 0.25, count: 0, radius: 3, opacity: 1, seed: 1 },
      ]) {
        const color: [number, number, number, number] = [0.55, 0.47, 0.36, 1];
        reset();
        const pixels = raster.createSurface(width, height);
        const source = device.surface(width, height);
        try {
          paintRisingParticles(
            pixels.ctx,
            { ...params, color: cssColor(color) },
            width,
            height,
          );
          device.upload(source, pixels.canvas);
          device.pass(blendShader("normal", true), screen, [source, screen], {
            opacity: 1,
          });
        } finally {
          raster.releaseSurface(pixels);
          device.release(source);
        }
        const expected = device.read(screen);
        reset();
        effects.apply(screen, [
          {
            id: "particles",
            effect: "particles.rise",
            enabled: true,
            params: { ...params, color },
          },
        ]);
        const actual = device.read(screen);
        const differing = expected.findIndex((v, i) => v !== actual[i]);
        if (differing >= 0)
          throw new Error(
            `particles ${width}x${height} ${JSON.stringify(params)} differ at byte ${differing}: ${expected[differing]} != ${actual[differing]}`,
          );
        checked++;
      }
    } finally {
      device.dispose();
    }
  }
  raster.dispose();
  return checked;
}

/** Uploading only the placed sweep bounds must equal a full-canvas upload. */
export function checkWebglBoundedLightSweep() {
  const raster = createCanvas2dBackend({
    images: { images: new Map(), sizes: new Map() },
    drawText: () => {},
  });
  const width = 640,
    height = 480;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const device = new WebglDevice(canvas);
  const screen = device.surface(width, height, false, true, true);
  const bounds = new WebglBounds(screen);
  const effects = new WebglEffects(device, raster, bounds);
  const original = WebglDevice.prototype.uploadArea;
  const layer = device.surface(width, height);
  const input = content(width, height, 91);
  let checked = 0;
  try {
    for (const placement of [
      { matrix: [1, 0, 0, 1, 40, 30] },
      { matrix: [0.8, 0.3, -0.25, 0.9, 120.4, 17.6] },
      {
        matrix: [1, 0, 0, 1, 0, 0],
        transforms: [
          [1, 0, 0, 1, 300.5, 200.25],
          [0.7071, 0.7071, -0.7071, 0.7071, 0, 0],
          [1, 0, 0.4, 1, -150, -90],
        ],
      },
      { matrix: [-1.3, 0, 0, 1.2, 600, 10] },
    ])
      for (const progress of [0, 0.31, 0.77, 1]) {
        const effect = {
          id: "sweep",
          effect: "light.sweep",
          enabled: true,
          placement,
          params: {
            width: 420,
            height: 360,
            left: 0.34,
            top: 0.06,
            regionWidth: 0.32,
            regionHeight: 0.24,
            band: 0.13,
            progress,
            strength: 0.3,
          },
        } as unknown as Parameters<WebglEffects["apply"]>[1][number];
        const run = () => {
          device.upload(layer, input);
          bounds.full(layer);
          effects.apply(layer, [effect]);
          return device.read(layer);
        };
        WebglDevice.prototype.uploadArea = function (surface, source) {
          this.upload(surface, source);
        };
        const expected = run();
        WebglDevice.prototype.uploadArea = original;
        const actual = run();
        const differing = expected.findIndex((v, i) => v !== actual[i]);
        if (differing >= 0)
          throw new Error(
            `light sweep ${JSON.stringify(placement)} ${progress} differs at byte ${differing}: ${expected[differing]} != ${actual[differing]}`,
          );
        checked++;
      }
  } finally {
    WebglDevice.prototype.uploadArea = original;
    device.dispose();
    raster.dispose();
  }
  return checked;
}

const RADIAL = `uniform vec2 center; uniform float radius; uniform float strength; uniform vec4 color;
vec4 radial() {
  float a=clamp(1.0-distance(gl_FragCoord.xy,center)/radius,0.0,1.0)*color.a*strength;
  vec4 result=vec4(color.rgb*a,a);
  uint x=uint(gl_FragCoord.x), y=uint(gl_FragCoord.y)^x;
  uint matrix=((y&1u)<<5)|((x&1u)<<4)|((y&2u)<<2)|((x&2u)<<1)|((y&4u)>>1)|((x&4u)>>2);
  float dither=(float(matrix)/64.0-63.0/128.0)/255.0;
  result.rgb=clamp(result.rgb+dither,vec3(0.0),vec3(result.a));
  return result;
}`;
/** The 0.35 full-frame light with linear backdrop sampling. */
const RADIAL_SAMPLED = `${RADIAL} void main() {
  vec4 result=radial();
  pixel=bytes(result+texture(source,uv)*(1.0-result.a));
}`;
/** The same formula with the stored backdrop bytes. */
const RADIAL_EXACT = `${RADIAL} void main() {
  vec4 result=radial();
  pixel=bytes(result+texelFetch(source,ivec2(gl_FragCoord.xy),0)*(1.0-result.a));
}`;

/**
 * Radial light bounded to its radius must leave every other pixel unchanged,
 * and on a freshly cleared screen must equal the formula with exact backdrop
 * bytes, without snapshotting the screen.
 */
export function checkWebglBoundedRadialLight() {
  const results: string[] = [];
  const raster = createCanvas2dBackend({
    images: { images: new Map(), sizes: new Map() },
    drawText: () => {},
  });
  for (const [width, height] of [
    [1080, 1350],
    [333, 211],
  ] as const) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const device = new WebglDevice(canvas);
    const screen = device.surface(width, height, false, true, true);
    const effects = new WebglEffects(device, raster, new WebglBounds(screen));
    const read = (surface: WebglSurface) =>
      device.readRegion(surface, 0, 0, width, height);
    const source = device.surface(width, height);
    device.upload(source, content(width, height, width ^ height));
    try {
      for (const [x, y, radius, strength, color] of [
        [440, 420, 700, 0.3, [1, 249 / 255, 232 / 255, 1]],
        [280.003, 420, 700, 0.3, [1, 249 / 255, 232 / 255, 1]],
        [width / 2 + 0.37, height / 3, 90.5, 1, [0.2, 0.9, 0.5, 0.8]],
        [-40, height + 25, 120, 0.7, [1, 1, 1, 1]],
        [width * 3, height * 3, 50, 1, [1, 0, 0, 1]],
      ] as const) {
        const params = {
          x,
          y,
          radius,
          strength,
          color: [...color] as Rgba,
        };
        const uniforms = {
          center: [x, y],
          radius,
          strength,
          color: color.map((v) => Math.round(v * 255) / 255),
        };
        const light = [
          { id: "light", effect: "light.radial", enabled: true, params },
        ];
        for (const clip of [
          undefined,
          { left: 17, top: 9, right: width - 31, bottom: height - 5 },
        ]) {
          // Exact byte clear colors use the solid path; others snapshot.
          for (const clear of [
            [242 / 255, 237 / 255, 227 / 255, 1],
            [0, 0, 0, 1],
            [1, 1, 1, 1],
            [0.5, 0.25, 0.123, 1],
          ]) {
            device.setFrameClip();
            device.pass(COPY, screen, [source]);
            device.setFrameClip(clip);
            device.clear(screen, clear);
            device.pass(RADIAL_EXACT, screen, [screen], uniforms);
            const expected = read(screen);
            device.setFrameClip();
            device.pass(COPY, screen, [source]);
            device.setFrameClip(clip);
            device.clear(screen, clear);
            effects.apply(screen, light);
            const actual = read(screen);
            const differing = expected.findIndex((v, i) => v !== actual[i]);
            // Inexact clears keep the sampled snapshot path; compare its formula.
            const exactClear = clear.every(
              (v) => Math.abs(v * 255 - Math.round(v * 255)) < 1e-6,
            );
            if (exactClear && differing >= 0)
              throw new Error(
                `radial light on cleared screen ${width}x${height} ${JSON.stringify(params)} differs at byte ${differing}: ${expected[differing]} != ${actual[differing]}`,
              );
            if (!exactClear) {
              device.setFrameClip();
              device.pass(COPY, screen, [source]);
              device.setFrameClip(clip);
              device.clear(screen, clear);
              device.pass(RADIAL_SAMPLED, screen, [screen], uniforms);
              const sampled = read(screen);
              const index = sampled.findIndex((v, i) => v !== actual[i]);
              if (index >= 0)
                throw new Error(
                  `radial light snapshot ${width}x${height} ${JSON.stringify(params)} differs at byte ${index}: ${sampled[index]} != ${actual[index]}`,
                );
            }
            results.push(`${width}x${height}/${x}/${!!clip}/${clear}`);
          }
          // Drawn backdrops keep the 0.35 sampled shader within the radius.
          for (const target of ["screen", "layer"] as const) {
            const surface =
              target === "screen" ? screen : device.surface(width, height);
            device.setFrameClip(target === "screen" ? clip : undefined);
            device.pass(COPY, surface, [source]);
            if (target === "screen")
              device.pass(RADIAL_SAMPLED, screen, [screen], uniforms);
            else {
              const output = device.surface(width, height);
              device.pass(RADIAL_SAMPLED, output, [surface], uniforms);
              device.swap(surface, output);
              device.release(output);
            }
            const expected = read(surface);
            device.pass(COPY, surface, [source]);
            effects.apply(surface, light);
            const actual = read(surface);
            const differing = expected.findIndex((v, i) => v !== actual[i]);
            if (differing >= 0)
              throw new Error(
                `bounded radial light ${target} ${width}x${height} ${JSON.stringify(params)} differs at byte ${differing}: ${expected[differing]} != ${actual[differing]}`,
              );
            if (surface !== screen) device.release(surface);
            results.push(`${target}/${width}x${height}/${x}/${!!clip}`);
          }
        }
      }
    } finally {
      device.setFrameClip();
      device.release(source);
      device.dispose();
    }
  }
  raster.dispose();
  return results.length;
}

/**
 * Identity composites draw only inside the source's conservative painted
 * bounds. Render each fixture again with full-target composites and require
 * identical bytes, including reverse seeks.
 */
export async function checkWebglBoundedComposites(paths: string[]) {
  const { createCompositionPreview, loadCompositionResources } = await import(
    "../../packages/renderer-core/src/composition/render/renderer.ts"
  );
  const composite = (body: string, blended: boolean) =>
    blended &&
    body.startsWith(
      "uniform float opacity; void main() { pixel = floor(floor(texture(source, uv)",
    );
  const original = WebglDevice.prototype.pass;
  const results: { id: string; frames: number; clipped: number }[] = [];
  for (const path of paths) {
    const composition = await (await fetch(path)).json();
    const resources = await loadCompositionResources(composition, (id) => {
      const asset = composition.assets.find((a: { id: string }) => a.id === id);
      return new URL(asset.path, new URL(path, location.href)).href;
    });
    const bounded = createCompositionPreview(
        document.createElement("canvas"),
        composition,
        resources,
        { backend: "webgl2" },
      ),
      full = createCompositionPreview(
        document.createElement("canvas"),
        composition,
        resources,
        { backend: "webgl2" },
      );
    let clipped = 0,
      unclip = false;
    WebglDevice.prototype.pass = function (body, target, inputs, ...rest) {
      if (composite(body, rest[1] ?? false)) {
        if (unclip) rest[2] = undefined;
        else if (rest[2]) clipped++;
      }
      return original.call(this, body, target, inputs, ...rest);
    };
    try {
      const frames = [...Array(composition.frameCount).keys()];
      for (const frame of [...frames, ...frames.reverse()]) {
        unclip = false;
        bounded.renderFrame(frame);
        const expected = bounded.readPixels();
        unclip = true;
        full.renderFrame(frame);
        const actual = full.readPixels();
        const differing = expected.findIndex((v, i) => v !== actual[i]);
        if (differing >= 0)
          throw new Error(
            `bounded composite ${path} frame ${frame} differs at byte ${differing}: ${expected[differing]} != ${actual[differing]}`,
          );
      }
    } finally {
      WebglDevice.prototype.pass = original;
      bounded.dispose();
      full.dispose();
    }
    results.push({ id: path, frames: composition.frameCount * 2, clipped });
  }
  return results;
}
