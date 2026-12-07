/**
 * CGT T1: product-colour measurement (docs/color-grading-engine-plan.md,
 * CGT T1).
 */
import { describe, expect, it } from "vitest";
import {
  labOfBytes,
  measureProductFrame,
  pixelCoordinates,
  productSampleFrames,
  productVerdict,
  referenceLab,
  summarizeProductShot,
  SRGB_LINEAR_TABLE,
} from "../../packages/color-science/src/index.ts";

// Inverse of labOfBytes to the nearest byte (test helper).
function bytesOfLab([L, a, b]: readonly number[]): [number, number, number] {
  const fy = (L! + 16) / 116,
    fx = fy + a! / 500,
    fz = fy - b! / 200;
  const inv = (t: number) =>
    t > 6 / 29 ? t ** 3 : 3 * (6 / 29) ** 2 * (t - 4 / 29);
  const X = inv(fx) * 0.95047,
    Y = inv(fy),
    Z = inv(fz) * 1.08883;
  const linear = [
    3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z,
    -0.969266 * X + 1.8760108 * Y + 0.041556 * Z,
    0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z,
  ];
  return linear.map((v) => {
    let best = 0;
    for (let k = 1; k < 256; k++)
      if (
        Math.abs(SRGB_LINEAR_TABLE[k]! - v) <
        Math.abs(SRGB_LINEAR_TABLE[best]! - v)
      )
        best = k;
    return best;
  }) as [number, number, number];
}

const frame = (pixels: readonly (readonly number[])[]) =>
  Uint8Array.from(pixels.flatMap((p) => [p[0]!, p[1]!, p[2]!, p[3] ?? 255]));
const fill = (rgb: readonly number[], n: number) =>
  Array.from({ length: n }, () => rgb);

describe("labOfBytes", () => {
  it("equals pixelCoordinates' CIELAB on every grey and a colour sweep", () => {
    for (let v = 0; v < 256; v += 5)
      for (const rgb of [
        [v, v, v],
        [v, 255 - v, 128],
        [255, v, 0],
      ]) {
        const reference = pixelCoordinates(
          rgb.map((c) => c / 255) as [number, number, number],
        ).lab;
        const lab = labOfBytes(rgb[0]!, rgb[1]!, rgb[2]!);
        for (let c = 0; c < 3; c++)
          expect(lab[c]).toBeCloseTo(reference[c]!, 9);
      }
  });
});

describe("measureProductFrame and summarizeProductShot", () => {
  const cream = [219, 217, 210];
  const reference = labOfBytes(cream[0]!, cream[1]!, cream[2]!);

  it("recovers a known a*/b* offset and grade shift within 0.5", () => {
    const warmLab = [reference[0], reference[1] + 2, reference[2] + 6];
    const warm = bytesOfLab(warmLab);
    const warmer = bytesOfLab([warmLab[0]!, warmLab[1]! + 1, warmLab[2]! + 3]);
    const measured = measureProductFrame(
      frame(fill(warm, 64)),
      frame(fill(warmer, 64)),
    );
    expect(measured.pixels).toBe(64);
    const shot = summarizeProductShot([measured], reference, {
      hueMinChroma: 6,
    });
    expect(shot.source.offset[0]).toBeCloseTo(2, 0);
    expect(Math.abs(shot.source.offset[0] - 2)).toBeLessThan(0.5);
    expect(Math.abs(shot.source.offset[1] - 6)).toBeLessThan(0.5);
    expect(Math.abs(shot.grade.shift[0] - 1)).toBeLessThan(0.5);
    expect(Math.abs(shot.grade.shift[1] - 3)).toBeLessThan(0.5);
    // Offsets add by construction (both come from the same medians), so
    // that is not tested here; distances do not add (PR #96, finding P4).
    expect(shot.graded.distance).toBeLessThan(
      shot.source.distance + shot.grade.distance + 1e-12,
    );
  });

  it("reports the per-pixel median shift beside the difference of medians", () => {
    // Source a* 0, 0, 10; graded 0, 10, 10: the medians move by 10, but the
    // typical pixel does not move at all.
    const at = (a: number) => bytesOfLab([70, a, 0]);
    const measured = measureProductFrame(
      frame([at(0), at(0), at(10)]),
      frame([at(0), at(10), at(10)]),
    );
    const shot = summarizeProductShot([measured], [70, 0, 0], {
      hueMinChroma: 6,
    });
    expect(Math.abs(shot.grade.shift[0] - 10)).toBeLessThan(0.6);
    expect(Math.abs(shot.grade.pixelShift[0])).toBeLessThan(0.6);
  });

  it("selects pixels from the source, so a grade cannot change the mask", () => {
    const red = [200, 40, 40];
    const source = frame([...fill(cream, 10), ...fill(red, 10)]);
    // The grade saturates cream and greys the red: a mask taken from the
    // graded image would select the red patch instead.
    const saturated = [230, 200, 150];
    const grey = [120, 118, 116];
    const graded = frame([...fill(saturated, 10), ...fill(grey, 10)]);
    const measured = measureProductFrame(source, graded, { chromaMax: 25 });
    expect(measured.pixels).toBe(10);
    expect(measured.graded).toEqual(
      labOfBytes(saturated[0]!, saturated[1]!, saturated[2]!),
    );
    expect(measured.source).toEqual(reference);
  });

  it("keeps the source selection when the graded image loses coverage, and counts those pixels", () => {
    const source = frame(fill(cream, 6));
    // A stack that is not a pure colour change (a blur, a transform) can
    // leave pixels partly transparent in the graded render.
    const graded = frame([
      ...fill(cream, 4),
      ...fill([cream[0]!, cream[1]!, cream[2]!, 128], 2),
    ]);
    const measured = measureProductFrame(source, graded);
    expect(measured.pixels).toBe(6);
    expect(measured.gradedUncovered).toBe(2);
  });

  it("skips pixels outside the lightness gate or not fully covered", () => {
    const dark = [30, 30, 30];
    const source = frame([
      ...fill(cream, 3),
      ...fill(dark, 5),
      [cream[0]!, cream[1]!, cream[2]!, 128],
    ]);
    const measured = measureProductFrame(source, source, {
      lightness: [55, 99],
    });
    expect(measured.pixels).toBe(3);
    expect(
      measureProductFrame(frame(fill(dark, 4)), frame(fill(dark, 4)), {
        lightness: [55, 99],
      }).pixels,
    ).toBe(0);
  });

  it("averages frames, reports their spread, and refuses an empty frame", () => {
    const a = measureProductFrame(frame(fill(cream, 4)), frame(fill(cream, 4)));
    const shifted = bytesOfLab([reference[0], reference[1], reference[2] + 4]);
    const b = measureProductFrame(
      frame(fill(cream, 4)),
      frame(fill(shifted, 4)),
    );
    const shot = summarizeProductShot([a, b], reference, { hueMinChroma: 6 });
    expect(shot.spread?.sourceB).toBe(0);
    expect(shot.spread?.gradedB).toBeGreaterThan(3.5);
    expect(shot.spread?.gradeShift).toBeGreaterThan(3.5);
    expect(() =>
      summarizeProductShot(
        [
          {
            pixels: 0,
            gradedUncovered: 0,
            source: [0, 0, 0],
            graded: [0, 0, 0],
            pixelShift: [0, 0],
          },
        ],
        reference,
        { hueMinChroma: 6 },
      ),
    ).toThrow(/at least one pixel/);
  });

  it("gives no hue below the stated chroma, and no verdict without a tolerance", () => {
    const measured = measureProductFrame(
      frame(fill(cream, 4)),
      frame(fill(cream, 4)),
    );
    const shot = summarizeProductShot([measured], [82, -0.4, 3.8], {
      hueMinChroma: 6,
    });
    // One sampled frame: no spread, rather than a spread of 0.
    expect(shot.spread).toBeNull();
    expect(shot.source.chroma).toBeLessThan(6);
    expect(shot.source.hue).toBeNull();
    expect(Object.values(shot.verdicts)).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
    const strict = summarizeProductShot([measured], [82, -0.4, 3.8], {
      hueMinChroma: 1,
      tolerance: {
        sourceDistance: { pass: 0.01, fail: 0.05 },
        gradeShift: { pass: 0.5, fail: 1 },
        gradedA: { min: -1, max: 0 },
      },
    });
    expect(strict.source.hue).not.toBeNull();
    expect(strict.verdicts).toEqual({
      sourceDistance: "fail",
      gradeShift: "pass",
      totalDistance: null,
      addedDistance: null,
      gradedA: shot.graded.lab[1] <= 0 ? "pass" : "review",
    });
  });
});

describe("added distance", () => {
  // CGT T1 calibration (2026-12-08): the owner's calls on LST121 fit the
  // added distance, not the distance to the listing: a warm room leaves the
  // ungraded product far from the listing, and that is not the grade's doing.
  const reference = [80, 0, 4] as const;
  const shot = (source: number[], graded: number[]) =>
    summarizeProductShot(
      [
        measureProductFrame(
          frame(fill(bytesOfLab(source), 16)),
          frame(fill(bytesOfLab(graded), 16)),
        ),
      ],
      [...reference] as [number, number, number],
      {
        hueMinChroma: 6,
        tolerance: { addedDistance: { pass: 1.6, fail: 1.9 } },
      },
    );

  it("is negative when the grade moves the product closer, and passes", () => {
    const closer = shot([78, 1.5, 10], [78, 1.5, 7]);
    expect(closer.grade.addedDistance).toBeLessThan(-2.5);
    expect(closer.grade.distance).toBeGreaterThan(2.5);
    expect(closer.verdicts.addedDistance).toBe("pass");
  });

  it("charges only what the grade adds, whatever the scene's own distance", () => {
    // A warm room (far from the listing) and a studio (close to it), each
    // pushed about 2.5 farther by the grade: both fail, though only the room
    // is far from the listing in total.
    const room = shot([78, 1.5, 10], [78, 2, 12.5]);
    const studio = shot([86, 0.9, 5.4], [86, 1.4, 7.9]);
    for (const s of [room, studio]) {
      expect(s.grade.addedDistance).toBeGreaterThan(1.9);
      expect(s.verdicts.addedDistance).toBe("fail");
      expect(s.grade.addedDistance).toBeCloseTo(
        s.graded.distance - s.source.distance,
        12,
      );
    }
    expect(room.graded.distance - studio.graded.distance).toBeGreaterThan(3);
  });
});

describe("productVerdict", () => {
  it("passes at the pass bound, reviews up to the fail bound, fails above it", () => {
    const bound = { pass: 6.5, fail: 9 };
    expect(productVerdict(6.5, bound)).toBe("pass");
    expect(productVerdict(6.51, bound)).toBe("review");
    expect(productVerdict(9, bound)).toBe("review");
    expect(productVerdict(9.01, bound)).toBe("fail");
    expect(productVerdict(1, undefined)).toBeNull();
  });
});

describe("referenceLab and productSampleFrames", () => {
  it("takes the median of a reference region's opaque pixels only", () => {
    const width = 4;
    // Row 1: two cream pixels, then two transparent black ones (a cut-out
    // listing photo's background). They must not pull the reference to black.
    const rgba = frame([
      ...fill([10, 10, 10, 255], 4),
      ...fill([219, 217, 210, 255], 2),
      ...fill([0, 0, 0, 0], 2),
    ]);
    const measured = referenceLab(
      { width, height: 2, rgba },
      { x: 0, y: 1, width: 4, height: 1 },
    );
    expect(measured.pixels).toBe(2);
    expect(measured.lab).toEqual(labOfBytes(219, 217, 210));
    expect(measured.spread).toEqual({ a: 0, b: 0 });
    expect(
      referenceLab(
        { width, height: 2, rgba },
        { x: 2, y: 1, width: 2, height: 1 },
      ).pixels,
    ).toBe(0);
  });

  it("reports how much the reference region's a* and b* vary", () => {
    const warm = bytesOfLab([80, 2, 12]);
    const cool = bytesOfLab([80, 0, 2]);
    const rgba = frame([...fill(warm, 4), ...fill(cool, 4)]);
    const measured = referenceLab(
      { width: 8, height: 1, rgba },
      { x: 0, y: 0, width: 8, height: 1 },
    );
    expect(measured.spread.b).toBeGreaterThan(9);
    expect(measured.spread.a).toBeGreaterThan(1.5);
  });

  it("refuses a reference region outside the image instead of reading the next row", () => {
    const rgba = frame(fill([219, 217, 210], 8));
    expect(() =>
      referenceLab(
        { width: 4, height: 2, rgba },
        { x: 3, y: 0, width: 2, height: 1 },
      ),
    ).toThrow(/inside the 4x2 frame/);
  });

  it("samples bin centres inside a shot, never more frames than it has", () => {
    expect(productSampleFrames(0, 72, 3)).toEqual([12, 36, 60]);
    expect(productSampleFrames(10, 12, 5)).toEqual([10, 11]);
    expect(productSampleFrames(5, 6, 3)).toEqual([5]);
  });
});
