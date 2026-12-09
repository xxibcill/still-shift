import { describe, expect, it } from "vitest";
import {
  CGA_SYNTHETIC,
  cgaDegradeAll,
  cgaMirror,
  cgaReferenceFrames,
  type CgaDegradation,
} from "../../benchmarks/fixtures/color/cga-synthetic.ts";
import {
  measureShotTone,
  SHOT_MATCH_LIMITS,
  solveShotMatch,
  type ShotTone,
} from "../../packages/animation-engine/src/composition-color-match.ts";
import { applyColorEffects } from "../../packages/animation-engine/src/composition-color-solve.ts";

const { width } = CGA_SYNTHETIC;
const frameSet = (frames: readonly Uint8Array[]) => ({
  width,
  frames: frames.map((rgba, ordinal) => ({ ordinal, rgba })),
});
const hero = frameSet(cgaReferenceFrames(0).slice(0, 3));
// The hero's later frames, mirrored: identical statistics, another layout.
const shot = (changes: readonly CgaDegradation[]) =>
  frameSet(
    cgaDegradeAll(cgaMirror(cgaReferenceFrames(0).slice(3, 6)), changes),
  );
const predicted = (
  set: ReturnType<typeof frameSet>,
  effects: Parameters<typeof applyColorEffects>[0],
) =>
  measureShotTone({
    width,
    frames: set.frames.map((frame) => ({
      ...frame,
      rgba: applyColorEffects(effects, frame.rgba),
    })),
  });

/** The design's residual: median luma 0.01, neutral 1 %, saturation 2 %. */
function expectMatched(after: ShotTone, target: ShotTone) {
  expect(Math.abs(after.luma[1] - target.luma[1])).toBeLessThanOrEqual(0.01);
  after.neutral!.forEach((value, i) =>
    expect(Math.abs(Math.log(value / target.neutral![i]!))).toBeLessThan(0.01),
  );
  expect(Math.abs(Math.log(after.saturation / target.saturation))).toBeLessThan(
    0.02,
  );
}

describe("T4 hero-shot tone matching", () => {
  const heroTone = measureShotTone(hero);

  it("matches a shot with a known exposure, cast and saturation difference", () => {
    const degraded = shot([
      { kind: "exposure", stops: -0.35 },
      { kind: "white-balance", temperature: 12, tint: 4 },
      { kind: "saturation", scale: 0.88 },
    ]);
    const before = measureShotTone(degraded);
    expect(Math.abs(before.luma[1] - heroTone.luma[1])).toBeGreaterThan(0.03);
    const solution = solveShotMatch(degraded, heroTone);
    expect(solution.effects).toHaveLength(1);
    expect(solution.effects[0]).toMatchObject({
      id: "auto-shot-match",
      effect: "grade.cdl",
    });
    expect(solution.match.outside).toEqual([]);
    expectMatched(predicted(degraded, solution.effects), heroTone);
  });

  it("leaves a shot that already matches unchanged", () => {
    const same = shot([]);
    const solution = solveShotMatch(same, heroTone);
    expect(solution.effects).toEqual([]);
    expect(solution.decisions.every(({ applied }) => !applied)).toBe(true);
  });

  it("reports a shot outside the luma bound and leaves its luma at source", () => {
    // A high-key shot: far brighter than the hero, beyond the ±0.12 bound.
    const bright = shot([
      { kind: "exposure", stops: 0.85 },
      { kind: "white-balance", temperature: 10, tint: 0 },
    ]);
    const before = measureShotTone(bright);
    expect(before.luma[1] - heroTone.luma[1]).toBeGreaterThan(
      SHOT_MATCH_LIMITS.luma,
    );
    const solution = solveShotMatch(bright, heroTone);
    expect(solution.match.outside).toEqual(["luma"]);
    expect(solution.match.matched).toContain("neutral");
    const after = predicted(bright, solution.effects);
    // Luma is not forced toward the hero; the cast still moves toward it.
    after.luma.forEach((value, i) =>
      expect(Math.abs(value - before.luma[i]!)).toBeLessThan(0.01),
    );
    const castError = (tone: ShotTone) =>
      Math.max(
        ...tone.neutral!.map((value, i) =>
          Math.abs(Math.log(value / heroTone.neutral![i]!)),
        ),
      );
    expect(castError(after)).toBeLessThan(castError(before) / 2);
    expect(
      solution.decisions.find((d) => d.correction === "exposure"),
    ).toMatchObject({
      applied: false,
      reason: expect.stringContaining("outside the match bound"),
    });
  });

  it("scales the correction toward identity with the strength", () => {
    const degraded = shot([{ kind: "exposure", stops: -0.35 }]);
    const full = solveShotMatch(degraded, heroTone);
    const half = solveShotMatch(degraded, heroTone, { strength: 0.5 });
    const none = solveShotMatch(degraded, heroTone, { strength: 0 });
    expect(none.effects).toEqual([]);
    const before = measureShotTone(degraded).luma[1];
    const fullMove = predicted(degraded, full.effects).luma[1] - before;
    const halfMove = predicted(degraded, half.effects).luma[1] - before;
    expect(halfMove).toBeGreaterThan(fullMove * 0.3);
    expect(halfMove).toBeLessThan(fullMove * 0.7);
  });

  it("bounds each neutral ratio at exactly ±10 % of the hero's", () => {
    // PR #100 review: a log difference admitted +10.5 % and refused −9.6 %.
    const same = shot([]);
    const tone = measureShotTone(same);
    const heroAt = (ratio: number): ShotTone => ({
      ...tone,
      neutral: [tone.neutral![0] / ratio, tone.neutral![1]],
    });
    expect(solveShotMatch(same, heroAt(1.103)).match.outside).toEqual([
      "neutral",
    ]);
    expect(solveShotMatch(same, heroAt(0.904)).match.outside).toEqual([]);
    expect(solveShotMatch(same, heroAt(0.904)).match.matched).toContain(
      "neutral",
    );
  });

  it("does not trust neutral balance without enough near-neutral pixels", () => {
    const colorful: Uint8Array[] = cgaReferenceFrames(0)
      .slice(0, 2)
      .map((frame) => {
        const out = new Uint8Array(frame);
        for (let i = 0; i < out.length; i += 4) {
          out[i] = 200;
          out[i + 1] = 40;
          out[i + 2] = 60;
        }
        return out;
      });
    expect(measureShotTone(frameSet(colorful)).neutral).toBeNull();
  });
});
