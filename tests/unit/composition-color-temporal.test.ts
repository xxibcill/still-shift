import { describe, expect, it } from "vitest";
import { sampleEffects } from "../../packages/renderer-core/src/composition/evaluate/effects.ts";
import {
  detectAdaptiveColorShots,
  detectColorShots,
} from "../../packages/animation-engine/src/composition-color-shots.ts";
import { measureColorFrames } from "../../packages/animation-engine/src/composition-color-measure.ts";
import {
  solveTemporalColor,
  TEMPORAL_COLOR_SAMPLE_CEILING,
  temporalColorTracks,
  temporalSampleOrdinals,
} from "../../packages/animation-engine/src/composition-color-temporal.ts";
import {
  applyColorEffects,
  COLOR_SOLVER_2_VERSION,
  solveColorCorrection,
  type ColorCorrectionEffect,
  type ColorSolution,
} from "../../packages/animation-engine/src/composition-color-solve.ts";

const gray = (ordinal: number, value: number) => ({
  ordinal,
  width: 1,
  height: 1,
  rgba: Uint8Array.of(value, value, value, 255),
});
const solution = (effects: ColorCorrectionEffect[]): ColorSolution => ({
  effects,
  strength: 1,
  version: COLOR_SOLVER_2_VERSION,
  decisions: [],
  predicted: measureColorFrames({ frames: [gray(0, 80)], width: 1 }),
});
const cdl = (params: Record<string, number>): ColorCorrectionEffect => ({
  id: "auto-levels",
  effect: "grade.cdl",
  params,
});

describe("color shot detection", () => {
  it("honors the look-fit detector's custom threshold and minimum length", () => {
    const first = Float64Array.of(1, 0);
    const second = Float64Array.of(0, 1);
    const proxies = [first, first, second];
    expect(detectColorShots(proxies, 0.9, 2)).toEqual([
      [0, 2],
      [2, 3],
    ]);
    expect(detectColorShots(proxies, 0, 2)).toEqual([[0, 3]]);
  });

  it("does not invent hard cuts between identical flat luma proxies", () => {
    expect(
      detectAdaptiveColorShots(
        Array.from({ length: 12 }, () => new Float64Array(8)),
      ),
    ).toEqual([[0, 12]]);
  });
});

describe("per-shot color safeguards", () => {
  it("reduces strength when one correction adds a luma jump at a cut", () => {
    const color = solveTemporalColor(
      [[gray(0, 80), gray(1, 80)], [gray(2, 80)]],
      [],
      {
        solve: (frames, scale) => {
          const offset = 0.04 * scale;
          return solution(
            frames[0]!.ordinal === 0
              ? [cdl({ offsetR: offset, offsetG: offset, offsetB: offset })]
              : [],
          );
        },
      },
    );
    expect(color.strengthScale).toBe(0.5);
    expect(color.rejected).toMatchObject([
      {
        strengthScale: 1,
        issues: [{ kind: "cutLuma", frame: 2, before: 0, limit: 0.03 }],
      },
    ]);
  });

  it("compares cut chroma even if the correction moves the source pixels out of the neutral mask", () => {
    const color = solveTemporalColor([[gray(0, 64)], [gray(1, 64)]], [], {
      solve: (frames, scale) =>
        solution(
          frames[0]!.ordinal === 0 ? [cdl({ offsetR: 0.064 * scale })] : [],
        ),
    });
    expect(color.strengthScale).toBe(0.25);
    expect(
      color.rejected.map(({ issues }) => issues.map(({ kind }) => kind)),
    ).toEqual([["cutNeutral"], ["cutNeutral"]]);
  });

  it("limits within-shot neutral drift for a declared region", () => {
    const color = solveTemporalColor(
      [
        [gray(0, 80), gray(1, 72)],
        [gray(2, 72), gray(3, 72)],
      ],
      [],
      {
        region: { x: 0, y: 0, width: 1, height: 1 },
        solve: (_frames, scale) => solution([cdl({ slopeR: 1 + 0.5 * scale })]),
      },
    );
    expect(color.strengthScale).toBe(0.5);
    expect(color.rejected).toMatchObject([
      { issues: [{ kind: "neutralDrift", frame: 0, before: 0 }] },
    ]);
  });

  it("falls back to the fixed look if no tested adaptive strength fits", () => {
    const color = solveTemporalColor([[gray(0, 80)], [gray(1, 80)]], [], {
      solve: (frames, scale) => {
        if (scale === 0)
          return solveColorCorrection(
            { frames, width: 1 },
            { engine: "grade", strength: 0 },
          );
        const offset = 0.2 * scale;
        return solution(
          frames[0]!.ordinal === 0
            ? [cdl({ offsetR: offset, offsetG: offset, offsetB: offset })]
            : [],
        );
      },
    });
    expect(color.strengthScale).toBe(0);
    expect(color.rejected.map(({ strengthScale }) => strengthScale)).toEqual([
      1, 0.5, 0.25,
    ]);
    expect(color.solutions.every(({ effects }) => !effects.length)).toBe(true);
    for (const { decisions } of color.solutions) {
      expect(decisions).toContainEqual(
        expect.objectContaining({
          correction: "exposure",
          applied: false,
          reason: expect.stringContaining("temporal safeguards"),
        }),
      );
      expect(decisions.every(({ applied }) => !applied)).toBe(true);
    }
  });
});

it("keeps each curve topology exact and clears an absent curve at the cut", () => {
  const curve = (red: number[][]): ColorCorrectionEffect => ({
    id: "auto-white-balance",
    effect: "grade.curves",
    params: { red },
  });
  const corrections = [
    [
      curve([
        [0, 0],
        [0.5, 0.4],
        [1, 1],
      ]),
    ],
    [],
    [
      curve([
        [0, 0],
        [0.25, 0.4],
        [0.5, 0.65],
        [1, 1],
      ]),
    ],
  ];
  const effects = temporalColorTracks(
    [
      [0, 3],
      [3, 6],
      [6, 9],
    ],
    corrections.map(solution),
  );
  const video = { id: "clip", type: "video", asset: "clip", effects } as const;
  const sample = gray(0, 85).rgba;
  for (const frame of [0, 2, 3, 5, 6, 8, 5, 2]) {
    const evaluated = sampleEffects(
      video,
      frame,
      24,
    ) as ColorCorrectionEffect[];
    expect(applyColorEffects(evaluated, sample)).toEqual(
      applyColorEffects(corrections[Math.floor(frame / 3)]!, sample),
    );
  }
});

it("keeps operators of different types on separate tracks", () => {
  // Same stage and parameter names, different scales (kelvin vs ±100).
  const corrections: ColorCorrectionEffect[][] = [
    [
      {
        id: "auto-white-balance",
        effect: "grade.white-balance",
        params: { temperature: 5200, tint: 4 },
      },
    ],
    [
      {
        id: "auto-white-balance",
        effect: "color.white-balance",
        params: { temperature: 20, tint: -6 },
      },
    ],
  ];
  const effects = temporalColorTracks(
    [
      [0, 3],
      [3, 6],
    ],
    corrections.map(solution),
  );
  expect(effects.map(({ id, effect }) => [id, effect])).toEqual([
    ["auto-white-balance-1", "grade.white-balance"],
    ["auto-white-balance-2", "color.white-balance"],
  ]);
  const video = { id: "clip", type: "video", asset: "clip", effects } as const;
  const sample = Uint8Array.of(170, 120, 90, 255);
  for (const frame of [0, 2, 3, 5]) {
    const evaluated = sampleEffects(
      video,
      frame,
      24,
    ) as ColorCorrectionEffect[];
    expect(applyColorEffects(evaluated, sample)).toEqual(
      applyColorEffects(corrections[Math.floor(frame / 3)]!, sample),
    );
  }
});

describe("per-shot sampling", () => {
  const shots = (count: number, length: number) =>
    Array.from(
      { length: count },
      (_, i) => [i * length, (i + 1) * length] as [number, number],
    );

  it("keeps both sides of each cut and an interior sample", () => {
    expect(temporalSampleOrdinals(shots(2, 10), 6)).toEqual([
      0, 5, 9, 10, 15, 19,
    ]);
  });

  it("fails before decoding when many cuts exceed the sample ceiling", () => {
    const many = shots(40, 10);
    const needed = 40 * 3;
    expect(needed).toBeGreaterThan(TEMPORAL_COLOR_SAMPLE_CEILING);
    expect(() => temporalSampleOrdinals(many, 12)).toThrow(
      `Pass --frames ${needed}`,
    );
    // A larger --frames is the explicit opt-in.
    expect(temporalSampleOrdinals(many, needed)).toHaveLength(needed);
  });
});
