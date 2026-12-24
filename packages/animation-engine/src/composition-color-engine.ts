/**
 * CGA2: the grade engine for automatic color. The adaptive solver's stages
 * keep their tuned logic and emit CGA's 8-bit corrections internally; under
 * the grade engine each one is translated to the float `grade.*` operator
 * that does the same job, so the whole correction is one unclamped run,
 * quantized once on exit:
 *
 * - `color.white-balance` (linear-light channel gains) → `grade.curves`
 *   red/green/blue curves that apply the same gains (within one code value),
 *   because solver 2 must match CGA's renders before changes that move the
 *   look land (owner decision 2, 2026-11-23). Bradford adaptation
 *   (`grade.white-balance`) moves saturated colors and is A4 work.
 * - `color.levels` (input black/white, gamma) → `grade.cdl` (unclamped): the
 *   same curve inside 0–1, without clipping outside it.
 * - `color.curves` (the S-curve) → `grade.curves` master through the same
 *   points plus guard points around each kink (`piecewiseCurve`), so the
 *   monotone spline (PCHIP) keeps CGA's straight segments within one code.
 * - `color.vibrance` → `grade.primary` `colorBoost` (the same low-saturation
 *   weighting) behind a `grade.key` that holds skin hues back. Vibrance's
 *   factor 1 + v·(1 − sat)·(1 − protect·skin) is exactly a mix of the boosted
 *   and the unboosted pixel by 1 − protect·skin, and the key's HSL hue range
 *   (centre 25°, width 0, softness 25°, inverted, gain protect, offset
 *   1 − protect) is that weight: `1 − smoothstep(0, 25, |h − 25|)` equals
 *   `vibranceSkinWeight`. The qualifier reads only the pixel's own value (no
 *   window, matte or finesse), so the key is pointwise. A hue-vs-saturation
 *   curve was the first choice (owner decision 3, 2026-11-23) and was
 *   replaced: one chroma factor per hue also desaturates strong skin-hued
 *   colors that vibrance leaves alone (up to 26 codes on a saturated orange).
 * - `color.matrix` (a look) → `grade.rgb-mixer` (the same parameters and
 *   design formula in float).
 */
import {
  applyMatrix,
  mixKeyed,
  rgbToXyzMatrix,
  temperatureTintForWhite,
  type Rgb,
} from "@still-shift/color-science";
import {
  compositionEffectDefinition,
  GRADE_KEY_MATTE_SLOT,
  isFloatGradeEffect,
  type FloatGradeEffectId,
} from "@still-shift/scene-contract";
import {
  floatGradeOp,
  floatGradeSegments,
  pointwiseOps,
  quantizeGrade,
  type FloatGradeOp,
  type FloatGradeSegment,
} from "../../renderer-core/src/composition/render/float-grade.ts";
import {
  evaluateKey,
  keyLayerSlot,
} from "../../renderer-core/src/composition/render/float-grade-keys.ts";
import { EFFECT_LUTS } from "../../renderer-core/src/composition/render/luts.ts";
import {
  linearToSrgb,
  srgbToLinear,
  whiteBalanceGains,
} from "../../renderer-core/src/composition/render/grade-effects.ts";
import { roundTo } from "./composition-color-round.ts";
import type { ColorCorrectionEffect } from "./composition-color-solve.ts";

export const COLOR_ENGINES = ["grade", "legacy"] as const;
export type ColorEngine = (typeof COLOR_ENGINES)[number];
/** Solver 2 is the default for new automatic grades. */
export const DEFAULT_COLOR_ENGINE: ColorEngine = "grade";
export const WHITE_BALANCE_MODELS = ["gains", "adaptation"] as const;
export type WhiteBalanceModel = (typeof WHITE_BALANCE_MODELS)[number];

const bt709ToXyz = rgbToXyzMatrix("bt709");
export function gradeIlluminant(linearRgb: Rgb) {
  const [x, y, z] = applyMatrix(bt709ToXyz, linearRgb);
  const sum = x + y + z;
  return temperatureTintForWhite([x / sum, y / sum]);
}

/** Fit the illuminant whose neutral the bounded CGA gains would correct. */
export function gradeIlluminantForGains(temperature: number, tint: number) {
  const [r, g, b] = whiteBalanceGains(temperature, tint);
  return gradeIlluminant([1 / r, 1 / g, 1 / b]);
}

const round = (value: number, digits = 6) => roundTo(value, digits);

/**
 * A `grade.curves` channel curve (at most 16 points, y in 0–1) that applies a
 * linear-light gain to encoded sRGB, clipped at 1 as `color.white-balance`'s
 * tables are: 14 points from 0 to the clip knee, spaced more densely toward
 * black (exponent 1.2), a guard point just below the knee so the monotone
 * spline bends only there, and (1, 1). Within one code value of the CGA table
 * for every input (71 of 27,648 values off by one over 36 settings). A gain
 * so close to 1 that its knee rounds to 1 is treated as not clipping, so the
 * knee never repeats the end point (x must increase strictly).
 */
export function gainCurve(gain: number): number[][] {
  const encode = (x: number) =>
    linearToSrgb(Math.min(1, srgbToLinear(x) * gain));
  const clips = gain > 1 && round(linearToSrgb(1 / gain)) < 1;
  const knee = clips ? linearToSrgb(1 / gain) : 1;
  const count = clips ? 14 : 16;
  const xs = Array.from(
    { length: count },
    (_, i) => knee * (i / (count - 1)) ** 1.2,
  );
  if (clips) xs.splice(count - 1, 0, knee - 0.002);
  const points = xs.map((x) => [round(x), round(encode(x))]);
  if (clips) points.push([1, 1]);
  return points;
}

/** Guard-point distance around each kink of a piecewise-linear curve. */
const KINK_GUARD = 0.004;
/**
 * `color.curves` interpolates its points with straight segments; the grade
 * engine's curves are monotone splines (PCHIP), which round every kink. A
 * guard point on each segment, `KINK_GUARD` from each interior point (and
 * from each end), makes the spline's slopes equal the segments' there, so it
 * follows the straight segments except within the guard of a kink. At most
 * 16 points (the curve contract): up to 6 input points.
 */
export function piecewiseCurve(points: readonly (readonly number[])[]) {
  if (points.length > 6)
    throw Error(
      "comp-auto-color: the grade engine maps curves of at most 6 points",
    );
  const out: number[][] = [];
  const at = (a: readonly number[], b: readonly number[], x: number) => [
    round(x),
    round(a[1]! + ((b[1]! - a[1]!) * (x - a[0]!)) / (b[0]! - a[0]!)),
  ];
  points.forEach((point, i) => {
    const next = points[i + 1];
    out.push([point[0]!, point[1]!]);
    if (!next || next[0]! - point[0]! <= 4 * KINK_GUARD) return;
    out.push(at(point, next, point[0]! + KINK_GUARD));
    out.push(at(point, next, next[0]! - KINK_GUARD));
  });
  return out;
}

/** `color.levels` (input black/white, gamma) as an unclamped `grade.cdl`. */
export function gradeLevels(black: number, white: number, gamma: number) {
  const slope = round(1 / (white - black));
  const offset = round(-black / (white - black));
  const power = round(1 / gamma);
  return {
    slopeR: slope,
    slopeG: slope,
    slopeB: slope,
    offsetR: offset,
    offsetG: offset,
    offsetB: offset,
    powerR: power,
    powerG: power,
    powerB: power,
  };
}

/**
 * `grade.key` parameters whose key is 1 − protect·skin(hue), with skin the
 * smoothstep weight of `color.vibrance` (HSV hue 0–50°, 1 at 25°); null when
 * nothing is protected. Effects after it in the run are mixed by that key.
 */
export function skinProtectionKey(protect: number) {
  if (protect <= 0) return null;
  return {
    qualifier: 1,
    hueCenter: 25,
    hueWidth: 0,
    hueSoftness: 25,
    invert: 1,
    gain: round(protect),
    offset: round(1 - protect),
  };
}

export const gradeSkinEffectId = (effectId: string) => `${effectId}-skin`;

/** One CGA correction (or look) as the grade engine's operators. */
export function gradeEngineEffects(
  effect: ColorCorrectionEffect,
): ColorCorrectionEffect[] {
  const p = effect.params as Record<string, number>;
  switch (effect.effect) {
    case "color.white-balance": {
      const gains = whiteBalanceGains(p.temperature ?? 0, p.tint ?? 0);
      return [
        {
          id: effect.id,
          effect: "grade.curves",
          params: {
            red: gainCurve(gains[0]),
            green: gainCurve(gains[1]),
            blue: gainCurve(gains[2]),
          },
        },
      ];
    }
    case "color.levels":
      if ((p.outputBlack ?? 0) !== 0 || (p.outputWhite ?? 1) !== 1)
        throw Error(
          "comp-auto-color: the grade engine maps input levels only (output black/white must be 0/1)",
        );
      return [
        {
          id: effect.id,
          effect: "grade.cdl",
          params: gradeLevels(
            p.inputBlack ?? 0,
            p.inputWhite ?? 1,
            p.gamma ?? 1,
          ),
        },
      ];
    case "color.curves":
      if ((p.amount ?? 1) !== 1)
        throw Error(
          "comp-auto-color: the grade engine maps full-amount curves only",
        );
      return [
        {
          id: effect.id,
          effect: "grade.curves",
          params: {
            master: piecewiseCurve(effect.params.curve as number[][]),
          },
        },
      ];
    case "color.vibrance": {
      if ((p.saturation ?? 0) !== 0)
        throw Error(
          "comp-auto-color: the grade engine maps vibrance without a uniform saturation only",
        );
      const boost = round((p.vibrance ?? 0) / 100, 4);
      const key = boost !== 0 ? skinProtectionKey(p.protectSkin ?? 0.7) : null;
      const skin: ColorCorrectionEffect[] = key
        ? [
            {
              id: gradeSkinEffectId(effect.id),
              effect: "grade.key",
              params: key,
            },
          ]
        : [];
      return [
        ...skin,
        {
          id: effect.id,
          effect: "grade.primary",
          params: { colorBoost: boost },
        },
      ];
    }
    case "color.matrix":
      return [
        {
          id: effect.id,
          effect: "grade.rgb-mixer",
          params: { ...effect.params },
        },
      ];
    default:
      if (isFloatGradeEffect(effect.effect)) return [effect];
      throw Error(
        `comp-auto-color: no grade-engine mapping for ${effect.effect}`,
      );
  }
}

/** Effects for an engine: unchanged for legacy, translated for grade. */
export const engineEffects = (
  engine: ColorEngine,
  effects: readonly ColorCorrectionEffect[],
): ColorCorrectionEffect[] =>
  engine === "grade" ? effects.flatMap(gradeEngineEffects) : [...effects];

/** Parameters with the effect definition's defaults filled in. */
export function paramsWithDefaults(effect: ColorCorrectionEffect) {
  const definition = compositionEffectDefinition(effect.effect);
  if (!definition)
    throw Error(
      `comp-auto-color: no measurement reference for ${effect.effect}`,
    );
  const defaults = Object.fromEntries(
    Object.entries(definition.properties).map(([name, property]) => [
      name,
      property.default,
    ]),
  );
  return { ...defaults, ...effect.params } as Record<string, never>;
}

/** The float ops of a run of `grade.*` operators (neutral ones dropped). */
export function gradeRunOps(
  effects: readonly ColorCorrectionEffect[],
): FloatGradeOp[] {
  return effects.flatMap((effect) => {
    // A look's grade.lut carries its prepared table (EFFECT_LUTS).
    const op = floatGradeOp(
      effect.effect as FloatGradeEffectId,
      paramsWithDefaults(effect),
      effect,
    );
    return op ? [op] : [];
  });
}

/**
 * External mattes for `grade.key` effects, by the key's effect id: one byte
 * per pixel (the matte layer's value as the renderer draws it, read in luma
 * mode), row-major at the frame's size.
 */
export type KeyMattes = ReadonlyMap<string, Uint8Array>;
/** The most matte keys one prediction reads (each adds a byte to the color key). */
const MAX_PREDICTED_MATTES = 3;

/**
 * A run's keyed segments, built by the renderer itself
 * (`floatGradeSegments`). The prediction evaluates keys per color, so every
 * key must be pointwise: a qualifier only, no window, gradient, finesse or
 * view. A key with an external matte is predicted only when `mattes` holds
 * its plane and it reads the matte's luma (CGT T4 skin matching); its key
 * then depends on the pixel's color and matte value.
 *
 * The prediction models a legacy composition (`legacy-srgb`): CGA2 measures
 * and writes compositions without `colorManagement` (`autoColorComposition`).
 * In a color-managed one the renderer grades in the working space and runs a
 * video layer's leading run in the CG7 source stage on 16-bit frames, which
 * 8-bit frames cannot predict, so effects that carry a working space (render
 * effects of such a composition) are refused rather than predicted wrongly.
 */
function gradeRunSegments(
  effects: readonly ColorCorrectionEffect[],
  mattes?: KeyMattes,
): (Omit<FloatGradeSegment, "ops"> & { ops: FloatGradeOp[] })[] {
  for (const effect of effects) {
    const space = (effect as { workingSpace?: string }).workingSpace;
    if (space !== undefined && space !== "legacy-srgb")
      throw Error(
        `comp-auto-color: "${effect.id}" is graded in ${space}; the prediction models legacy-srgb compositions only`,
      );
  }
  const segments = floatGradeSegments(
    effects.map((effect) => {
      // A look's grade.lut carries its prepared table (EFFECT_LUTS).
      const luts = effect[EFFECT_LUTS];
      return {
        effect: effect.effect,
        id: effect.id,
        params: paramsWithDefaults(effect),
        // The key's matte binding: without it the renderer's spec would read
        // the key as unmatted.
        ...(effect.inputs ? { inputs: effect.inputs } : {}),
        ...(luts ? { [EFFECT_LUTS]: luts } : {}),
      };
    }),
  );
  for (const { key } of segments) {
    if (!key) continue;
    if (key.spatial || key.window || key.gradient || key.view)
      throw Error(
        `comp-auto-color: grade.key "${key.id}" is not pointwise; the prediction reads qualifiers and supplied mattes only`,
      );
    if (key.matte && !mattes?.has(key.id))
      throw Error(
        `comp-auto-color: grade.key "${key.id}" reads a matte the prediction was not given`,
      );
    if (key.matte && !key.matteMode)
      throw Error(
        `comp-auto-color: grade.key "${key.id}" reads its matte's alpha; the prediction reads luma mattes only`,
      );
  }
  return segments.map((segment) => ({
    ...segment,
    ops: pointwiseOps(segment.ops),
  }));
}

/**
 * Apply a run of `grade.*` effects to straight opaque RGBA8 in place, exactly
 * as the Canvas backend does: straight bytes / 255, each segment's ops in
 * float64 (a keyed segment mixed with its input by the key, computed from the
 * value entering it), one quantization. Evaluated once per distinct color.
 */
export function applyGradeRun(
  effects: readonly ColorCorrectionEffect[],
  rgba: Uint8Array,
  mattes?: KeyMattes,
) {
  const segments = gradeRunSegments(effects, mattes);
  if (!segments.length) return;
  // Each distinct color (and, for matte keys, matte bytes) is evaluated once.
  const planes = [
    ...new Set(segments.flatMap(({ key }) => (key?.matte ? [key.id] : []))),
  ];
  if (planes.length > MAX_PREDICTED_MATTES)
    throw Error(
      `comp-auto-color: the prediction reads at most ${MAX_PREDICTED_MATTES} matte keys in one run`,
    );
  const bytes = planes.map((id) => {
    const plane = mattes!.get(id)!;
    if (plane.length * 4 !== rgba.length)
      throw Error(
        `comp-auto-color: grade.key "${id}"'s matte does not match the frame size`,
      );
    return plane;
  });
  const keyOf = (pixel: number) => {
    let key =
      (rgba[pixel * 4]! << 16) |
      (rgba[pixel * 4 + 1]! << 8) |
      rgba[pixel * 4 + 2]!;
    for (const plane of bytes) key = key * 256 + plane[pixel]!;
    return key;
  };
  const index = new Map<number, number>();
  const colors: number[] = [];
  const firstPixel: number[] = [];
  const pixels = rgba.length / 4;
  for (let pixel = 0; pixel < pixels; pixel++) {
    const key = keyOf(pixel);
    if (!index.has(key)) {
      index.set(key, colors.length);
      colors.push(key);
      firstPixel.push(pixel);
    }
  }
  const count = colors.length;
  const value = new Float64Array(count * 3);
  firstPixel.forEach((pixel, i) => {
    value[i * 3] = rgba[pixel * 4]! / 255;
    value[i * 3 + 1] = rgba[pixel * 4 + 1]! / 255;
    value[i * 3 + 2] = rgba[pixel * 4 + 2]! / 255;
  });
  const alpha = new Uint8Array(count).fill(255);
  // A matte plane per distinct entry, as the renderer's RGBA8 matte layer:
  // an opaque gray (luma mode reads R, G and B).
  const entryPlanes = new Map(
    planes.map((id, p) => {
      const plane = new Uint8Array(count * 4);
      firstPixel.forEach((pixel, i) => {
        const m = bytes[p]![pixel]!;
        plane.set([m, m, m, 255], i * 4);
      });
      return [keyLayerSlot(id, GRADE_KEY_MATTE_SLOT), plane] as const;
    }),
  );
  for (const segment of segments) {
    const weights = segment.key
      ? evaluateKey(segment.key, count, 1, value, alpha, entryPlanes)
      : null;
    for (let i = 0; i < count; i++) {
      const k = weights ? weights[i]! : 1;
      if (k <= 0) continue;
      const a: Rgb = [value[i * 3]!, value[i * 3 + 1]!, value[i * 3 + 2]!];
      let b = a;
      for (const op of segment.ops) b = op.apply(b);
      value.set(mixKeyed(a, b, k), i * 3);
    }
  }
  const packed = colors.map(
    (_, i) =>
      (quantizeGrade(value[i * 3]!) << 16) |
      (quantizeGrade(value[i * 3 + 1]!) << 8) |
      quantizeGrade(value[i * 3 + 2]!),
  );
  for (let pixel = 0; pixel < pixels; pixel++) {
    const out = packed[index.get(keyOf(pixel))!]!;
    rgba[pixel * 4] = out >>> 16;
    rgba[pixel * 4 + 1] = (out >>> 8) & 255;
    rgba[pixel * 4 + 2] = out & 255;
  }
}
