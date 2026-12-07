/**
 * CGT T1: product-colour measurement. A product region is measured on the
 * same pixels before and after a grade, in CIELAB (D65, from encoded sRGB /
 * BT.709, as `pixelCoordinates`), and compared with a reference colour.
 *
 * Two questions are kept apart because they have different causes:
 * - source: how far the ungraded product is from the reference (judges the
 *   clip; no grade is blamed for it);
 * - grade: how far the grade moved the product (graded − source, on the
 *   same pixels).
 * Distances are in the a*b* plane (ΔE76 without lightness); lightness is
 * reported apart (ΔL*) and never part of a verdict. By construction the
 * total offset to the reference is the source offset plus the grade shift.
 *
 * Tolerances are inputs: nothing here has a default pass or fail bound.
 */
import { ColorScienceError } from "./errors.ts";
import { SRGB_LINEAR_TABLE, type Region } from "./scopes.ts";

export type Lab = [number, number, number];

const LAB_E = (6 / 29) ** 3;
const labF = (t: number) =>
  t > LAB_E ? Math.cbrt(t) : t / (3 * (6 / 29) ** 2) + 4 / 29;

/** CIELAB (D65) of an encoded sRGB byte triple; equals `pixelCoordinates`. */
export function labOfBytes(r: number, g: number, b: number): Lab {
  const rl = SRGB_LINEAR_TABLE[r]!,
    gl = SRGB_LINEAR_TABLE[g]!,
    bl = SRGB_LINEAR_TABLE[b]!;
  const X = rl * 0.4124564 + gl * 0.3575761 + bl * 0.1804375;
  const Y = rl * 0.2126729 + gl * 0.7151522 + bl * 0.072175;
  const Z = rl * 0.0193339 + gl * 0.119192 + bl * 0.9503041;
  const fx = labF(X / 0.95047),
    fy = labF(Y),
    fz = labF(Z / 1.08883);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export const labChroma = (lab: readonly number[]) =>
  Math.hypot(lab[1]!, lab[2]!);
/** Hue angle in degrees [0, 360), or null below `minChroma` (unstable). */
export function labHue(lab: readonly number[], minChroma: number) {
  if (labChroma(lab) < minChroma) return null;
  const h = (Math.atan2(lab[2]!, lab[1]!) * 180) / Math.PI;
  return (h + 360) % 360;
}

/** Pixels measured: a lightness range and a chroma ceiling, on the source. */
export type ProductGate = {
  lightness?: readonly [number, number] | undefined;
  chromaMax?: number | undefined;
};

export type ProductFrameMeasure = {
  /** Pixels selected (covered in both images and inside the gate). */
  pixels: number;
  /** Per-channel medians of L*, a*, b* over the selected pixels. */
  source: Lab;
  graded: Lab;
};

function median(values: Float64Array, count: number) {
  const sorted = values.subarray(0, count).sort();
  const mid = count >> 1;
  return count % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * One frame: the selection is made from the source pixels alone (covered,
 * alpha 255, in both images, and inside the gate), so a grade cannot change
 * which pixels are measured.
 */
export function measureProductFrame(
  source: Uint8Array | Uint8ClampedArray,
  graded: Uint8Array | Uint8ClampedArray,
  gate: ProductGate = {},
): ProductFrameMeasure {
  if (source.length !== graded.length || source.length % 4)
    throw new ColorScienceError(
      "Source and graded regions must be RGBA8 of the same size",
    );
  const n = source.length / 4;
  const channels = Array.from({ length: 6 }, () => new Float64Array(n));
  const [lo, hi] = gate.lightness ?? [-Infinity, Infinity];
  const chromaMax = gate.chromaMax ?? Infinity;
  let count = 0;
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    if (source[i + 3] !== 255 || graded[i + 3] !== 255) continue;
    const s = labOfBytes(source[i]!, source[i + 1]!, source[i + 2]!);
    if (s[0] < lo || s[0] > hi || labChroma(s) > chromaMax) continue;
    const g = labOfBytes(graded[i]!, graded[i + 1]!, graded[i + 2]!);
    for (let c = 0; c < 3; c++) {
      channels[c]![count] = s[c]!;
      channels[c + 3]![count] = g[c]!;
    }
    count++;
  }
  if (!count) return { pixels: 0, source: [0, 0, 0], graded: [0, 0, 0] };
  const m = channels.map((values) => median(values, count));
  return {
    pixels: count,
    source: [m[0]!, m[1]!, m[2]!],
    graded: [m[3]!, m[4]!, m[5]!],
  };
}

/** Median Lab of a region of a reference image (no gate). */
export function referenceLab(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  region: Region,
): { lab: Lab; pixels: number } {
  const bytes = new Uint8Array(region.width * region.height * 4);
  for (let y = 0; y < region.height; y++) {
    const from = ((region.y + y) * width + region.x) * 4;
    bytes.set(
      rgba.subarray(from, from + region.width * 4),
      y * region.width * 4,
    );
  }
  for (let i = 3; i < bytes.length; i += 4) bytes[i] = 255;
  const measured = measureProductFrame(bytes, bytes);
  return { lab: measured.source, pixels: measured.pixels };
}

export type ProductBound = { pass: number; fail: number };
export type ProductTolerance = {
  /** a*b* distance of the ungraded product to the reference. */
  sourceDistance?: ProductBound | undefined;
  /** a*b* distance the grade moved the product. */
  gradeShift?: ProductBound | undefined;
  /** a*b* distance of the graded product to the reference. */
  totalDistance?: ProductBound | undefined;
  /** Allowed graded a* (towards red / peach above). */
  gradedA?: { min: number; max: number } | undefined;
};
export type ProductVerdict = "pass" | "review" | "fail";

/** ≤ pass: pass; > fail: fail; otherwise review. */
export function productVerdict(
  value: number,
  bound: ProductBound | undefined,
): ProductVerdict | null {
  if (!bound) return null;
  if (value <= bound.pass) return "pass";
  return value > bound.fail ? "fail" : "review";
}

const abDistance = (a: readonly number[], b: readonly number[]) =>
  Math.hypot(a[1]! - b[1]!, a[2]! - b[2]!);
const mean = (values: number[]) =>
  values.reduce((sum, v) => sum + v, 0) / values.length;
const range = (values: number[]) => Math.max(...values) - Math.min(...values);

/**
 * A shot from its sampled frames: Lab values are means of the frames'
 * medians; `spread` is the largest minus the smallest per-frame value, so a
 * tolerance can be set above the measurement noise.
 */
export function summarizeProductShot(
  frames: readonly ProductFrameMeasure[],
  reference: readonly number[],
  options: { hueMinChroma: number; tolerance?: ProductTolerance | undefined },
) {
  if (!frames.length || frames.some((f) => f.pixels === 0))
    throw new ColorScienceError(
      "Every sampled frame must select at least one pixel",
    );
  const at = (side: "source" | "graded", c: number) =>
    frames.map((f) => f[side][c]!);
  const source = [0, 1, 2].map((c) => mean(at("source", c))) as Lab;
  const graded = [0, 1, 2].map((c) => mean(at("graded", c))) as Lab;
  const describe = (lab: Lab) => ({
    lab,
    chroma: labChroma(lab),
    hue: labHue(lab, options.hueMinChroma),
    offset: [lab[1] - reference[1]!, lab[2] - reference[2]!] as [
      number,
      number,
    ],
    distance: abDistance(lab, reference),
    deltaL: lab[0] - reference[0]!,
  });
  const shift: [number, number] = [
    graded[1] - source[1],
    graded[2] - source[2],
  ];
  const grade = {
    shift,
    distance: Math.hypot(shift[0], shift[1]),
    deltaL: graded[0] - source[0],
  };
  const tolerance = options.tolerance ?? {};
  const totalDistance = abDistance(graded, reference);
  return {
    pixels: Math.min(...frames.map((f) => f.pixels)),
    source: describe(source),
    graded: describe(graded),
    grade,
    spread: {
      sourceA: range(at("source", 1)),
      sourceB: range(at("source", 2)),
      gradedA: range(at("graded", 1)),
      gradedB: range(at("graded", 2)),
      gradeShift: range(frames.map((f) => abDistance(f.graded, f.source))),
    },
    verdicts: {
      sourceDistance: productVerdict(
        abDistance(source, reference),
        tolerance.sourceDistance,
      ),
      gradeShift: productVerdict(grade.distance, tolerance.gradeShift),
      totalDistance: productVerdict(totalDistance, tolerance.totalDistance),
      gradedA: tolerance.gradedA
        ? graded[1] >= tolerance.gradedA.min &&
          graded[1] <= tolerance.gradedA.max
          ? ("pass" as const)
          : ("review" as const)
        : null,
    },
  };
}

/** Frames sampled from [start, end): bin centres, so cuts are avoided. */
export function productSampleFrames(start: number, end: number, n: number) {
  const length = end - start;
  const frames = Array.from(
    { length: Math.min(n, length) },
    (_, i) => start + Math.floor(((i + 0.5) * length) / Math.min(n, length)),
  );
  return [...new Set(frames)];
}
