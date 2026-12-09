/**
 * CGT T4: match a shot's overall tone to a chosen hero shot with one ASC CDL
 * (`grade.cdl`): luma percentiles, neutral balance and colour strength. Each
 * dimension is matched only inside its bound; a shot from a deliberately
 * different setting keeps that dimension at source and is reported.
 */
import { roundTo } from "./composition-color-round.ts";
import {
  measureColorFrames,
  type ColorFrameSet,
  type ColorStatistics,
} from "./composition-color-measure.ts";
import {
  applyColorEffects,
  AUTO_COLOR_STAGE_IDS,
  COLOR_SOLVER_2_VERSION,
  COLOR_SOLVER_LIMITS,
  type ColorCorrectionEffect,
  type ColorSolution,
  type ColorSolveDecision,
} from "./composition-color-solve.ts";

export const SHOT_MATCH_VERSION = "still-shift-shot-match-1";

/** The T4 design's bounds, dead bands and parameter limits. */
export const SHOT_MATCH_LIMITS = {
  /**
   * Median luma within this of the hero's. Only the median is matched: the
   * 5th and 95th percentiles follow what is in frame (dark shoes, a bright
   * window), so on LST121 they put room shots outside any useful bound.
   */
  luma: 0.12,
  /** Each neutral ratio (R/G, B/G of the linear mean) within ±10 %. */
  neutral: 0.1,
  /** Mean HSV saturation ratio range. */
  saturation: [0.8, 1.25] as const,
  /** Smaller differences are left alone. */
  deadBand: { luma: 0.004, neutral: 0.005, saturation: 0.01 },
  /** Near-neutral pixel share needed to trust the neutral balance. */
  neutralFraction: COLOR_SOLVER_LIMITS.neutralFraction,
  slope: [0.5, 2] as const,
  power: [0.6, 1.6] as const,
  cdlSaturation: [0.7, 1.4] as const,
  /** Fit iterations on the exact prediction. */
  iterations: 12,
} as const;

export type ShotMatchDimension = "luma" | "neutral" | "saturation";

/** What T4 matches, measured on straight encoded RGBA8 frames. */
export type ShotTone = {
  /** Encoded luma 5th, 50th and 95th percentiles. */
  luma: [number, number, number];
  /** R/G and B/G of the near-neutral pixels' linear mean; null when untrusted. */
  neutral: [number, number] | null;
  /** Mean HSV saturation. */
  saturation: number;
};

const L = SHOT_MATCH_LIMITS;
/** BT.709 luma weights, as CDL saturation uses. */
const LUMA_WEIGHTS = [0.2126, 0.7152, 0.0722] as const;
const clamp = (value: number, [min, max]: readonly [number, number]) =>
  Math.max(min, Math.min(max, value));
const round = (value: number, digits = 6) => roundTo(value, digits);

export function shotTone(stats: ColorStatistics): ShotTone {
  const [r, g, b] = stats.neutral.linearMean;
  return {
    luma: [stats.luma.p05, stats.luma.p50, stats.luma.p95],
    neutral:
      stats.neutral.fraction >= L.neutralFraction && g! > 0
        ? [r! / g!, b! / g!]
        : null,
    saturation: stats.saturation.mean,
  };
}

/** Every pixel (step 1): solver frames are already reduced. */
export const measureShotTone = (set: ColorFrameSet): ShotTone =>
  shotTone(measureColorFrames(set, { step: 1 }));

type Cdl = {
  slope: [number, number, number];
  power: number;
  saturation: number;
};
const IDENTITY: Cdl = { slope: [1, 1, 1], power: 1, saturation: 1 };

function cdlEffect(cdl: Cdl): ColorCorrectionEffect[] {
  const params: Record<string, number> = {};
  (["R", "G", "B"] as const).forEach((channel, i) => {
    const slope = round(cdl.slope[i]!);
    if (slope !== 1) params[`slope${channel}`] = slope;
    if (round(cdl.power) !== 1) params[`power${channel}`] = round(cdl.power);
  });
  if (round(cdl.saturation) !== 1) params.saturation = round(cdl.saturation);
  return Object.keys(params).length
    ? [{ id: AUTO_COLOR_STAGE_IDS.shotMatch, effect: "grade.cdl", params }]
    : [];
}

/**
 * Move a CDL toward identity (geometric: every parameter is a factor), each
 * part by its dimension's scale: slopes carry neutral, power luma, and the
 * CDL saturation saturation.
 */
const scaleCdl = (
  cdl: Cdl,
  s: number,
  dimensions: Record<ShotMatchDimension, number>,
): Cdl => ({
  slope: cdl.slope.map(
    (value) => value ** (s * dimensions.neutral),
  ) as Cdl["slope"],
  power: cdl.power ** (s * dimensions.luma),
  saturation: cdl.saturation ** (s * dimensions.saturation),
});

type Differences = {
  luma: number;
  neutral: number | null;
  saturation: number;
};
function differences(shot: ShotTone, hero: ShotTone): Differences {
  return {
    luma: Math.abs(shot.luma[1] - hero.luma[1]),
    neutral:
      shot.neutral && hero.neutral
        ? Math.max(
            ...shot.neutral.map((value, i) =>
              // The shot's ratio relative to the hero's, so the bound is
              // exactly ±10 % (a log difference admitted +10.5 % / −9.5 %).
              Math.abs(value / hero.neutral![i]! - 1),
            ),
          )
        : null,
    saturation:
      shot.saturation > 0 && hero.saturation > 0
        ? hero.saturation / shot.saturation
        : 1,
  };
}

const describeTone = (tone: ShotTone) =>
  `luma ${tone.luma.map((v) => round(v, 3)).join("/")}, neutral ${
    tone.neutral ? tone.neutral.map((v) => round(v, 3)).join("/") : "untrusted"
  }, saturation ${round(tone.saturation, 3)}`;

export type ShotMatchDetail = {
  /** Dimensions outside their bound: left at source, not forced to match. */
  outside: ShotMatchDimension[];
  matched: ShotMatchDimension[];
  before: ShotTone;
  hero: ShotTone;
  predicted: ShotTone;
};

/**
 * Fit the CDL on the exact prediction: the median luma through the power,
 * the neutral ratios through the slopes (luma-weighted gain held at 1),
 * colour strength through the CDL saturation. Contrast is not matched.
 * Dimensions outside the bound or inside the dead band are not fitted.
 * `dimensions` scales each one 0–1 (the `--exposure`, `--white-balance` and
 * `--saturation` settings); 0 turns it off.
 */
export function solveShotMatch(
  set: ColorFrameSet,
  hero: ShotTone,
  options: {
    prefix?: readonly ColorCorrectionEffect[];
    strength?: number;
    dimensions?: Partial<Record<ShotMatchDimension, number>> | undefined;
  } = {},
): ColorSolution & { match: ShotMatchDetail } {
  const prefix = options.prefix ?? [];
  const unit = (value: number | undefined) =>
    Math.max(0, Math.min(1, value ?? 1));
  const strength = unit(options.strength);
  const dimensions: Record<ShotMatchDimension, number> = {
    luma: unit(options.dimensions?.luma),
    neutral: unit(options.dimensions?.neutral),
    saturation: unit(options.dimensions?.saturation),
  };
  const decisions: ColorSolveDecision[] = [];
  const settingOf = {
    luma: "--exposure",
    neutral: "--white-balance",
    saturation: "--saturation",
  } as const;
  const turnedOff = (
    dimension: ShotMatchDimension,
    correction: ColorSolveDecision["correction"],
  ): ColorSolveDecision => ({
    correction,
    applied: false,
    reason: `${dimension} not matched: turned off by ${settingOf[dimension]}`,
  });
  const measureWith = (effects: readonly ColorCorrectionEffect[]) =>
    measureColorFrames(
      {
        width: set.width,
        frames: set.frames.map((frame) => ({
          ordinal: frame.ordinal,
          rgba: applyColorEffects([...prefix, ...effects], frame.rgba),
        })),
      },
      { step: 1 },
    );
  const sourceStats = measureWith([]);
  const source = shotTone(sourceStats);
  const diff = differences(source, hero);
  const outside: ShotMatchDimension[] = [];
  const active = { luma: false, neutral: false, saturation: false };

  if (!dimensions.luma) decisions.push(turnedOff("luma", "exposure"));
  else if (diff.luma > L.luma) {
    outside.push("luma");
    decisions.push({
      correction: "exposure",
      applied: false,
      reason: `outside the match bound: median luma ${round(source.luma[1], 3)} against the hero's ${round(hero.luma[1], 3)} (bound ±${L.luma}); left at source`,
    });
  } else if (diff.luma < L.deadBand.luma)
    decisions.push({
      correction: "exposure",
      applied: false,
      reason: `median luma within ${L.deadBand.luma} of the hero's`,
    });
  else active.luma = true;

  if (!dimensions.neutral) decisions.push(turnedOff("neutral", "whiteBalance"));
  else if (diff.neutral === null)
    decisions.push({
      correction: "whiteBalance",
      applied: false,
      reason: `neutral balance not trusted (under ${L.neutralFraction * 100}% near-neutral pixels in this shot or the hero)`,
    });
  else if (diff.neutral > L.neutral) {
    outside.push("neutral");
    decisions.push({
      correction: "whiteBalance",
      applied: false,
      reason: `outside the match bound: neutral R/G, B/G ${source.neutral!.map((v) => round(v, 3)).join("/")} against the hero's ${hero.neutral!.map((v) => round(v, 3)).join("/")} (bound ±${L.neutral * 100}%); left at source`,
    });
  } else if (diff.neutral < L.deadBand.neutral)
    decisions.push({
      correction: "whiteBalance",
      applied: false,
      reason: `neutral balance within ${L.deadBand.neutral * 100}% of the hero's`,
    });
  else active.neutral = true;

  if (!dimensions.saturation)
    decisions.push(turnedOff("saturation", "saturation"));
  else if (
    diff.saturation < L.saturation[0] ||
    diff.saturation > L.saturation[1]
  ) {
    outside.push("saturation");
    decisions.push({
      correction: "saturation",
      applied: false,
      reason: `outside the match bound: saturation ${round(source.saturation, 3)} against the hero's ${round(hero.saturation, 3)} (ratio bound ${L.saturation.join("–")}); left at source`,
    });
  } else if (Math.abs(Math.log(diff.saturation)) < L.deadBand.saturation)
    decisions.push({
      correction: "saturation",
      applied: false,
      reason: `saturation within ${L.deadBand.saturation * 100}% of the hero's`,
    });
  else active.saturation = true;

  // Fit on the exact prediction.
  let cdl: Cdl = { ...IDENTITY, slope: [...IDENTITY.slope] };
  for (
    let i = 0;
    i < L.iterations && Object.values(active).some(Boolean);
    i++
  ) {
    const current = shotTone(measureWith(cdlEffect(cdl)));
    if (active.neutral && current.neutral) {
      // Linear ratio r ≈ encoded ratio^2.2, so an encoded slope moves it by ^2.2.
      const [r, b] = current.neutral.map((value, c) =>
        Math.exp(Math.log(hero.neutral![c]! / value) / 2.2),
      );
      // Green compensates so the luma-weighted gain stays 1: the balance
      // moves colour, not brightness (which may be left at source).
      const [wr, wg, wb] = LUMA_WEIGHTS;
      const g = (1 - wr * r! - wb * b!) / wg;
      cdl.slope = [cdl.slope[0] * r!, cdl.slope[1] * g, cdl.slope[2] * b!];
    }
    if (active.luma) {
      // Power moves the median and keeps black and white: an exposure
      // match that cannot clip. The slopes' luma-weighted gain stays 1.
      const median = current.luma[1],
        target = hero.luma[1];
      if (median > 1e-3 && median < 1 && target > 1e-3 && target < 1)
        cdl.power *= Math.log(target) / Math.log(median);
    }
    if (active.saturation && current.saturation > 0)
      cdl.saturation *= hero.saturation / current.saturation;
    cdl = {
      slope: cdl.slope.map((v) => clamp(v, L.slope)) as Cdl["slope"],
      power: clamp(cdl.power, L.power),
      saturation: clamp(cdl.saturation, L.cdlSaturation),
    };
  }

  // Added clipping beyond A4's budget scales the whole match back.
  let scale = strength;
  let effects = cdlEffect(scaleCdl(cdl, scale, dimensions));
  let predictedStats = measureWith(effects);
  const budget = COLOR_SOLVER_LIMITS.clippedBudget;
  for (
    let attempt = 0;
    effects.length &&
    predictedStats.clippedFraction - sourceStats.clippedFraction > budget;
    attempt++
  ) {
    const added = predictedStats.clippedFraction - sourceStats.clippedFraction;
    if (attempt >= 4) {
      decisions.push({
        correction: "clipping",
        applied: false,
        reason: `still ${round(added * 100, 2)}% added clipped pixels after scaling the match to ×${round(scale, 3)}; over the ${budget * 100}% budget`,
        values: { addedClipped: round(added), scale: round(scale, 4) },
      });
      break;
    }
    decisions.push({
      correction: "clipping",
      applied: true,
      reason: `the match added ${round(added * 100, 2)}% clipped pixels (budget ${budget * 100}%); scaled ×0.75`,
    });
    scale *= 0.75;
    effects = cdlEffect(scaleCdl(cdl, scale, dimensions));
    predictedStats = measureWith(effects);
  }
  const predicted = shotTone(predictedStats);
  const applied = effects.length > 0;
  const matched = (Object.keys(active) as ShotMatchDimension[]).filter(
    (dimension) => active[dimension] && applied,
  );
  const correctionOf = {
    luma: "exposure",
    neutral: "whiteBalance",
    saturation: "saturation",
  } as const;
  for (const dimension of Object.keys(active) as ShotMatchDimension[])
    if (active[dimension])
      decisions.push({
        correction: correctionOf[dimension],
        applied,
        reason: applied
          ? `${dimension} matched to the hero shot at ×${round(scale * dimensions[dimension], 3)}: ${describeTone(source)} → ${describeTone(predicted)} (hero ${describeTone(hero)})`
          : `${dimension}: the match was scaled to nothing`,
      });
  const order = ["exposure", "whiteBalance", "saturation", "clipping"];
  decisions.sort(
    (a, b) => order.indexOf(a.correction) - order.indexOf(b.correction),
  );
  return {
    version: COLOR_SOLVER_2_VERSION,
    strength,
    effects,
    decisions,
    predicted: predictedStats,
    match: { outside, matched, before: source, hero, predicted },
  };
}
