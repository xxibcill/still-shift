import { describe, expect, it } from "vitest";
import {
  applyColorEffects,
  solveColorCorrection,
  type ColorSolveOptions,
} from "@still-shift/animation-engine";
import {
  applyLinearMatrixEncoded,
  invertMatrix,
  whiteBalanceMatrix,
} from "@still-shift/color-science";
import { sampleNeutralRegion } from "../../packages/animation-engine/src/composition-color-neutral.ts";

const only = (correction: "exposure" | "contrast" | "whiteBalance") => ({
  engine: "grade" as const,
  exposure: correction === "exposure",
  contrast: correction === "contrast",
  whiteBalance: correction === "whiteBalance",
  saturation: false,
});
const chart = (rgba: Uint8Array) => ({
  width: rgba.length / 4,
  frames: [{ ordinal: 0, rgba }],
});
const chroma = (rgba: Uint8Array) => rgba[0]! - rgba[2]!;
const warm = (grey: number) => [
  ...applyLinearMatrixEncoded(
    [grey, grey, grey],
    invertMatrix(whiteBalanceMatrix(3200, -16)!),
  ).map((channel) => Math.round(channel * 255)),
  255,
];

describe("CGA2 A4 solver", () => {
  it("adapts a sampled 3200 K patch that the automatic gains miss", () => {
    const rgba = Uint8Array.from([
      30,
      80,
      85,
      255,
      ...warm(0.45),
      ...warm(0.6),
    ]);
    const source = chart(rgba);
    const gains = solveColorCorrection(source, only("whiteBalance"));
    const region = { x: 1, y: 0, width: 2, height: 1 };
    const neutral = sampleNeutralRegion(
      [{ ...source.frames[0]!, width: 3, height: 1 }],
      region,
      [],
    );
    const adaptation = solveColorCorrection(source, {
      ...only("whiteBalance"),
      whiteBalanceModel: "adaptation",
      neutralSample: neutral,
    });
    expect(adaptation.effects[0]?.effect).toBe("grade.white-balance");
    expect(adaptation.effects[0]?.params.temperature).toBeGreaterThan(3100);
    expect(adaptation.effects[0]?.params.temperature).toBeLessThan(3300);
    expect(
      chroma(applyColorEffects(gains.effects, rgba).slice(4)),
    ).toBeGreaterThan(20);
    expect(
      Math.abs(chroma(applyColorEffects(adaptation.effects, rgba).slice(4))),
    ).toBeLessThanOrEqual(1);
  });

  it("uses a luma-only S-curve with the same tone points", () => {
    const rgba = Uint8Array.from(
      Array.from({ length: 15 }, (_, i) => [
        80 + i * 5,
        65 + i * 5,
        40 + i * 5,
        255,
      ]).flat(),
    );
    const source = chart(rgba);
    const curve = (settings: ColorSolveOptions) =>
      solveColorCorrection(source, {
        ...only("contrast"),
        ...settings,
      }).effects.find(({ id }) => id === "auto-contrast-curve")!;
    const before = curve({});
    const luma = curve({ lumaContrast: true });
    expect(luma.params.master).toEqual(before.params.master);
    expect(luma.params.lumaMix).toBe(1);
    const corrected = applyColorEffects([luma], rgba);
    expect(corrected).not.toEqual(rgba);
    for (let i = 0; i < rgba.length; i += 4)
      expect(
        Math.abs(chroma(corrected.slice(i)) - chroma(rgba.slice(i))),
      ).toBeLessThanOrEqual(1);
  });

  it("raises dark midtones without moving bright highlights", () => {
    const rgba = Uint8Array.from(
      Array.from({ length: 100 }, (_, i) =>
        i < 90 ? [64, 64, 64, 255] : [230, 230, 230, 255],
      ).flat(),
    );
    const source = chart(rgba);
    const baseline = solveColorCorrection(source, only("exposure"));
    const zoned = solveColorCorrection(source, {
      ...only("exposure"),
      zoneExposure: true,
    });
    expect(zoned.effects.map(({ effect }) => effect)).toEqual(["grade.tonal"]);
    const fixed = applyColorEffects(zoned.effects, rgba);
    expect(fixed[0]).toBeGreaterThan(64);
    expect(fixed.slice(-4)).toEqual(rgba.slice(-4));
    expect(applyColorEffects(baseline.effects, rgba).at(-4)).not.toBe(230);
  });

  it("keeps the narrow-range tone stack monotone with at most two codes per ramp step", () => {
    const ramp = (start: number, length: number) =>
      Uint8Array.from(
        Array.from({ length }, (_, i) => [
          start + i,
          start + i,
          start + i,
          255,
        ]).flat(),
      );
    const solved = solveColorCorrection(chart(ramp(60, 83)), {
      ...only("exposure"),
      contrast: true,
      lumaContrast: true,
      zoneExposure: true,
    });
    const rgba = applyColorEffects(solved.effects, ramp(0, 256));
    const steps = Array.from(
      { length: 255 },
      (_, i) => rgba[(i + 1) * 4]! - rgba[i * 4]!,
    );
    expect(Math.min(...steps)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...steps)).toBeLessThanOrEqual(2);
  });

  it("refuses options it would otherwise ignore", () => {
    const source = chart(Uint8Array.from([120, 110, 100, 255]));
    const neutralSample = {
      region: { x: 0, y: 0, width: 1, height: 1 },
      pixels: 1,
      linearMean: [0.2, 0.18, 0.15] as [number, number, number],
    };
    for (const [options, message] of [
      [{ engine: "legacy", protectHighlights: true }, /protectHighlights/],
      [{ engine: "legacy", lumaContrast: true }, /lumaContrast/],
      [{ engine: "legacy", zoneExposure: true }, /zoneExposure/],
      [{ engine: "legacy", whiteBalanceModel: "adaptation" }, /adaptation/],
      [{ engine: "legacy", neutralSample }, /neutralSample/],
      [
        { engine: "grade", whiteBalanceModel: "gains", neutralSample },
        /requires whiteBalanceModel "adaptation"/,
      ],
      [
        { engine: "grade", whiteBalance: false, neutralSample },
        /requires enabled white balance/,
      ],
    ] as const)
      expect(() =>
        solveColorCorrection(source, options as ColorSolveOptions),
      ).toThrow(message);
    // Switched-off options and the default model stay accepted on legacy.
    expect(() =>
      solveColorCorrection(source, {
        engine: "legacy",
        protectHighlights: false,
        lumaContrast: false,
        zoneExposure: false,
        whiteBalanceModel: "gains",
      }),
    ).not.toThrow();
  });

  it("reports how the highlight roll-off lowers source white", () => {
    const rgba = Uint8Array.from(
      Array.from({ length: 100 }, (_, i) =>
        i < 10
          ? [255, 255, 255, 255]
          : i < 30
            ? [252, 240, 225, 255]
            : [113, 116, 120, 255],
      ).flat(),
    );
    const solved = solveColorCorrection(chart(rgba), {
      engine: "grade",
      exposure: false,
      contrast: false,
      whiteBalance: false,
      protectHighlights: true,
    });
    expect(solved.effects.at(-1)?.id).toBe("auto-highlight-roll-off");
    const decision = solved.decisions.find(
      ({ correction, values }) =>
        correction === "clipping" && values?.softClipHigh !== undefined,
    )!;
    expect(decision.values).toMatchObject({
      whitePeak: 0.9632,
      sourceClipped: 0.1,
    });
    // Source clipping the roll-off removed shows as a negative addition.
    expect(decision.values!.addedClipped).toBeLessThan(0);
    expect(decision.values!.highlightLuma).toBeLessThan(
      decision.values!.highlightLumaBefore!,
    );
    expect(decision.reason).toContain("white 1 → 0.9632");
    const white = applyColorEffects(solved.effects, rgba)[0]!;
    expect(Math.abs(white - 0.9632 * 255)).toBeLessThanOrEqual(1);
  });
});
