/**
 * CGT T3: the `grade.chroma` float64 reference against an independent NumPy
 * implementation (benchmarks/fixtures/color/cgt/vectors/grade-chroma.json),
 * and the properties the operator promises.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CHROMA_BOOST_RANGE,
  chromaFactor,
  encodedToOklab,
  evaluateGradeChroma,
  gradeChromaControls,
  linearToOklab,
  NEUTRAL_GRADE_CHROMA,
  OKLAB_LAB_TO_LMS,
  WORKING_SPACES,
  type Rgb,
  type WorkingSpace,
} from "@still-shift/color-science";
import { apply } from "../../packages/color-science/src/matrix.ts";

type Vectors = {
  tolerances: { float64Port: { absolute: number } };
  input: Rgb[];
  cases: {
    id: string;
    space: WorkingSpace;
    params: { gain: number; boost: number };
    output: Rgb[];
    reduced: boolean[];
  }[];
};
const vectors = JSON.parse(
  readFileSync(
    join(
      import.meta.dirname,
      "../../benchmarks/fixtures/color/cgt/vectors/grade-chroma.json",
    ),
    "utf8",
  ),
) as Vectors;

const chroma = (v: Rgb) => {
  const [, a, b] = encodedToOklab(v);
  return Math.hypot(a, b);
};
/** Every encoded sRGB value on a 9-step grid. */
const GRID: Rgb[] = Array.from({ length: 729 }, (_, i) => [
  Math.floor(i / 81) / 8,
  (Math.floor(i / 9) % 9) / 8,
  (i % 9) / 8,
]);

describe("grade.chroma reference vectors", () => {
  it("covers every working space", () => {
    expect(new Set(vectors.cases.map((c) => c.space))).toEqual(
      new Set(WORKING_SPACES),
    );
  });
  it.each(vectors.cases)("$id", ({ space, params, output, reduced }) => {
    const controls = gradeChromaControls(params, space);
    vectors.input.forEach((input, i) => {
      const actual = evaluateGradeChroma(input, controls);
      expect(actual.reduced, `reduced at ${input}`).toBe(reduced[i]);
      actual.value.forEach((value, c) =>
        expect(
          Math.abs(value - output[i]![c]!) / Math.max(1, Math.abs(value)),
          `channel ${c} at ${input}`,
        ).toBeLessThanOrEqual(vectors.tolerances.float64Port.absolute),
      );
    });
  });
});

describe("grade.chroma properties", () => {
  it.each(WORKING_SPACES)(
    "is an exact identity when neutral in %s",
    (space) => {
      const controls = gradeChromaControls(NEUTRAL_GRADE_CHROMA, space);
      for (const v of vectors.input)
        expect(evaluateGradeChroma(v, controls)).toEqual({
          value: v,
          changed: false,
          reduced: false,
        });
    },
  );

  it("leaves greys grey and never counts them as reduced", () => {
    const controls = gradeChromaControls({ gain: 4, boost: 1 });
    for (let code = 0; code <= 255; code++) {
      const g = code / 255;
      const { value, reduced } = evaluateGradeChroma([g, g, g], controls);
      expect(reduced).toBe(false);
      for (const c of value) expect(Math.abs(c - g)).toBeLessThan(1e-5);
    }
  });

  it("keeps in-gamut input in gamut, within a few codes", () => {
    // The margin itself is 6.6 codes in the sRGB toe; the rest is the line
    // steps stopping short of the edge, which only extreme boosts show.
    for (const [settings, codes] of [
      [{ gain: 0.5, boost: 0 }, 6.7],
      [{ gain: 1, boost: -1 }, 6.7],
      [{ gain: 1.3, boost: 0 }, 8],
      [{ gain: 1.6, boost: 0.5 }, 20],
    ] as const) {
      const controls = gradeChromaControls(settings);
      for (const v of GRID)
        for (const c of evaluateGradeChroma(v, controls).value) {
          expect(c * 255).toBeGreaterThan(-codes);
          expect((c - 1) * 255).toBeLessThan(codes);
        }
    }
  });

  it("has no jump where BT.709's edge runs along the hue line near blue", () => {
    // A strict edge moves green from 34 to 0 between two of these inputs.
    const controls = gradeChromaControls({ gain: 1.2, boost: 0 });
    let last: Rgb | undefined;
    for (let green = 30; green <= 55; green += 0.01) {
      const { value } = evaluateGradeChroma(
        [0, green / 255, 191 / 255],
        controls,
      );
      if (last)
        for (const c of [0, 1, 2] as const)
          expect(Math.abs(value[c] - last[c]) * 255).toBeLessThan(1);
      last = value;
    }
  });

  it("never lowers chroma when it is asked to raise it", () => {
    const controls = gradeChromaControls({ gain: 1.5, boost: 0.5 });
    for (const v of GRID)
      expect(
        chroma(evaluateGradeChroma(v, controls).value) - chroma(v),
      ).toBeGreaterThan(-1e-6);
  });

  it("moves a value that arrives outside the gamut no further than the margin, and counts it", () => {
    const outside: Rgb = [1.3, 0.4, 0.3];
    const { value, reduced } = evaluateGradeChroma(
      outside,
      gradeChromaControls({ gain: 2, boost: 0 }),
    );
    expect(reduced).toBe(true);
    // 0.01 of linear light is under 1.1 codes this far up the sRGB curve.
    expect(value[0]).toBeGreaterThan(outside[0]);
    expect((value[0] - outside[0]) * 255).toBeLessThan(1.1);
  });

  it.each(["legacy-srgb", "acescg", "linear-bt709"] as const)(
    "has no jump for input outside the gamut in %s",
    (space) => {
      // Between random colors with channels below 0 (and above 1), narrow in
      // on the steepest place: a jump stays, a slope shrinks to nothing.
      const controls = gradeChromaControls({ gain: 1.3, boost: 0 }, space);
      let seed = 1;
      const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
      const color = (): Rgb => [0, 0, 0].map(() => next() * 2 - 0.1) as never;
      for (let walk = 0; walk < 4000; walk++) {
        const from = color(),
          to = color();
        if (Math.max(...from) <= 0 || Math.max(...to) <= 0) continue;
        const at = (t: number) =>
          evaluateGradeChroma(
            from.map((c, i) => c + (to[i]! - c) * t) as never,
            controls,
          ).value;
        const apart = (s: number, t: number) => {
          const [a, b] = [at(s), at(t)];
          return Math.max(...a.map((c, i) => Math.abs(c - b[i]!)));
        };
        let [low, high] = [0, 1];
        for (let step = 0; step < 30; step++) {
          const middle = (low + high) / 2;
          if (apart(low, middle) > apart(middle, high)) high = middle;
          else low = middle;
        }
        expect(apart(low, high)).toBeLessThan(1e-4);
      }
    },
  );

  it("bounds a scene-referred space below only", () => {
    // Bright and saturated: outside a display, inside ACEScg.
    const bright: Rgb = [6, 3, 2];
    const settings = { gain: 1.2, boost: 0 };
    expect(
      evaluateGradeChroma(bright, gradeChromaControls(settings, "acescg"))
        .reduced,
    ).toBe(false);
  });

  it("nearly keeps the chroma order at the gamut edge", () => {
    // The worst places found over all lightnesses and hues (plan, T3).
    for (const [settings, lightness, hue, bound] of [
      [{ gain: 1.2, boost: 0 }, 0.44, 266, 0.002],
      [{ gain: 1.6, boost: 0.5 }, 0.32, 262, 0.02],
    ] as const) {
      const controls = gradeChromaControls(settings, "linear-bt709");
      const angle = (hue * Math.PI) / 180;
      let most = 0,
        reversal = 0;
      for (let c = 0; c < CHROMA_BOOST_RANGE; c += 0.001) {
        const root = apply(OKLAB_LAB_TO_LMS, [
          lightness,
          c * Math.cos(angle),
          c * Math.sin(angle),
        ]);
        const linear = apply(
          controls.fromLms,
          root.map((x) => x ** 3) as never,
        );
        if (linear.some((x) => x < 0 || x > 1)) continue;
        const [, a, b] = linearToOklab(
          evaluateGradeChroma(linear, controls).value,
        );
        most = Math.max(most, Math.hypot(a, b));
        reversal = Math.max(reversal, most - Math.hypot(a, b));
      }
      expect(reversal).toBeGreaterThan(0);
      expect(reversal).toBeLessThan(bound);
    }
  });

  it("keeps the chroma order at every boost, before the gamut limit", () => {
    for (const boost of [-1, -0.5, 0.5, 1]) {
      let last = -1;
      for (let c = 0; c <= 2 * CHROMA_BOOST_RANGE; c += 0.001) {
        const out = c * chromaFactor(c, { gain: 1, boost });
        expect(out).toBeGreaterThanOrEqual(last);
        last = out;
      }
    }
  });

  it("moves pale colors more than saturated ones with boost", () => {
    const k = { gain: 1, boost: 0.5 };
    expect(chromaFactor(0, k)).toBe(1.5);
    expect(chromaFactor(0.05, k)).toBeGreaterThan(chromaFactor(0.2, k));
    expect(chromaFactor(CHROMA_BOOST_RANGE, k)).toBe(1);
  });
});
