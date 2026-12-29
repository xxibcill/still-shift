/**
 * CG13a: the float64 reference of `grade.midtone-detail` against independent
 * NumPy vectors, and the bounds stated in the engine plan before measuring.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  applyMidtoneDetail,
  midtoneDetailBase,
  midtoneWeight,
  type MidtoneDetail,
  type Rgb,
} from "@still-shift/color-science";
import { compositionEffectDefinition } from "@still-shift/scene-contract";
import { matteKernel } from "../../packages/renderer-core/src/composition/render/float-grade-keys.ts";

const vectors = JSON.parse(
  readFileSync(
    join(
      import.meta.dirname,
      "../../benchmarks/fixtures/color/cg13/vectors/midtone-detail.json",
    ),
    "utf8",
  ),
) as {
  tolerance: { absolute: number };
  width: number;
  height: number;
  frames: Record<string, { rgb: number[]; alpha: number[] }>;
  cases: { frame: string; params: MidtoneDetail; output: number[] }[];
};
const DEFAULTS = Object.fromEntries(
  Object.entries(
    compositionEffectDefinition("grade.midtone-detail")!.properties,
  ).map(([name, property]) => [name, property.default]),
) as MidtoneDetail;

function run(
  rgb: readonly number[],
  alpha: readonly number[],
  width: number,
  height: number,
  settings: MidtoneDetail,
) {
  const base = midtoneDetailBase(
    rgb,
    alpha,
    width,
    height,
    settings,
    matteKernel(settings.size),
  );
  return alpha.flatMap((a, i) => {
    const v = rgb.slice(i * 3, i * 3 + 3) as unknown as Rgb;
    return a
      ? applyMidtoneDetail(v, base.slope[i]!, base.intercept[i]!, settings)
      : v;
  });
}
const worst = (a: readonly number[], b: readonly number[]) =>
  a.reduce((max, v, i) => Math.max(max, Math.abs(v - b[i]!)), 0);

describe("midtone detail reference", () => {
  const { width, height } = vectors;
  for (const [i, { frame, params, output }] of vectors.cases.entries())
    it(`matches the NumPy vector ${i} (${frame}, amount ${params.amount}, size ${params.size})`, () => {
      const { rgb, alpha } = vectors.frames[frame]!;
      const got = run(rgb, alpha, width, height, params);
      expect(worst(got, output)).toBeLessThanOrEqual(
        vectors.tolerance.absolute,
      );
      expect(worst(got, rgb)).toBeGreaterThan(0.001);
    });

  it("leaves a strong edge without a halo (at most 8 codes, a fifth of a Gaussian's)", () => {
    const n = 200;
    const step = Array.from({ length: n * 3 }, (_, i) =>
      i < (n / 2) * 3 ? 0.25 : 0.75,
    );
    const alpha = new Array<number>(n).fill(255);
    const settings = { ...DEFAULTS, amount: 1 };
    const halo = worst(run(step, alpha, n, 1, settings), step) * 255;
    expect(halo).toBeLessThanOrEqual(8);
    // edge² far above any variance here makes the base a plain blur.
    const base = midtoneDetailBase(
      step,
      alpha,
      n,
      1,
      { edge: 1e6 },
      matteKernel(settings.size),
    );
    const plain = step.flatMap((v, i) =>
      i % 3
        ? []
        : [
            Math.abs(
              applyMidtoneDetail(
                [v, v, v],
                base.slope[i / 3]!,
                base.intercept[i / 3]!,
                settings,
              )[0] - v,
            ) * 255,
          ],
    );
    expect(halo).toBeLessThanOrEqual(Math.max(...plain) / 5);
  });

  it("keeps the halo of any step within 10 codes at amount 1, 5 at 0.5", () => {
    // Largest on medium steps: a strong one is an edge, a faint one is texture.
    const n = 200;
    const alpha = new Array<number>(n).fill(255);
    const halo = (step: number, amount: number, size: number) => {
      const frame = Array.from({ length: n * 3 }, (_, i) =>
        i < (n / 2) * 3 ? 0.5 - step / 2 : 0.5 + step / 2,
      );
      const settings = { ...DEFAULTS, amount, size };
      return worst(run(frame, alpha, n, 1, settings), frame) * 255;
    };
    const steps = Array.from({ length: 35 }, (_, i) => (i + 1) / 50);
    for (const size of [3, DEFAULTS.size, 12]) {
      const halos = steps.map((step) => halo(step, 1, size));
      const largest = Math.max(...halos);
      expect(largest).toBeLessThanOrEqual(10);
      expect(Math.max(...steps.map((s) => halo(s, 0.5, size)))).toBeLessThan(5);
      const at = steps[halos.indexOf(largest)]!;
      expect(at).toBeGreaterThan(0.1);
      expect(at).toBeLessThan(0.25);
    }
  });

  it("raises texture and keeps Cb and Cr", () => {
    const { rgb, alpha } = vectors.frames.texture!;
    const got = run(rgb, alpha, width, height, { ...DEFAULTS, amount: 1 });
    const spread = (values: readonly number[]) => {
      const g = values.filter((_, i) => i % 3 === 1);
      const mean = g.reduce((a, b) => a + b, 0) / g.length;
      return Math.sqrt(g.reduce((a, b) => a + (b - mean) ** 2, 0) / g.length);
    };
    expect(spread(got)).toBeGreaterThan(spread(rgb) * 1.2);
    for (let i = 0; i < got.length; i += 3) {
      expect(got[i]! - got[i + 1]!).toBeCloseTo(rgb[i]! - rgb[i + 1]!, 12);
      expect(got[i + 2]! - got[i + 1]!).toBeCloseTo(
        rgb[i + 2]! - rgb[i + 1]!,
        12,
      );
    }
  });

  it("never reads the color of a transparent pixel", () => {
    const { rgb, alpha } = vectors.frames.transparent!;
    const settings = { ...DEFAULTS, amount: 1, size: 3 };
    const other = rgb.map((v, i) => (alpha[Math.floor(i / 3)] ? v : 0.99));
    const a = run(rgb, alpha, width, height, settings),
      b = run(other, alpha, width, height, settings);
    alpha.forEach((coverage, i) => {
      if (coverage)
        expect(a.slice(i * 3, i * 3 + 3)).toEqual(b.slice(i * 3, i * 3 + 3));
    });
  });

  it("is off at black and white and full in the midtones", () => {
    expect(midtoneWeight(0, DEFAULTS)).toBe(0);
    expect(midtoneWeight(1, DEFAULTS)).toBe(0);
    expect(midtoneWeight(0.5, DEFAULTS)).toBe(1);
    expect(midtoneWeight(0.75, DEFAULTS)).toBe(1);
  });

  it("refuses a frame that does not match its size", () => {
    expect(() =>
      midtoneDetailBase([0, 0, 0], [255], 2, 1, DEFAULTS, matteKernel(1)),
    ).toThrow(/dimensions/);
  });
});
