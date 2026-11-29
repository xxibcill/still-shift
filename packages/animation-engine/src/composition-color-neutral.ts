import {
  ColorScienceError,
  encodedLuma,
  forEachPixel,
  frameRegion,
  SRGB_LINEAR_TABLE,
  type Region,
  type Rgb,
} from "@still-shift/color-science";
import { passageError } from "@still-shift/renderer-core";
import type { ColorFrame } from "./composition-color-frames.ts";
import { CLIPPED_BYTE, CRUSHED_BYTE } from "./composition-color-measure.ts";
import {
  applyColorEffects,
  type ColorCorrectionEffect,
} from "./composition-color-solve.ts";

export type NeutralRegionSample = {
  region: Region;
  pixels: number;
  linearMean: Rgb;
};

/**
 * Refuse a neutral rectangle that is not whole pixels inside a `width`×`height`
 * frame, so a bad region fails from the probe, before any frame is decoded.
 */
export function assertNeutralRegion(
  region: Region,
  width: number,
  height: number,
): void {
  const { x, y, width: w, height: h } = region;
  if (
    ![x, y, w, h].every(Number.isInteger) ||
    w < 1 ||
    h < 1 ||
    x < 0 ||
    y < 0 ||
    x + w > width ||
    y + h > height
  )
    passageError(
      "comp-auto-color-neutral-region",
      `Region ${x},${y},${w},${h} must be whole pixels inside the ${width}x${height} frame`,
      { path: "neutral-region" },
    );
}

/** Sample the selected rectangle before subsampling, in the same grade as the solver input. */
export function sampleNeutralRegion(
  frames: readonly ColorFrame[],
  region: Region,
  prefix: readonly ColorCorrectionEffect[],
): NeutralRegionSample {
  const sums: [number, number, number] = [0, 0, 0];
  let pixels = 0;
  for (const frame of frames) {
    try {
      frameRegion(frame, region);
    } catch (error) {
      if (!(error instanceof ColorScienceError)) throw error;
      passageError("comp-auto-color-neutral-region", error.message, {
        path: "neutral-region",
      });
    }
    let sample = frame;
    let area: Region | undefined = region;
    if (prefix.length) {
      const rowBytes = region.width * 4;
      const cropped = new Uint8Array(rowBytes * region.height);
      for (let y = 0; y < region.height; y++) {
        const start = ((region.y + y) * frame.width + region.x) * 4;
        cropped.set(frame.rgba.subarray(start, start + rowBytes), y * rowBytes);
      }
      sample = {
        ...frame,
        width: region.width,
        height: region.height,
        rgba: applyColorEffects(prefix, cropped),
      };
      area = undefined;
    }
    forEachPixel(
      sample,
      (r, g, b) => {
        if (
          Math.max(r, g, b) >= CLIPPED_BYTE ||
          Math.min(r, g, b) <= CRUSHED_BYTE
        )
          return;
        const luma = encodedLuma(r, g, b);
        if (luma < 0.05 || luma > 0.95) return;
        sums[0] += SRGB_LINEAR_TABLE[r]!;
        sums[1] += SRGB_LINEAR_TABLE[g]!;
        sums[2] += SRGB_LINEAR_TABLE[b]!;
        pixels++;
      },
      area,
    );
  }
  return {
    region,
    pixels,
    linearMean: pixels
      ? [sums[0] / pixels, sums[1] / pixels, sums[2] / pixels]
      : sums,
  };
}
