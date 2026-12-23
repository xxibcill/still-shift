import { createCanvas2dBackend } from "../../packages/renderer-core/src/composition/render/canvas2d.ts";
import { WebglBounds } from "../../packages/renderer-core/src/composition/render/webgl-bounds.ts";
import { WebglDevice } from "../../packages/renderer-core/src/composition/render/webgl-device.ts";
import { WebglEffects } from "../../packages/renderer-core/src/composition/render/webgl-effects.ts";
import {
  filmGrainPlan,
  type FilmGrainParams,
} from "../../packages/renderer-core/src/composition/render/film-grain.ts";
import {
  filmGrainEffectKernel,
  filmGrainStripHeight,
} from "../../packages/renderer-core/src/composition/render/film-grain-effect.ts";

export type FilmGrainTimingCase = {
  backend: "canvas2d" | "webgl2";
  width: number;
  height: number;
  params: FilmGrainParams;
  runs: number;
};

/** A first run this slow is kept as the only sample: warm-up no longer matters. */
const SLOW_MS = 1500;
const COPY = "void main() { pixel = texture(source, uv); }";

/** An opaque gradient, so every pixel takes the full grain path. */
function gradient(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const fill = ctx.createLinearGradient(0, 0, width, height);
  fill.addColorStop(0, "#101820");
  fill.addColorStop(1, "#f0e8d8");
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, width, height);
  return { canvas, ctx, width, height };
}

/** FNV-1a over the output, so an optimisation must reproduce the same bytes. */
function hash(bytes: Uint8Array | Uint8ClampedArray) {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++)
    h = Math.imul(h ^ bytes[i]!, 0x01000193);
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** Time one grain effect through the real backend, after a warm-up run. */
export function timeFilmGrain(input: FilmGrainTimingCase) {
  const { backend, width, height, params, runs } = input;
  const ms: number[] = [];
  const source = gradient(width, height);
  if (backend === "canvas2d") {
    const kernel = filmGrainEffectKernel("stylize.grain")!;
    const surfaces: HTMLCanvasElement[] = [];
    const context = {
      createSurface: (w: number, h: number) => {
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        surfaces.push(canvas);
        return {
          canvas,
          ctx: canvas.getContext("2d", { willReadFrequently: true })!,
          width: w,
          height: h,
        };
      },
    };
    let output = "";
    for (let run = 0; run <= runs; run++) {
      // The renderer hands every effect its own copy of the layer.
      const input = context.createSurface(width, height);
      input.ctx.drawImage(source.canvas, 0, 0);
      const started = performance.now();
      const result = kernel.renderCanvas!(
        context as never,
        input as never,
        params,
      );
      const elapsed = performance.now() - started,
        slow = !run && elapsed > SLOW_MS;
      if (run || slow) ms.push(elapsed);
      if (run === runs || slow)
        output = hash(result.ctx.getImageData(0, 0, width, height).data);
      for (const canvas of surfaces.splice(0)) canvas.width = canvas.height = 0;
      if (slow) break;
    }
    return { ms, path: "kernel", hash: output };
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const raster = createCanvas2dBackend({
    images: { images: new Map(), sizes: new Map() },
    drawText: () => {},
  });
  const device = new WebglDevice(canvas);
  try {
    const screen = device.surface(width, height, false, true, true);
    const effects = new WebglEffects(device, raster, new WebglBounds(screen));
    const texture = device.surface(width, height);
    device.upload(texture, source.canvas);
    const layer = device.surface(width, height);
    let output = "";
    for (let run = 0; run <= runs; run++) {
      device.pass(COPY, layer, [texture]);
      // Reading a pixel waits for the queued GPU work.
      device.readRegion(layer, 0, 0, 1, 1);
      const started = performance.now();
      effects.apply(layer, [
        { id: "grain", effect: "stylize.grain", enabled: true, params },
      ]);
      device.readRegion(layer, 0, 0, 1, 1);
      const elapsed = performance.now() - started,
        slow = !run && elapsed > SLOW_MS;
      if (run || slow) ms.push(elapsed);
      if (run === runs || slow)
        output = hash(device.readRegion(layer, 0, 0, width, height));
      if (slow) break;
    }
    const strips = Math.ceil(
      height / filmGrainStripHeight(filmGrainPlan(params), width, height),
    );
    return { ms, path: `strips-${strips}`, hash: output };
  } finally {
    device.dispose();
    raster.dispose();
  }
}
