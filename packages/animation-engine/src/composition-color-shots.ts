/**
 * CGA shot alignment: small luma proxies of every frame and hard-cut
 * detection, so a graded edit's shots can be matched to their raw clips.
 */
import { ffmpegBytes } from "./composition-color-ffmpeg.ts";
import { compositionMediaColorFilter } from "./composition-media-color.ts";
import type { ColorClip } from "./composition-color-frames.ts";

const PROXY_WIDTH = 36;
type ColorShotMode = "look-fit" | "per-shot";

/**
 * Small luma proxies of every frame, converted with the media path's color
 * filter, as zero-mean unit vectors for gain/offset-invariant correlation.
 */
export async function colorLumaProxies(
  clip: ColorClip,
  signal?: AbortSignal,
  mode: ColorShotMode = "look-fit",
): Promise<Float64Array[]> {
  const width = PROXY_WIDTH,
    height = Math.max(
      8,
      Math.round((PROXY_WIDTH * clip.probe.height) / clip.probe.width),
    );
  const bytes = await ffmpegBytes(
    [
      "-v",
      "error",
      "-nostdin",
      "-i",
      clip.path,
      "-map",
      "0:v:0",
      "-vf",
      `${compositionMediaColorFilter(clip.probe.color)},scale=${width}:${height}:flags=area,format=rgb24`,
      ...(mode === "per-shot" ? ["-fps_mode", "passthrough"] : []),
      "-f",
      "rawvideo",
      "pipe:1",
    ],
    width * height * 3 * (clip.probe.frameCount + 8),
    "comp-look-decode: FFmpeg proxy decode failed",
    signal,
  );
  const size = width * height,
    frames: Float64Array[] = [];
  for (let at = 0; at + size * 3 <= bytes.length; at += size * 3) {
    const vector = new Float64Array(size);
    let mean = 0;
    for (let i = 0; i < size; i++) {
      vector[i] =
        0.2126 * bytes[at + i * 3]! +
        0.7152 * bytes[at + i * 3 + 1]! +
        0.0722 * bytes[at + i * 3 + 2]!;
      mean += vector[i]!;
    }
    // Per-shot detection treats a flat image as having no spatial evidence.
    // Look fitting retains the established proxy normalization.
    if (mode === "per-shot" && vector.every((value) => value === vector[0])) {
      frames.push(vector.fill(0));
      continue;
    }
    mean /= size;
    let norm = 0;
    for (let i = 0; i < size; i++) {
      vector[i]! -= mean;
      norm += vector[i]! ** 2;
    }
    norm = Math.sqrt(norm) || 1;
    for (let i = 0; i < size; i++) vector[i]! /= norm;
    frames.push(vector);
  }
  return frames;
}
/** Correlation of two zero-mean unit proxies (1 = same picture up to gain/offset). */
export const colorProxyCorrelation = (a: Float64Array, b: Float64Array) => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!;
  return sum;
};

export type ColorShot = [start: number, endExclusive: number];

/** Hard cuts: consecutive proxy correlation below the threshold. */
export function detectColorShots(
  proxies: readonly Float64Array[],
  threshold?: number,
  minimumLength?: number,
): ColorShot[] {
  return detectShotRanges(proxies, "look-fit", threshold, minimumLength);
}

export function detectAdaptiveColorShots(
  proxies: readonly Float64Array[],
): ColorShot[] {
  return detectShotRanges(proxies, "per-shot");
}

function detectShotRanges(
  proxies: readonly Float64Array[],
  mode: ColorShotMode,
  threshold = 0.9,
  minimumLength = 3,
): ColorShot[] {
  const shots: ColorShot[] = [];
  let start = 0;
  for (let i = 1; i < proxies.length; i++)
    if (
      i - start >= minimumLength &&
      colorProxyCorrelation(proxies[i]!, proxies[i - 1]!) < threshold &&
      !(
        mode === "per-shot" &&
        proxies[i]!.every((v) => v === 0) &&
        proxies[i - 1]!.every((v) => v === 0)
      )
    ) {
      shots.push([start, i]);
      start = i;
    }
  if (proxies.length) shots.push([start, proxies.length]);
  return shots;
}
