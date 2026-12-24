/**
 * CG13a midtone detail: luma detail against an edge-aware base, weighted
 * toward midtones. The base is a self-guided filter (K. He, J. Sun, X. Tang,
 * "Guided Image Filtering", IEEE TPAMI 35(6), 2013, equations 5, 6 and 8 with
 * the guide equal to the input), with Gaussian windows instead of boxes:
 *
 *   m = G(Y), s = max(0, G(Y²) − m²), a = s / (s + edge²), b = m·(1 − a)
 *   B = G(a)·Y + G(b)
 *   v' = v + amount · w(B) · (Y − B), the same step on R, G and B
 *
 * Y is BT.709 luma of the working codes, clamped to 0–1. Where the local
 * contrast is far above `edge`, a → 1 and B → Y, so an edge is left alone and
 * gets no halo. This is the authoritative float64 reference; WebGL2 mirrors
 * it in float32.
 */
import { ColorScienceError } from "./errors.ts";
import { BT709_LUMA, limitGrade, smoothstep } from "./grade.ts";
import type { MatteKernel } from "./keys.ts";
import type { Rgb } from "./matrix.ts";

export type MidtoneDetail = {
  /** −1 removes the detail, 0 is neutral, 1 doubles it. */
  amount: number;
  /** Gaussian σ of the neighbourhood, in pixels. */
  size: number;
  /** Local contrast (standard deviation of luma) that counts as an edge. */
  edge: number;
  /** The effect fades in from black to here … */
  shadowEnd: number;
  /** … and out from here to white. */
  highlightStart: number;
};

/** Marks a plane sample with no color (a transparent pixel). */
export const DETAIL_UNCOVERED = 1e30;
const covered = (v: number) => v < DETAIL_UNCOVERED / 2;

/** The luma the detail is measured in. */
export const detailLuma = (v: Rgb) =>
  Math.min(
    1,
    Math.max(
      0,
      BT709_LUMA[0] * v[0] + BT709_LUMA[1] * v[1] + BT709_LUMA[2] * v[2],
    ),
  );

/** How strongly a base luma takes the effect: 0 at black and white. */
export const midtoneWeight = (
  base: number,
  k: Pick<MidtoneDetail, "shadowEnd" | "highlightStart">,
) =>
  smoothstep(0, k.shadowEnd, base) *
  (1 - smoothstep(k.highlightStart, 1, base));

type Size = { readonly width: number; readonly height: number };

/**
 * One axis of the blur of `sample`, averaging covered samples only; a window
 * with none stays uncovered. Frame edges clamp.
 */
function blurAxis(
  sample: (index: number) => number,
  { width, height }: Size,
  { weights }: MatteKernel,
  vertical: boolean,
): Float64Array {
  const radius = (weights.length - 1) / 2;
  const out = new Float64Array(width * height);
  const last = (vertical ? height : width) - 1;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const at = vertical ? y : x;
      let sum = 0,
        total = 0;
      for (let i = 0; i < weights.length; i++) {
        const p = Math.min(last, Math.max(0, at + i - radius));
        const v = sample(vertical ? p * width + x : y * width + p);
        if (!covered(v)) continue;
        sum += weights[i]! * v;
        total += weights[i]!;
      }
      out[y * width + x] = total > 0 ? sum / total : DETAIL_UNCOVERED;
    }
  return out;
}

const blur = (
  sample: (index: number) => number,
  size: Size,
  kernel: MatteKernel,
) => {
  const row = blurAxis(sample, size, kernel, false);
  return blurAxis((i) => row[i]!, size, kernel, true);
};

/** The base's linear model per pixel: B = slope · Y + intercept. */
export type DetailBase = {
  readonly slope: Float64Array;
  readonly intercept: Float64Array;
};

/**
 * The base of a frame: `value` holds straight RGB per pixel (3 floats) and
 * `alpha` its coverage (0 is transparent: it contributes nothing).
 */
export function midtoneDetailBase(
  value: ArrayLike<number>,
  alpha: ArrayLike<number>,
  width: number,
  height: number,
  { edge }: Pick<MidtoneDetail, "edge">,
  kernel: MatteKernel,
): DetailBase {
  const count = width * height;
  if (value.length !== count * 3 || alpha.length !== count)
    throw new ColorScienceError("The frame does not match its dimensions");
  const size = { width, height };
  const luma = new Float64Array(count);
  for (let i = 0; i < count; i++)
    luma[i] = alpha[i]
      ? detailLuma([value[i * 3]!, value[i * 3 + 1]!, value[i * 3 + 2]!])
      : DETAIL_UNCOVERED;
  const mean = blur((i) => luma[i]!, size, kernel);
  const square = blur(
    (i) => (covered(luma[i]!) ? luma[i]! * luma[i]! : DETAIL_UNCOVERED),
    size,
    kernel,
  );
  const slope = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    if (!alpha[i]) {
      slope[i] = DETAIL_UNCOVERED;
      continue;
    }
    const variance = Math.max(0, square[i]! - mean[i]! * mean[i]!);
    slope[i] = variance / (variance + edge * edge);
  }
  return {
    slope: blur((i) => slope[i]!, size, kernel),
    intercept: blur(
      (i) =>
        covered(slope[i]!) ? mean[i]! * (1 - slope[i]!) : DETAIL_UNCOVERED,
      size,
      kernel,
    ),
  };
}

/** Midtone detail on one covered pixel, given its base model. */
export function applyMidtoneDetail(
  v: Rgb,
  slope: number,
  intercept: number,
  k: MidtoneDetail,
): Rgb {
  const y = detailLuma(v);
  const base = slope * y + intercept;
  const step = k.amount * midtoneWeight(base, k) * (y - base);
  return [
    limitGrade(v[0] + step),
    limitGrade(v[1] + step),
    limitGrade(v[2] + step),
  ];
}
