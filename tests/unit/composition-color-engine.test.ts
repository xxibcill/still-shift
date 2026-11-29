/**
 * CGA2: CGA's corrections translated to the grade engine (solver 2) match
 * their 8-bit counterparts, and their predictions equal the float64 run.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  applyColorEffects,
  colorDifference,
  engineEffects,
  gainCurve,
  gradeEngineEffects,
  gradeRunOps,
  skinProtectionKey,
  solveColorCorrection,
  solverEquivalence,
  type ColorCorrectionEffect,
} from "@still-shift/animation-engine";
import { effectCurveIssue } from "@still-shift/scene-contract";
import {
  CGA_LOOK_MATRIX,
  CGA_SYNTHETIC,
  cgaHighlightProtectionFrame,
} from "../../benchmarks/fixtures/color/cga-synthetic.ts";
import { decodeCompositionRgbaPng } from "../../packages/animation-engine/src/composition-media-color.ts";
import { whiteBalanceGains } from "../../packages/renderer-core/src/composition/render/grade-effects.ts";
import { floatGradeBytes } from "../../packages/renderer-core/src/composition/render/float-grade.ts";

/** Every 8-bit color on a coarse cube plus the full neutral ramp, opaque. */
const CUBE = (() => {
  const values: number[] = [];
  for (let r = 0; r < 256; r += 15)
    for (let g = 0; g < 256; g += 15)
      for (let b = 0; b < 256; b += 15) values.push(r, g, b, 255);
  for (let v = 0; v < 256; v++) values.push(v, v, v, 255);
  return new Uint8Array(values);
})();
const WIDTH = CUBE.length / 4;
const both = (effect: ColorCorrectionEffect) => {
  const legacy = applyColorEffects([effect], CUBE);
  const grade = applyColorEffects(engineEffects("grade", [effect]), CUBE);
  return colorDifference([legacy], [grade], WIDTH);
};

describe("CGA2 highlight protection", () => {
  it("rolls off bright channels after the skin key and keeps the full vibrance correction", () => {
    const rgba = cgaHighlightProtectionFrame();
    const input = {
      width: CGA_SYNTHETIC.width,
      frames: [{ ordinal: 0, rgba }],
    };
    const options = {
      engine: "grade",
      exposure: false,
      contrast: false,
      whiteBalance: false,
    } as const;
    const unprotected = solveColorCorrection(input, options);
    const protectedResult = solveColorCorrection(input, {
      ...options,
      protectHighlights: true,
    });
    expect(protectedResult.effects.map(({ effect }) => effect)).toEqual([
      "grade.key",
      "grade.primary",
      "grade.key",
      "grade.tonal",
    ]);
    const midtone = rgba.slice(-4);
    const noHighlights = { width: 1, frames: [{ ordinal: 0, rgba: midtone }] };
    const fullCorrection = solveColorCorrection(noHighlights, options);
    const fullBoost = fullCorrection.effects[1]!.params.colorBoost;
    expect(protectedResult.effects[1]!.params.colorBoost).toBe(fullBoost);
    expect(unprotected.effects[1]!.params.colorBoost).toBeLessThan(
      fullBoost as number,
    );
    expect(protectedResult.predicted.clippedFraction).toBe(0);
    const output = applyColorEffects(protectedResult.effects, rgba);
    expect(output[0]).toBeLessThan(rgba[0]!);
    expect(output.slice(-4)).toEqual(
      applyColorEffects(protectedResult.effects.slice(0, 2), midtone),
    );
    expect(
      solveColorCorrection(input, { ...options, protectHighlights: false }),
    ).toEqual(unprotected);
    expect(
      solveColorCorrection(noHighlights, {
        ...options,
        protectHighlights: true,
      }),
    ).toEqual(fullCorrection);
  });
});

describe("CGA2 grade-engine mappings", () => {
  it("white balance gains: per-channel curves within one code of color.white-balance", () => {
    for (const temperature of [-100, -35, -10, 10, 35, 100])
      for (const tint of [-30, 0, 30]) {
        const d = both({
          id: "wb",
          effect: "color.white-balance",
          params: { temperature, tint },
        });
        expect(d.max).toBeLessThanOrEqual(1);
      }
    for (const gain of whiteBalanceGains(60, -20)) {
      const points = gainCurve(gain);
      expect(points.length).toBeLessThanOrEqual(16);
      expect(points.at(-1)).toEqual([1, gain > 1 ? 1 : points.at(-1)![1]]);
    }
  });
  it("white balance gains: a gain just above 1 never repeats the end point", () => {
    // Green's gain here is 1 + 6e-7: its clip knee rounds to x = 1.
    const [mapped] = gradeEngineEffects({
      id: "wb",
      effect: "color.white-balance",
      params: { temperature: -34.99, tint: 15.58 },
    });
    for (const channel of ["red", "green", "blue"])
      expect(
        effectCurveIssue(mapped!.params[channel] as number[][]),
      ).toBeUndefined();
    for (const gain of [1 + 1e-9, 1 + 6e-7, 1 + 1e-6, 1.0001])
      expect(effectCurveIssue(gainCurve(gain))).toBeUndefined();
  });
  it("levels: an unclamped CDL within one code inside 0–1", () => {
    for (const params of [
      { inputBlack: 0.09, inputWhite: 0.89 },
      { inputBlack: 0, inputWhite: 1, gamma: 0.86 },
      { inputBlack: 0.04, inputWhite: 0.84, gamma: 1.2 },
    ])
      expect(
        both({ id: "levels", effect: "color.levels", params }).max,
      ).toBeLessThanOrEqual(1);
  });
  it("S-curve: the guarded master curve follows the straight segments within one code", () => {
    const d = both({
      id: "curve",
      effect: "color.curves",
      params: {
        curve: [
          [0, 0],
          [0.24, 0.2088],
          [0.48, 0.48],
          [0.74, 0.7738],
          [1, 1],
        ],
      },
    });
    expect(d.max).toBeLessThanOrEqual(1);
  });
  it("look: grade.rgb-mixer within one code of color.matrix", () => {
    const params = {
      rr: 1.12,
      rg: -0.035,
      rb: -0.147,
      gr: -0.194,
      gg: 1.113,
      gb: 0.028,
      br: -0.119,
      bg: -0.554,
      bb: 1.694,
      ro: 0.008,
      go: 0.007,
      bo: 0.007,
      strength: 0.6,
    };
    expect(
      both({ id: "look", effect: "color.matrix", params }).max,
    ).toBeLessThanOrEqual(1);
  });
  it("vibrance: colorBoost behind a pointwise skin key matches color.vibrance", () => {
    const vibrance = (protectSkin: number): ColorCorrectionEffect => ({
      id: "vivid",
      effect: "color.vibrance",
      params: { vibrance: 60, saturation: 0, protectSkin },
    });
    expect(gradeEngineEffects(vibrance(0.7)).map((e) => e.effect)).toEqual([
      "grade.key",
      "grade.primary",
    ]);
    expect(gradeEngineEffects(vibrance(0)).map((e) => e.effect)).toEqual([
      "grade.primary",
    ]);
    // Vibrance's integer tables against the float formula: within 3 codes.
    for (const protect of [0, 0.7, 1]) {
      const d = both(vibrance(protect));
      expect(d.max).toBeLessThanOrEqual(3);
      expect(d.p99).toBeLessThanOrEqual(1);
    }
    // A fully saturated orange (skin hue, no room to boost) is left alone,
    // and a skin tone is boosted less than with no protection.
    const orange = new Uint8Array([255, 120, 0, 255]);
    const grade = (protect: number, rgba: Uint8Array) =>
      applyColorEffects(engineEffects("grade", [vibrance(protect)]), rgba);
    expect([...grade(0.7, orange)]).toEqual([...orange]);
    const skin = new Uint8Array([217, 172, 141, 255]);
    const sat = (rgba: Uint8Array) =>
      (Math.max(rgba[0]!, rgba[1]!, rgba[2]!) -
        Math.min(rgba[0]!, rgba[1]!, rgba[2]!)) /
      Math.max(rgba[0]!, rgba[1]!, rgba[2]!);
    expect(sat(grade(0.7, skin))).toBeLessThan(sat(grade(0, skin)));
    expect(skinProtectionKey(0)).toBeNull();
  });
  it("vibrance: a negative boost keeps its skin protection", () => {
    for (const amount of [-40, -80]) {
      const effect: ColorCorrectionEffect = {
        id: "vivid",
        effect: "color.vibrance",
        params: { vibrance: amount, saturation: 0, protectSkin: 0.7 },
      };
      expect(gradeEngineEffects(effect).map((e) => e.effect)).toEqual([
        "grade.key",
        "grade.primary",
      ]);
      const d = both(effect);
      expect(d.max).toBeLessThanOrEqual(3);
      expect(d.p99).toBeLessThanOrEqual(1);
    }
  });
  it("mapped curves stay within the curve contract (≤ 16 points, 0–1, increasing x)", () => {
    const effects = engineEffects("grade", [
      {
        id: "wb",
        effect: "color.white-balance",
        params: { temperature: 40, tint: -12 },
      },
      {
        id: "levels",
        effect: "color.levels",
        params: { inputBlack: 0.05, inputWhite: 0.9, gamma: 1.1 },
      },
      {
        id: "vivid",
        effect: "color.vibrance",
        params: { vibrance: 80, saturation: 0, protectSkin: 0.7 },
      },
    ]);
    const curves = effects.flatMap((effect) =>
      Object.values(effect.params).filter((value) => Array.isArray(value)),
    ) as number[][][];
    expect(curves.length).toBe(3);
    for (const points of curves) {
      expect(points.length).toBeLessThanOrEqual(16);
      points.forEach(([x, y], i) => {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(1);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(1);
        if (i) expect(x).toBeGreaterThan(points[i - 1]![0]!);
      });
    }
  });
});

/** The CG0 stills A0 measures each mapping on (all opaque). */
const CG0 = join(import.meta.dirname, "../../benchmarks/fixtures/color/cg0");
const CG0_STILLS = [
  "chart-24",
  "gray-ramp-256",
  "gray-steps-16",
  "rgb-ramps",
  "hue-sweep",
  "saturation-sweep",
  "skin-tones",
].map((id) => ({
  id,
  ...decodeCompositionRgbaPng(readFileSync(join(CG0, `stills/${id}.png`))),
}));
/** Each solver effect at settings the solver reaches, and its bound. */
const SOLVER_EFFECTS: [ColorCorrectionEffect, number][] = [
  [
    {
      id: "wb",
      effect: "color.white-balance",
      params: { temperature: -35, tint: 12 },
    },
    1,
  ],
  [
    {
      id: "wb",
      effect: "color.white-balance",
      params: { temperature: 20, tint: -25 },
    },
    1,
  ],
  [
    {
      id: "levels",
      effect: "color.levels",
      params: { inputBlack: 0.06, inputWhite: 0.86, gamma: 0.9 },
    },
    1,
  ],
  [
    {
      id: "curve",
      effect: "color.curves",
      params: {
        curve: [
          [0, 0],
          [0.24, 0.2088],
          [0.48, 0.48],
          [0.74, 0.7738],
          [1, 1],
        ],
      },
    },
    1,
  ],
  [
    {
      id: "vivid",
      effect: "color.vibrance",
      params: { vibrance: 80, saturation: 0, protectSkin: 0.7 },
    },
    3,
  ],
  [
    {
      id: "look",
      effect: "color.matrix",
      params: { ...CGA_LOOK_MATRIX, strength: 0.6 },
    },
    1,
  ],
];

describe("CGA2 mappings on the CG0 chart and ramps (A0)", () => {
  it.each(SOLVER_EFFECTS.map(([e, bound]) => [e.effect, e, bound] as const))(
    "%s: every CG0 still within its bound",
    (_, effect, bound) => {
      for (const still of CG0_STILLS) {
        expect(still.rgba.every((v, i) => i % 4 !== 3 || v === 255)).toBe(true);
        const legacy = applyColorEffects([effect], still.rgba);
        const grade = applyColorEffects(
          engineEffects("grade", [effect]),
          still.rgba,
        );
        const d = colorDifference([legacy], [grade], still.width);
        expect(d.max, `${effect.effect} on ${still.id}`).toBeLessThanOrEqual(
          bound,
        );
        expect(d.blockRms).toBeLessThanOrEqual(1);
      }
    },
  );
});

describe("CGA2 equivalence metric", () => {
  it("takes the p99 over pixels, each at its largest channel difference", () => {
    // 2 of 100 pixels differ by 5 in red only: 2% of pixels, 0.67% of values.
    const a = new Uint8Array(100 * 4).fill(128);
    const b = Uint8Array.from(a);
    b[0] = 133;
    b[4] = 133;
    const d = colorDifference([a], [b], 10);
    expect(d.p99).toBe(5);
    expect(d.max).toBe(5);
  });
  it("refuses frames without a 4×4 block instead of passing them", () => {
    const tiny = {
      width: 3,
      frames: [{ ordinal: 0, rgba: new Uint8Array(3 * 3 * 4).fill(200) }],
    };
    expect(() => solverEquivalence(tiny, tiny)).toThrow(/no 4×4 block/);
  });
  it("applies a given grade prefix instead of the prefix's translation", () => {
    // A mid-grey clip; the look's gains are 1.1 on red only.
    const set = {
      width: 8,
      frames: [{ ordinal: 0, rgba: new Uint8Array(8 * 8 * 4).fill(128) }],
    };
    const look = {
      id: "look",
      effect: "color.matrix" as const,
      params: { rr: 1.1, strength: 1 },
    };
    const off = {
      exposure: false,
      contrast: false,
      saturation: false,
      whiteBalance: false,
    };
    const translated = solverEquivalence(set, set, { prefix: [look], ...off });
    expect(translated.difference.max).toBe(0);
    // A grade prefix without the look differs by the look itself.
    const given = solverEquivalence(set, set, {
      prefix: [look],
      gradePrefix: [],
      ...off,
    });
    expect(given.difference.max).toBeGreaterThan(5);
  });
});

describe("CGA2 prediction", () => {
  it("evaluates a run of grade.* effects in float64 with one quantization", () => {
    const effects = engineEffects("grade", [
      {
        id: "wb",
        effect: "color.white-balance",
        params: { temperature: -20, tint: 5 },
      },
      {
        id: "levels",
        effect: "color.levels",
        params: { inputBlack: 0.1, inputWhite: 0.85 },
      },
      {
        id: "vivid",
        effect: "color.vibrance",
        params: { vibrance: 50, saturation: 0, protectSkin: 0 },
      },
    ]);
    const ops = gradeRunOps(effects);
    const out = applyColorEffects(effects, CUBE);
    for (let i = 0; i < CUBE.length; i += 4 * 97) {
      const expected = floatGradeBytes(ops, [
        CUBE[i]! / 255,
        CUBE[i + 1]! / 255,
        CUBE[i + 2]! / 255,
      ]);
      expect([out[i], out[i + 1], out[i + 2]]).toEqual([...expected]);
    }
  });
  it("leaves legacy effects untouched", () => {
    const effect: ColorCorrectionEffect = {
      id: "levels",
      effect: "color.levels",
      params: { inputBlack: 0.1 },
    };
    expect(engineEffects("legacy", [effect])).toEqual([effect]);
  });
});

describe("CGA2 prediction and color management", () => {
  const primary = (extra: object = {}) =>
    ({
      id: "p",
      effect: "grade.primary",
      params: { gainMaster: 1.2 },
      ...extra,
    }) as ColorCorrectionEffect;
  const rgba = () => new Uint8Array([64, 128, 192, 255]);
  it("predicts effects of a legacy composition", () => {
    const plain = applyColorEffects([primary()], rgba());
    expect(
      applyColorEffects([primary({ workingSpace: "legacy-srgb" })], rgba()),
    ).toEqual(plain);
    expect(plain).not.toEqual(rgba());
  });
  it("refuses effects graded in a working space", () => {
    expect(() =>
      applyColorEffects([primary({ workingSpace: "acescct" })], rgba()),
    ).toThrow(/graded in acescct; the prediction models legacy-srgb/);
  });
});
