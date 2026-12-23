import type { RenderEffect } from "./graph.ts";

/** Passes the source texel through unchanged. */
export const COPY_SHADER =
  "void main() {pixel=texelFetch(source,ivec2(gl_FragCoord.xy),0);}";

/** A sampled effect must render with the definition version it was sampled at. */
export function assertEffectVersion(effect: RenderEffect, version: string) {
  if (effect.version !== undefined && effect.version !== version)
    throw Error(
      `comp-effect-version: ${effect.effect} differs from its sampled definition`,
    );
}

/** Scratch pixels one effect callback may own, including its input copy. */
export const effectScratchPixels = (input: { width: number; height: number }) =>
  Math.max(32 * 1024 * 1024, input.width * input.height * 4);
/** Most surfaces, and the largest side, one effect callback may own. */
export const EFFECT_SCRATCH_SURFACES = 32;
export const EFFECT_SCRATCH_SIDE = 8192;

/** Stored premultiplied byte to straight byte, half-up, as the color shaders round. */
export const straightByte = (premultiplied: number, alpha: number) =>
  Math.floor((2 * premultiplied * 255 + alpha) / (2 * alpha));
