/**
 * CGT T3: the float64 reference of `grade.chroma`, a chroma gain and a
 * low-chroma boost in OKLCh that hold OKLab lightness and hue.
 *
 * Unlike the CG2 operators, which apply their formula to whatever codes the
 * working space holds, this one decodes the working space: lightness and hue
 * are held only when OKLab is computed from the right linear light.
 */
import { limitGrade, smoothstep } from "./grade.ts";
import { LINEAR_TO_OKLAB_LMS, OKLAB_LMS_TO_LAB } from "./keys.ts";
import {
  apply,
  invert,
  multiply,
  perChannel,
  type Mat3,
  type Rgb,
} from "./matrix.ts";
import { transferFunction, type TransferFunction } from "./transfer.ts";
import {
  conversionMatrix,
  spaceEncoding,
  workingEncoding,
  type WorkingSpace,
} from "./working-space.ts";

export type GradeChroma = {
  /** Multiplies OKLCh chroma; 1 is neutral. */
  gain: number;
  /** −1 to 1: extra gain weighted toward low chroma; 0 is neutral. */
  boost: number;
};
export const NEUTRAL_GRADE_CHROMA: Readonly<GradeChroma> = Object.freeze({
  gain: 1,
  boost: 0,
});

/**
 * The OKLCh chroma where `boost` has faded out: about the largest in BT.709
 * (magenta, 0.3225).
 */
export const CHROMA_BOOST_RANGE = 0.32;
/**
 * How far a linear channel may pass the gamut before chroma is held back:
 * `below` zero as a part of the input's brightest channel, `above` the
 * ceiling as it is. The margin is what makes the limit continuous (see
 * `chordShare`); on a display at most 6.6 codes of a dark channel and 1.1
 * codes of a bright one clip for it.
 */
export const CHROMA_GAMUT_MARGIN = { below: 2e-3, above: 1e-2 } as const;
/**
 * Line steps toward the gamut; the GPU kernel takes the same. More steps end
 * nearer the edge but make neighbouring blues differ more (CGT T3 results,
 * `gamutLimit`).
 */
export const CHROMA_LIMIT_STEPS = 2;
/** A scene-referred working space has no upper gamut bound. */
const UNBOUNDED = 1e30;

export const OKLAB_LAB_TO_LMS: Mat3 = invert(OKLAB_LMS_TO_LAB);

export type GradeChromaControls = GradeChroma & {
  /** The working space's curve, or null when it is linear. */
  transfer: TransferFunction | null;
  /** Linear working RGB → OKLab's cone response, and back. */
  toLms: Mat3;
  fromLms: Mat3;
  /** The largest in-gamut linear channel: 1 on a display, else unbounded. */
  ceiling: number;
};

export function gradeChromaControls(
  settings: GradeChroma,
  space: WorkingSpace = "legacy-srgb",
): GradeChromaControls {
  const encoding = workingEncoding(space);
  const { curve } = spaceEncoding(encoding);
  const toLms = multiply(
    LINEAR_TO_OKLAB_LMS,
    conversionMatrix(encoding, "linear-bt709"),
  );
  return {
    ...settings,
    transfer: curve === null ? null : transferFunction(curve),
    toLms,
    fromLms: invert(toLms),
    ceiling: space === "legacy-srgb" ? 1 : UNBOUNDED,
  };
}

/** The factor asked of a pixel's chroma, before the gamut limit. */
export const chromaFactor = (chroma: number, k: GradeChroma) =>
  k.gain * (1 + k.boost * (1 - smoothstep(0, CHROMA_BOOST_RANGE, chroma)));

/**
 * The share of the straight line from `from` to `to` (linear working RGB)
 * that stays inside the gamut and its margin. Where `from` is itself outside,
 * its own value is the bound, so such a channel goes no further out than the
 * margin.
 *
 * Why a line: near blue, the edge of an RGB gamut runs almost along OKLab's
 * lines of constant lightness and hue, leaving and re-entering them. Finding
 * "the" exit on such a line jumps between neighbouring colors. In linear
 * light the gamut is convex, so a straight line has one exit, and a start
 * that is inside by a margin moves that exit continuously. Measuring the
 * margin from an outside start keeps that true there: a fixed bound would
 * switch between no change and all of it as `to` crosses the bound.
 */
function chordShare(from: Rgb, to: Rgb, ceiling: number) {
  const below = CHROMA_GAMUT_MARGIN.below * Math.max(0, ...from);
  const share = perChannel((c) => {
    const low = Math.min(0, from[c]) - below;
    const high = Math.max(ceiling, from[c]) + CHROMA_GAMUT_MARGIN.above;
    const edge = to[c] < low ? low : to[c] > high ? high : null;
    return edge === null ? 1 : (from[c] - edge) / (from[c] - to[c]);
  });
  return Math.min(...share);
}

/**
 * `grade.chroma` on one working value. `changed` is false when the chroma is
 * left alone: `value` is then `v` itself, without a round trip through OKLab.
 * `reduced` is true when the gamut kept the pixel from the chroma it was asked
 * for.
 */
export function evaluateGradeChroma(
  v: Rgb,
  k: GradeChromaControls,
): { value: Rgb; changed: boolean; reduced: boolean } {
  const { transfer } = k;
  const linear = transfer ? perChannel((c) => transfer.decode(v[c])) : v;
  const cone = apply(k.toLms, linear);
  const [lightness, a, b] = apply(
    OKLAB_LMS_TO_LAB,
    perChannel((c) => Math.cbrt(cone[c])),
  );
  /** Linear working RGB with the chroma scaled, lightness and hue held. */
  const scaled = (scale: number): Rgb => {
    const root = apply(OKLAB_LAB_TO_LMS, [lightness, a * scale, b * scale]);
    return apply(
      k.fromLms,
      perChannel((c) => root[c] * root[c] * root[c]),
    );
  };

  let scale = chromaFactor(Math.hypot(a, b), k);
  let out = scaled(scale);
  let reduced = false;
  // Only added chroma is taken back (the scale never drops below 1), so a
  // value that arrives outside the gamut stays there, within the margin, for
  // a later operator to recover. Each step lands nearer the edge: the color curves, the line
  // does not.
  if (scale > 1)
    for (let step = 0; step < CHROMA_LIMIT_STEPS; step++) {
      const share = chordShare(linear, out, k.ceiling);
      if (share === 1) break;
      reduced = true;
      scale = 1 + share * (scale - 1);
      out = scaled(scale);
    }
  if (scale === 1) return { value: v, changed: false, reduced };
  return {
    value: perChannel((c) =>
      limitGrade(transfer ? transfer.encode(out[c]) : out[c]),
    ),
    changed: true,
    reduced,
  };
}
