/**
 * CGT T1: product-colour measurement. A product region is measured on the
 * same pixels before and after a grade, in CIELAB (D65, from encoded sRGB /
 * BT.709, as `pixelCoordinates`), and compared with a reference colour.
 *
 * Lab values are per-channel medians, and the grade's shift is the graded
 * median minus the source median, so the source offset plus the shift is
 * exactly the graded offset. The median of the per-pixel shift is reported
 * beside it (`pixelShift`); the two differ when pixels move unevenly.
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
import {
  frameRegion,
  linearToLab,
  SRGB_LINEAR_TABLE,
  type Region,
  type RgbaFrame,
} from "./scopes.ts";

export type Lab = [number, number, number];

/** CIELAB (D65) of an encoded sRGB byte triple; equals `pixelCoordinates`. */
export const labOfBytes = (r: number, g: number, b: number): Lab =>
  linearToLab([
    SRGB_LINEAR_TABLE[r]!,
    SRGB_LINEAR_TABLE[g]!,
    SRGB_LINEAR_TABLE[b]!,
  ]);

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
  /** Pixels selected: fully covered in the source and inside the gate. */
  pixels: number;
  /**
   * Selected pixels the graded image does not fully cover (alpha < 255).
   * They stay selected; a caller should refuse a measurement with any.
   */
  gradedUncovered: number;
  /** Per-channel medians of L*, a*, b* over the selected pixels. */
  source: Lab;
  graded: Lab;
  /**
   * Median of the per-pixel a*, b* change (graded − source). It differs from
   * `graded − source` (a difference of medians) when pixels move unevenly.
   */
  pixelShift: [number, number];
};

function median(values: Float64Array, count: number) {
  const sorted = values.subarray(0, count).sort();
  const mid = count >> 1;
  return count % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * One frame: the selection is made from the source pixels alone (alpha 255
 * and inside the gate), so a grade cannot change which pixels are measured.
 * Selected pixels the graded image does not fully cover are counted in
 * `gradedUncovered`, not dropped.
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
  // L*, a*, b* of the source, then of the graded image, then Δa*, Δb*.
  const channels = Array.from({ length: 8 }, () => new Float64Array(n));
  const [lo, hi] = gate.lightness ?? [-Infinity, Infinity];
  const chromaMax = gate.chromaMax ?? Infinity;
  let count = 0,
    gradedUncovered = 0;
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    if (source[i + 3] !== 255) continue;
    const s = labOfBytes(source[i]!, source[i + 1]!, source[i + 2]!);
    if (s[0] < lo || s[0] > hi || labChroma(s) > chromaMax) continue;
    if (graded[i + 3] !== 255) gradedUncovered++;
    const g = labOfBytes(graded[i]!, graded[i + 1]!, graded[i + 2]!);
    for (let c = 0; c < 3; c++) {
      channels[c]![count] = s[c]!;
      channels[c + 3]![count] = g[c]!;
    }
    channels[6]![count] = g[1] - s[1];
    channels[7]![count] = g[2] - s[2];
    count++;
  }
  if (!count)
    return {
      pixels: 0,
      gradedUncovered: 0,
      source: [0, 0, 0],
      graded: [0, 0, 0],
      pixelShift: [0, 0],
    };
  const m = channels.map((values) => median(values, count));
  return {
    pixels: count,
    gradedUncovered,
    source: [m[0]!, m[1]!, m[2]!],
    graded: [m[3]!, m[4]!, m[5]!],
    pixelShift: [m[6]!, m[7]!],
  };
}

/**
 * Median Lab of a region of a reference image (no gate), with the region's
 * a* and b* interquartile ranges, so a region that mixes lit and shaded
 * product shows it. Only fully opaque pixels count: a transparent background
 * (often RGB 0, 0, 0) would pull the reference towards black. `pixels` is 0
 * when the region has none.
 */
export function referenceLab(
  frame: RgbaFrame,
  region: Region,
): { lab: Lab; pixels: number; spread: { a: number; b: number } } {
  const area = frameRegion(frame, region);
  const row = area.width * 4;
  const bytes = new Uint8Array(row * area.height);
  for (let y = 0; y < area.height; y++) {
    const from = ((area.y + y) * frame.width + area.x) * 4;
    bytes.set(frame.rgba.subarray(from, from + row), y * row);
  }
  const measured = measureProductFrame(bytes, bytes);
  const a: number[] = [],
    b: number[] = [];
  for (let i = 0; i < bytes.length; i += 4) {
    if (bytes[i + 3] !== 255) continue;
    const lab = labOfBytes(bytes[i]!, bytes[i + 1]!, bytes[i + 2]!);
    a.push(lab[1]);
    b.push(lab[2]);
  }
  return {
    lab: measured.source,
    pixels: measured.pixels,
    spread: { a: interquartile(a), b: interquartile(b) },
  };
}

/** p75 − p25 by nearest rank (0 for no values). */
function interquartile(values: number[]) {
  if (!values.length) return 0;
  const sorted = [...values].sort((x, y) => x - y);
  const rank = (q: number) =>
    sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
  return rank(0.75) - rank(0.25);
}

export type ProductBound = { pass: number; fail: number };
export type ProductTolerance = {
  /** a*b* distance of the ungraded product to the reference. */
  sourceDistance?: ProductBound | undefined;
  /** a*b* distance the grade moved the product. */
  gradeShift?: ProductBound | undefined;
  /** a*b* distance of the graded product to the reference. */
  totalDistance?: ProductBound | undefined;
  /**
   * How much farther from the reference the grade left the product: graded
   * distance minus source distance (negative: the grade moved it closer).
   * Unlike totalDistance it does not charge the scene's light to the grade.
   */
  addedDistance?: ProductBound | undefined;
  /**
   * Allowed graded a* (towards red / peach above). A range has no fail band:
   * inside it is pass, outside it review.
   */
  gradedA?: { min: number; max: number } | undefined;
};
export type ProductVerdict = "pass" | "review" | "fail";

/** A distance bound: ≤ pass: pass; > fail: fail; otherwise review. */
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
  reference: Readonly<Lab>,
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
    pixelShift: [
      mean(frames.map((f) => f.pixelShift[0])),
      mean(frames.map((f) => f.pixelShift[1])),
    ] as [number, number],
    distance: Math.hypot(shift[0], shift[1]),
    deltaL: graded[0] - source[0],
    addedDistance:
      abDistance(graded, reference) - abDistance(source, reference),
  };
  const tolerance = options.tolerance ?? {};
  const totalDistance = abDistance(graded, reference);
  return {
    pixels: Math.min(...frames.map((f) => f.pixels)),
    source: describe(source),
    graded: describe(graded),
    grade,
    // One sampled frame has no spread to report (0 would read as no noise).
    spread:
      frames.length < 2
        ? null
        : {
            sourceA: range(at("source", 1)),
            sourceB: range(at("source", 2)),
            gradedA: range(at("graded", 1)),
            gradedB: range(at("graded", 2)),
            gradeShift: range(
              frames.map((f) => abDistance(f.graded, f.source)),
            ),
            addedDistance: range(
              frames.map(
                (f) =>
                  abDistance(f.graded, reference) -
                  abDistance(f.source, reference),
              ),
            ),
          },
    verdicts: {
      sourceDistance: productVerdict(
        abDistance(source, reference),
        tolerance.sourceDistance,
      ),
      gradeShift: productVerdict(grade.distance, tolerance.gradeShift),
      totalDistance: productVerdict(totalDistance, tolerance.totalDistance),
      addedDistance: productVerdict(
        grade.addedDistance,
        tolerance.addedDistance,
      ),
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
