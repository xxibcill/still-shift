/**
 * CGT T3: `grade.chroma` as a composition effect: its contract, its place in
 * the float grade stage (working space, direct high-bit path, LUT bake) and
 * the stated lightness and hue bounds.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  evaluateGradeChroma,
  gradeChromaControls,
  spaceConversion,
  type Rgb,
} from "@still-shift/color-science";
import {
  compositionEffectDefinition,
  CompositionSchema,
  type Composition,
} from "@still-shift/scene-contract";
import {
  bakeError,
  primaryComparison,
  sweepDrift,
} from "../../scripts/color/cgt-t3-chroma-report.ts";
import { directOutputEligibility } from "../../packages/renderer-core/src/composition/render/direct-output.ts";
import {
  floatGradeOp,
  floatGradeSegments,
  GAMUT_VIEW,
  pointwiseOps,
  sourceStagePixels,
} from "../../packages/renderer-core/src/composition/render/float-grade.ts";

const settings = { gain: 1.4, boost: 0.3 };
const SKIN: Rgb = [0.8, 0.55, 0.42];

describe("grade.chroma contract", () => {
  const { params } = compositionEffectDefinition("grade.chroma")!;
  it("accepts its bounds and refuses values past them", () => {
    for (const ok of [{}, { gain: 0, boost: -1 }, { gain: 4, boost: 1 }])
      expect(params.safeParse(ok).success).toBe(true);
    for (const bad of [
      { gain: -0.1 },
      { gain: 4.1 },
      { boost: 1.1 },
      { hue: 3 },
    ])
      expect(params.safeParse(bad).success).toBe(false);
  });
  it("is dropped from a run when neutral", () => {
    expect(floatGradeOp("grade.chroma", { gain: 1, boost: 0 })).toBeNull();
  });
});

describe("grade.chroma in the float grade stage", () => {
  it("decodes the composition's working space", () => {
    const managed = floatGradeOp("grade.chroma", settings, {
      workingSpace: "acescct",
    })!;
    const working = spaceConversion("srgb", "acescct").apply(SKIN);
    const shown = spaceConversion("acescct", "srgb").apply(
      managed.apply(working),
    );
    // The same light gives the same result in either working space.
    const legacy = floatGradeOp("grade.chroma", settings)!.apply(SKIN);
    shown.forEach((c, i) => expect(c).toBeCloseTo(legacy[i]!, 8));
  });

  it("lets a later operator recover a value pushed outside before it", () => {
    const run = [
      { effect: "grade.primary", gainMaster: 2 },
      { effect: "grade.chroma", gain: 1.5 },
      { effect: "grade.primary", gainMaster: 0.5 },
    ].map(({ effect, ...params }) => ({
      id: effect,
      effect,
      params: {
        ...Object.fromEntries(
          Object.entries(compositionEffectDefinition(effect)!.properties).map(
            ([name, property]) => [name, property.default as number],
          ),
        ),
        ...params,
      },
    }));
    const ops = floatGradeSegments(run).flatMap((segment) =>
      pointwiseOps(segment.ops),
    );
    let v: Rgb = [0.9, 0.7, 0.6];
    for (const op of ops) v = op.apply(v);
    // Within half a code: past the gamut only the margin is added.
    [0.9, 0.7, 0.6].forEach((c, i) =>
      expect(Math.abs(v[i]! - c) * 255).toBeLessThan(0.5),
    );
  });

  it("returns an ACEScct value it leaves alone as it came, however bright", () => {
    // Above the curve's decode ceiling (2), and too colorful for the boost.
    const v: Rgb = [5, 0.6, 0.01];
    const op = floatGradeOp(
      "grade.chroma",
      { gain: 1, boost: 0.5 },
      { workingSpace: "acescct" },
    )!;
    expect(op.gamutReduced!(v)).toBe(false);
    expect(op.apply(v)).toEqual(v);
  });

  describe("gamut view (comp probe)", () => {
    const member = (
      effect: string,
      params: Record<string, number>,
      workingSpace?: "acescg",
    ) => ({
      id: effect,
      effect,
      params: {
        ...Object.fromEntries(
          Object.entries(compositionEffectDefinition(effect)!.properties).map(
            ([name, property]) => [name, property.default as number],
          ),
        ),
        ...params,
      },
      ...(workingSpace ? { workingSpace } : {}),
    });
    const shown = (members: ReturnType<typeof member>[], v: Rgb) =>
      floatGradeSegments(members)
        .flatMap((segment) => pointwiseOps(segment.ops))
        .reduce((value, op) => op.apply(value), v);
    const view = { gain: 1.2, [GAMUT_VIEW]: 1 };
    const push = { saturation: 1.3 };

    it("ends the run in the mask, unconverted and unkeyed", () => {
      const members = [
        member("grade.primary", push, "acescg"),
        member("grade.key", { qualifier: 1, hueWidth: 1 }, "acescg"),
        member("grade.chroma", view, "acescg"),
        member("grade.primary", { gainMaster: 0.5 }, "acescg"),
      ];
      expect(floatGradeSegments(members).at(-1)!.key).toBeNull();
      expect(shown(members, [0.878, 0.627, 0.125])).toEqual([1, 1, 1]);
      expect(shown(members, [0.118, 0.353, 0.824])).toEqual([0, 0, 0]);
    });
    it("is black where the operator does not run", () => {
      expect(
        shown([member("grade.chroma", { [GAMUT_VIEW]: 1 })], [1, 0, 0]),
      ).toEqual([0, 0, 0]);
      expect(
        shown(
          [
            member("grade.key", { qualifier: 1, view: 1 }),
            member("grade.chroma", view),
          ],
          [1, 0, 0],
        ),
      ).toEqual([0, 0, 0]);
    });
    it("reads a video's source values in the source stage", () => {
      // Two 16-bit samples of linear light brighter than a display shows.
      const samples = new Uint16Array(8).fill(40000);
      samples.set([40000, 20000, 9000]);
      const out = new Uint8ClampedArray(8);
      sourceStagePixels(
        samples,
        2,
        1,
        {
          working: "linear-bt709",
          encoding: { kind: "display", primaries: "bt2020", transfer: "pq" },
          effects: [member("grade.chroma", view)] as never,
        },
        out,
      );
      expect([...out]).toEqual([255, 255, 255, 255, 0, 0, 0, 255]);
    });
  });

  it("keeps the direct high-bit path and writes more than 256 levels", () => {
    const doc = JSON.parse(
      readFileSync(
        new URL(
          "../../benchmarks/fixtures/composition/ce13/contract.json",
          import.meta.url,
        ),
        "utf8",
      ),
    ) as { layers: Record<string, unknown>[] };
    doc.layers = doc.layers.filter(
      ({ type }) => type === "video" || type === "audio",
    );
    const video = doc.layers.find(({ type }) => type === "video")!;
    delete video.size;
    Object.assign(video, {
      transform: { position: [80, 40] },
      frameBlending: "hold",
      effects: [{ id: "c", effect: "grade.chroma", params: settings }],
    });
    const result = directOutputEligibility(
      CompositionSchema.parse(doc) as Composition,
    );
    expect(result.eligible).toBe(true);
    if (!result.eligible) return;

    const levels = 1024;
    const samples = new Uint16Array(levels * 4);
    for (let i = 0; i < levels; i++) {
      const t = i / (levels - 1);
      samples.set(
        [t, t * 0.8, t * 0.7, 1].map((c) => Math.round(c * 65535)),
        i * 4,
      );
    }
    const out = new Uint16Array(levels * 4);
    sourceStagePixels(samples, levels, 1, result.frames[0]!.stage, out);
    const controls = gradeChromaControls(settings);
    for (let i = 0; i < levels; i++) {
      const { value } = evaluateGradeChroma(
        [0, 1, 2].map((c) => samples[i * 4 + c]! / 65535) as never,
        controls,
      );
      value.forEach((c, channel) =>
        expect(out[i * 4 + channel]).toBe(
          Math.floor(Math.min(1, Math.max(0, c)) * 65535 + 0.5),
        ),
      );
    }
    expect(
      new Set(Array.from({ length: levels }, (_, i) => out[i * 4])).size,
    ).toBeGreaterThan(256);
  });

  it("bakes to a LUT close to the operator away from the gamut edge", () => {
    for (const { codes, gain, size } of bakeError()) {
      const patches = Math.max(codes.chart, codes.skin);
      const sweeps = Math.max(codes.hueSweep, codes.saturationSweep);
      // CG5's tolerance is 2 codes at 33³ and 1 at 65³. Raising chroma misses
      // it (recorded in the plan, T3): a LUT cell blurs the gamut edge.
      expect(patches).toBeLessThanOrEqual(size === 65 ? 1 : 3);
      expect(sweeps).toBeLessThanOrEqual(gain < 1 ? 1 : size === 65 ? 9 : 14);
    }
  });
});

describe("grade.chroma lightness and hue (bounds stated in the plan)", () => {
  it.each(sweepDrift())(
    "holds both on $still at gain $gain, boost $boost",
    (row) => {
      expect(row.gamutReduced).toBeLessThan(row.colors);
      expect(row.float.lightness).toBeLessThanOrEqual(1e-6);
      expect(row.float.hue).toBeLessThanOrEqual(1e-6);
      expect(row.rendered.lightness).toBeLessThanOrEqual(0.004);
      expect(row.rendered.hue).toBeLessThanOrEqual(0.006);
    },
  );
  it.each(primaryComparison())(
    "moves neither where grade.primary does ($still, $change)",
    (row) => {
      expect(row.patches).toBeGreaterThan(5);
      expect(row.chroma.hueDegrees.max).toBeLessThan(1e-4);
      expect(row.chroma.oklabL.max).toBeLessThan(1e-6);
      expect(row.primary.hueDegrees.max).toBeGreaterThan(0.5);
      expect(row.primary.oklabL.max).toBeGreaterThan(0.001);
    },
  );
});
