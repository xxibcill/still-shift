/** CGA2 A5: hold the A4 solver's static corrections on detected shot ranges. */
import {
  COMPOSITION_LIMITS,
  type CompositionLayer,
} from "@still-shift/scene-contract";
import { passageError } from "@still-shift/renderer-core";
import { encodedLuma, type Region } from "@still-shift/color-science";
import {
  colorSampleOrdinals,
  type ColorFrame,
} from "./composition-color-frames.ts";
import { paramsWithDefaults } from "./composition-color-engine.ts";
import {
  CLIPPED_BYTE,
  CRUSHED_BYTE,
  measureColorFrames,
} from "./composition-color-measure.ts";
import { roundTo } from "./composition-color-round.ts";
import {
  applyColorEffects,
  AUTO_COLOR_STAGE_IDS,
  type ColorCorrectionEffect,
  type ColorSolution,
} from "./composition-color-solve.ts";
import type { ColorShot } from "./composition-color-shots.ts";

type Chroma = [redMinusGreen: number, blueMinusGreen: number];
type ShotFrame = { frame: number; luma: number; neutral: Chroma | null };
type ShotMeasurement = { before: ShotFrame[]; after: ShotFrame[] };

export const TEMPORAL_COLOR_LIMITS = {
  cutLuma: 0.03,
  cutNeutral: 4 / 255,
  neutralDrift: 3 / 255,
} as const;

type TemporalColorIssue = {
  kind: keyof typeof TEMPORAL_COLOR_LIMITS;
  frame: number;
  before: number;
  after: number;
  limit: number;
};

export type TemporalColorRejection = {
  strengthScale: number;
  issues: TemporalColorIssue[];
};

/**
 * Full-resolution samples a per-shot run may decode unless `--frames` asks
 * for more: about 0.8 GB of RGBA at 1080p, before the predicted copies.
 */
export const TEMPORAL_COLOR_SAMPLE_CEILING = 96;

/**
 * Divide the clip budget across shots, retaining endpoints and one interior
 * sample. Each shot needs up to three samples, so many (or falsely detected)
 * cuts can exceed `count`; past the larger of `count` and the ceiling this
 * fails before any frame is decoded.
 */
export function temporalSampleOrdinals(
  shots: readonly ColorShot[],
  count: number,
): number[] {
  const frameCount = shots.at(-1)![1];
  if (count >= frameCount) return colorSampleOrdinals(frameCount, count);
  const perShot = Math.max(3, Math.floor(count / shots.length));
  const ordinals = shots.flatMap(([start, end]) => {
    const length = end - start;
    if (length <= perShot)
      return colorSampleOrdinals(length, length).map((i) => start + i);
    return [
      start,
      ...colorSampleOrdinals(length - 2, perShot - 2).map((i) => start + 1 + i),
      end - 1,
    ];
  });
  const allowed = Math.max(count, TEMPORAL_COLOR_SAMPLE_CEILING);
  if (ordinals.length > allowed)
    passageError(
      "comp-auto-color-per-shot",
      `${shots.length} detected shots need ${ordinals.length} sampled frames, over the per-shot limit of ${allowed} (the larger of --frames and ${TEMPORAL_COLOR_SAMPLE_CEILING}). Pass --frames ${ordinals.length} to allow them, or grade shorter clips.`,
      { path: "per-shot" },
    );
  return ordinals;
}

export function groupColorShotFrames(
  shots: readonly ColorShot[],
  frames: readonly ColorFrame[],
): ColorFrame[][] {
  let offset = 0;
  return shots.map(([, end]) => {
    const start = offset;
    while (offset < frames.length && frames[offset]!.ordinal < end) offset++;
    return frames.slice(start, offset);
  });
}

/**
 * Measure the same coordinates on both sides of the comparison. Selecting
 * pixels from the look-only image keeps the correction from masking drift
 * by changing which pixels qualify as neutral.
 */
function neutralPair(
  before: ColorFrame,
  after: ColorFrame,
  region: Region | undefined,
): [Chroma | null, Chroma | null] {
  const { x, y, width, height } = region ?? {
    x: 0,
    y: 0,
    width: before.width,
    height: before.height,
  };
  const step = region ? 1 : 2;
  const source: Chroma = [0, 0],
    corrected: Chroma = [0, 0];
  let pixels = 0,
    eligible = 0;
  for (let row = y; row < y + height; row += step)
    for (let col = x; col < x + width; col += step) {
      const i = (row * before.width + col) * 4;
      const r = before.rgba[i]!,
        g = before.rgba[i + 1]!,
        b = before.rgba[i + 2]!;
      const luma = encodedLuma(r, g, b);
      const high = Math.max(r, g, b),
        low = Math.min(r, g, b);
      eligible++;
      const usable = region
        ? low > CRUSHED_BYTE &&
          high < CLIPPED_BYTE &&
          luma >= 0.05 &&
          luma <= 0.95
        : luma >= 0.15 && luma <= 0.95 && (high - low) / high < 0.2;
      if (!usable) continue;
      source[0] += r - g;
      source[1] += b - g;
      corrected[0] += after.rgba[i]! - after.rgba[i + 1]!;
      corrected[1] += after.rgba[i + 2]! - after.rgba[i + 1]!;
      pixels++;
    }
  if (!pixels || (!region && pixels / eligible < 0.05)) return [null, null];
  const mean = ([red, blue]: Chroma): Chroma => [
    red / pixels / 255,
    blue / pixels / 255,
  ];
  return [mean(source), mean(corrected)];
}

function shotColorPairs(
  before: readonly ColorFrame[],
  after: readonly ColorFrame[],
  region: Region | undefined,
): ShotMeasurement {
  const width = before[0]!.width;
  const lumaBefore = measureColorFrames({ frames: before, width }).frames;
  const lumaAfter = measureColorFrames({ frames: after, width }).frames;
  const source: ShotFrame[] = [],
    corrected: ShotFrame[] = [];
  before.forEach((frame, i) => {
    const [a, b] = neutralPair(frame, after[i]!, region);
    source.push({
      frame: frame.ordinal,
      luma: lumaBefore[i]!.medianLuma,
      neutral: a,
    });
    corrected.push({
      frame: frame.ordinal,
      luma: lumaAfter[i]!.medianLuma,
      neutral: b,
    });
  });
  return { before: source, after: corrected };
}

const chromaDistance = (a: Chroma, b: Chroma) =>
  Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));

function neutralDrift(frames: readonly ShotFrame[]): number {
  const points = frames.flatMap(({ neutral }) => (neutral ? [neutral] : []));
  if (points.length < 2) return 0;
  const spread = (channel: 0 | 1) => {
    const values = points.map((point) => point[channel]);
    return Math.max(...values) - Math.min(...values);
  };
  return Math.max(spread(0), spread(1));
}

function temporalIssues(
  shots: readonly ShotMeasurement[],
): TemporalColorIssue[] {
  const issues: TemporalColorIssue[] = [];
  const check = (
    kind: TemporalColorIssue["kind"],
    frame: number,
    before: number,
    after: number,
  ) => {
    const limit = before + TEMPORAL_COLOR_LIMITS[kind];
    if (after > limit + 1e-9)
      issues.push({
        kind,
        frame,
        before: roundTo(before, 6),
        after: roundTo(after, 6),
        limit: roundTo(limit, 6),
      });
  };
  shots.forEach(({ before, after }, i) => {
    const start = before[0]!,
      correctedStart = after[0]!;
    check(
      "neutralDrift",
      start.frame,
      neutralDrift(before),
      neutralDrift(after),
    );
    if (i === 0) return;
    const prev = shots[i - 1]!.before.at(-1)!;
    const correctedPrev = shots[i - 1]!.after.at(-1)!;
    check(
      "cutLuma",
      start.frame,
      Math.abs(start.luma - prev.luma),
      Math.abs(correctedStart.luma - correctedPrev.luma),
    );
    if (
      start.neutral &&
      prev.neutral &&
      correctedStart.neutral &&
      correctedPrev.neutral
    )
      check(
        "cutNeutral",
        start.frame,
        chromaDistance(start.neutral, prev.neutral),
        chromaDistance(correctedStart.neutral, correctedPrev.neutral),
      );
  });
  return issues;
}

function predict(
  frames: readonly ColorFrame[],
  effects: readonly ColorCorrectionEffect[],
) {
  return effects.length
    ? frames.map((frame) => ({
        ...frame,
        rgba: applyColorEffects(effects, frame.rgba),
      }))
    : frames;
}

/** Re-run A4 at each trial strength so its tone and clipping checks still apply. */
export function solveTemporalColor(
  shots: readonly ColorFrame[][],
  prefix: readonly ColorCorrectionEffect[],
  options: {
    region?: Region | undefined;
    signal?: AbortSignal | undefined;
    solve: (frames: readonly ColorFrame[], scale: number) => ColorSolution;
  },
) {
  const rejected: TemporalColorRejection[] = [];
  const solve = (strengthScale: number) =>
    shots.map((frames) => {
      options.signal?.throwIfAborted();
      return options.solve(frames, strengthScale);
    });
  for (const strengthScale of [1, 0.5, 0.25]) {
    const solutions = solve(strengthScale);
    if (solutions.every(({ effects }) => !effects.length))
      return { solutions, strengthScale, rejected };
    const measurements = shots.map((frames, i) => {
      options.signal?.throwIfAborted();
      return shotColorPairs(
        predict(frames, prefix),
        predict(frames, [...prefix, ...solutions[i]!.effects]),
        options.region,
      );
    });
    const issues = temporalIssues(measurements);
    if (!issues.length) return { solutions, strengthScale, rejected };
    rejected.push({ strengthScale, issues });
  }
  const solutions = solve(0).map((solution) => ({
    ...solution,
    decisions: solution.decisions.map((decision) =>
      decision.applied
        ? {
            correction: decision.correction,
            applied: false,
            reason: "adaptive correction disabled by the temporal safeguards",
          }
        : decision,
    ),
  }));
  return { solutions, strengthScale: 0, rejected };
}

type EffectInstance = NonNullable<CompositionLayer["effects"]>[number];
type Param = ColorCorrectionEffect["params"][string];

function parameterTrack(starts: readonly number[], values: readonly Param[]) {
  const keys = [];
  let previous: string | undefined;
  for (const [i, value] of values.entries()) {
    const encoded = JSON.stringify(value);
    if (encoded === previous) continue;
    keys.push({ frame: starts[i]!, value, interpolation: "hold" });
    previous = encoded;
  }
  if (keys.length > COMPOSITION_LIMITS.maxKeys)
    passageError(
      "comp-auto-color-per-shot",
      "Per-shot correction exceeds the composition key limit. Grade shorter clips.",
      { path: "per-shot" },
    );
  return keys.length === 1 ? keys[0]!.value : { keys };
}

/** Operators share a held track only with the same type and curve point counts. */
function topology(effect: ColorCorrectionEffect): string {
  return JSON.stringify([
    effect.effect,
    Object.entries(effect.params)
      .filter(([, value]) => Array.isArray(value))
      .map(([name, value]) => [name, (value as number[][]).length]),
  ]);
}

type ShotEffectGroup = {
  example: ColorCorrectionEffect;
  byShot: Map<number, ColorCorrectionEffect>;
};

/** Different operator types or curve point counts use separate tracks with
 * identity values elsewhere, preserving the exact active spline and its
 * editable points.
 * Missing scalar operators use registry defaults. A neutral skin key leaves
 * the following segment unkeyed.
 */
export function temporalColorTracks(
  shots: readonly ColorShot[],
  solutions: readonly Pick<ColorSolution, "effects">[],
): EffectInstance[] {
  const starts = shots.map(([start]) => start);
  const stages = new Map(
    Object.values(AUTO_COLOR_STAGE_IDS).map((id) => [
      id,
      new Map<string, ShotEffectGroup>(),
    ]),
  );
  for (const [index, { effects }] of solutions.entries())
    for (const effect of effects) {
      const stage = stages.get(effect.id);
      if (!stage) throw Error(`No temporal color stage for ${effect.id}`);
      const shape = topology(effect);
      const group = stage.get(shape) ?? {
        example: effect,
        byShot: new Map<number, ColorCorrectionEffect>(),
      };
      group.byShot.set(index, effect);
      stage.set(shape, group);
    }

  return [...stages].flatMap(([id, stage]) =>
    [...stage.values()].map(({ example, byShot }, variant) => {
      const defaults = paramsWithDefaults({ ...example, params: {} });
      const names = new Map(
        [...byShot.values()].flatMap((effect) => Object.entries(effect.params)),
      );
      const params = Object.fromEntries(
        [...names].map(([name, value]) => {
          const neutral = Array.isArray(value)
            ? value.map(([x]) => [x!, x!])
            : defaults[name]!;
          return [
            name,
            parameterTrack(
              starts,
              shots.map((_, i) => byShot.get(i)?.params[name] ?? neutral),
            ),
          ];
        }),
      );
      return {
        id: stage.size === 1 ? id : `${id}-${variant + 1}`,
        effect: example.effect,
        // A skin key's matte binding is the same in every shot.
        ...(example.inputs ? { inputs: example.inputs } : {}),
        params,
      };
    }),
  );
}
