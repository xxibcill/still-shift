import { compositionEffectDefinition } from "@still-shift/scene-contract";
import {
  readRenderImageData,
  releaseRenderPixels,
} from "../../managed-memory-context.ts";
import {
  applyFilmGrain,
  filmGrainPlan,
  type FilmGrainParams,
} from "./film-grain.ts";
import type { CompositionEffectPlugin } from "./effect-plugins.ts";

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
    // Interim until the G3 shader: the same integer kernel on read-back bytes,
    // so WebGL output equals Canvas output byte for byte.
    renderGpu(context, input, params) {
      const grain = plan(params);
      if (!grain.sigma) return input;
      const bytes = context.readBytes(input);
      for (let i = 0; i < bytes.length; i += 4) {
        const alpha = bytes[i + 3]!;
        for (let c = 0; c < 3; c++)
          bytes[i + c] = straight(bytes[i + c]!, alpha);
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
