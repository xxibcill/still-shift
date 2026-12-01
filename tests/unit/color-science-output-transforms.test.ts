/**
 * CG8: output transforms against OpenColorIO 2.4.2 builtins (float32 CPU).
 * Vectors: benchmarks/fixtures/color/cg8/vectors (pnpm color:cg8-vectors).
 * Design: docs/color-grading-cg8-decisions.md § 3.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  aces2Output,
  applyMatrix as apply,
  colorSpace,
  normalizedPrimaryMatrix,
  referenceGamutCompression,
  spaceConversion,
  transferFunction,
  WORKING_SPACES,
  workingGamutCompression,
  workingToDisplay,
  workingToOutput,
  type Rgb,
} from "@still-shift/color-science";

const vectors = JSON.parse(
  readFileSync(
    join(
      import.meta.dirname,
      "../../benchmarks/fixtures/color/cg8/vectors/output-transforms.json",
    ),
    "utf8",
  ),
) as {
  labels: string[];
  input: Rgb[];
  aces2Xyz: Rgb[];
  aces2Srgb: Rgb[];
  rgc: Rgb[];
};

/**
 * Bounds, about 3× the measured float64-vs-float32 spread (2026-12-01:
 * XYZ 1.9e-5, encoded sRGB 1.37e-5 = 0.014 of a 10-bit code, RGC 7.9e-7
 * relative). The decisions record's target was half a 10-bit code (4.9e-4).
 */
const XYZ_BOUND = 6e-5;
const SRGB_BOUND = 4e-5;
const RGC_RELATIVE = 2.5e-6;

const bt709 = colorSpace("bt709");
const TO_XYZ = normalizedPrimaryMatrix(bt709.primaries, bt709.white);
const encode = transferFunction("srgb").encode;
const worst = (a: Rgb, b: Rgb, relative = false) =>
  Math.max(
    ...a.map(
      (v, i) =>
        Math.abs(v - b[i]!) / (relative ? Math.max(1, Math.abs(b[i]!)) : 1),
    ),
  );

describe("ACES 2.0 SDR 100-nit Rec.709 output transform", () => {
  const ot = aces2Output(100, "bt709");

  it("matches the OpenColorIO builtin in display XYZ", () => {
    let max = 0;
    vectors.input.forEach((rgb, i) => {
      max = Math.max(
        max,
        worst(apply(TO_XYZ, ot.render(rgb)), vectors.aces2Xyz[i]!),
      );
    });
    expect(max).toBeLessThanOrEqual(XYZ_BOUND);
  });

  it("matches the builtin followed by the sRGB display, encoded", () => {
    let max = 0;
    vectors.input.forEach((rgb, i) => {
      const lin = ot.render(rgb);
      const srgb: Rgb = [encode(lin[0]), encode(lin[1]), encode(lin[2])];
      max = Math.max(max, worst(srgb, vectors.aces2Srgb[i]!));
    });
    expect(max).toBeLessThanOrEqual(SRGB_BOUND);
  });

  it("keeps neutrals neutral and the tonescale monotonic", () => {
    let previous = -1;
    for (let k = -28; k <= 24; k++) {
      const v = 2 ** (k / 2);
      const o = ot.render(
        spaceConversion("acescg", "aces2065-1").apply([v, v, v]),
      );
      expect(Math.abs(o[0] - o[1])).toBeLessThan(1e-9);
      expect(Math.abs(o[2] - o[1])).toBeLessThan(1e-9);
      expect(o[1]).toBeGreaterThanOrEqual(previous);
      previous = o[1];
    }
    // 18% grey renders near the tonescale's 10.013 cd/m² (Y ≈ 0.1).
    const grey = ot.render([0.18, 0.18, 0.18]);
    expect(grey[1]).toBeGreaterThan(0.09);
    expect(grey[1]).toBeLessThan(0.11);
  });

  it("never returns a value outside 0–1 or a non-finite value", () => {
    const awkward = [
      NaN,
      Infinity,
      -Infinity,
      1e30,
      -1e30,
      -1,
      0,
      1e-30,
      0.18,
      5000,
    ];
    for (const r of awkward)
      for (const g of awkward)
        for (const b of [0, 0.5, NaN, Infinity, -2]) {
          for (const v of ot.render([r, g, b])) {
            expect(Number.isFinite(v)).toBe(true);
            expect(v).toBeGreaterThanOrEqual(0);
            expect(v).toBeLessThanOrEqual(1);
          }
        }
  });

  it("builds its tables once per parameter set", () => {
    expect(aces2Output(100, "bt709")).toBe(ot);
    expect(ot.tables.reachM.length).toBe(362);
    expect(ot.tables.cusps.length).toBe(362 * 3);
    const hues = ot.tables.hues;
    for (let i = 1; i < hues.length; i++)
      expect(hues[i]!).toBeGreaterThan(hues[i - 1]!);
  });
});

describe("ACES 1.3 Reference Gamut Compression", () => {
  it("matches the OpenColorIO builtin LMT", () => {
    let max = 0;
    vectors.input.forEach((rgb, i) => {
      max = Math.max(
        max,
        worst(referenceGamutCompression(rgb), vectors.rgc[i]!, true),
      );
    });
    expect(max).toBeLessThanOrEqual(RGC_RELATIVE);
  });

  it("leaves values well inside AP1 unchanged", () => {
    const toAces = spaceConversion("acescg", "aces2065-1");
    const inside = toAces.apply([0.4, 0.3, 0.25]);
    expect(worst(referenceGamutCompression(inside), inside)).toBeLessThan(
      1e-15,
    );
  });
});

describe("composition output transforms", () => {
  const managed = WORKING_SPACES.filter((s) => s !== "legacy-srgb");
  const samples: Rgb[] = [
    [0, 0, 0],
    [0.18, 0.18, 0.18],
    [0.4, 0.3, 0.2],
    [0.9, 0.1, 0.5],
    [3, 2, 1],
  ];

  it("clip is the CG7 display transform clipped to 0–1", () => {
    for (const space of managed) {
      const display = workingToDisplay(space);
      const out = workingToOutput(space, "clip");
      for (const v of samples) {
        const expected = display
          .apply(v)
          .map((x) => Math.min(1, Math.max(0, x))) as unknown as Rgb;
        expect(out(v)).toEqual(expected);
      }
    }
  });

  it("ACES 2.0 equals the builtin chain from any managed working space", () => {
    const ot = aces2Output(100, "bt709");
    for (const space of managed) {
      const toAces = spaceConversion(
        space === "linear-bt709" ? "linear-bt709" : space,
        "aces2065-1",
      );
      const out = workingToOutput(space, "aces-2.0-sdr-100nit-rec709");
      for (const v of samples) {
        const lin = ot.render(toAces.apply(v));
        expect(
          worst(out(v), [encode(lin[0]), encode(lin[1]), encode(lin[2])]),
        ).toBeLessThan(1e-12);
      }
    }
  });

  it("refuses the legacy working space and unknown names", () => {
    expect(() =>
      workingToOutput("legacy-srgb", "aces-2.0-sdr-100nit-rec709"),
    ).toThrow(/color-managed/);
    expect(() => workingToOutput("acescct", "nope" as never)).toThrow(
      /Unknown output transform/,
    );
    expect(workingGamutCompression("acescct", "none")).toBeNull();
    expect(() =>
      workingGamutCompression("legacy-srgb", "aces-rgc-1.3"),
    ).toThrow(/color-managed/);
  });

  it("applies RGC in ACES2065-1 from the working space", () => {
    const rgc = workingGamutCompression("acescg", "aces-rgc-1.3")!;
    const toAces = spaceConversion("acescg", "aces2065-1");
    const fromAces = spaceConversion("aces2065-1", "acescg");
    const outside: Rgb = [0.8, -0.05, 0.02];
    const expected = fromAces.apply(
      referenceGamutCompression(toAces.apply(outside)),
    );
    expect(worst(rgc(outside), expected)).toBeLessThan(1e-15);
    expect(Math.min(...rgc(outside))).toBeGreaterThan(Math.min(...outside));
  });
});
