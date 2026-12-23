/**
 * CGA one-command correction: probe a clip, measure it through the media
 * path, apply a fitted look and/or the adaptive solver as ordinary effects on
 * a video layer, keep the source audio, render, and report before/after.
 */
import { ffmpegBytes } from "./composition-color-ffmpeg.ts";
import { roundTo } from "./composition-color-round.ts";
import { access, link, mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  deltaAb,
  loadSkinReference,
  meanCoreLab,
  pinSkinMatte,
  readSkinMatte,
  skinCore,
  skinMatchKey,
  solveSkinShot,
  writeFeatheredSkinMatte,
  SKIN_MATCH_KEY_ID,
  SKIN_MATCH_VERSION,
  SKIN_MATTE_ID,
  type Lab,
  type SkinShotDetail,
} from "./composition-color-skin.ts";
import { AUTO_MATTE, writeSkinMatte } from "./composition-color-matte.ts";
import {
  MatteModelSchema,
  MatteShotSchema,
  type PreparedMatteResult,
} from "../../scene-contract/src/matte-worker.ts";
import {
  CompositionSchema,
  EffectInstanceSchema,
  type Composition,
  type CompositionAsset,
  type CompositionLayer,
} from "@still-shift/scene-contract";
import type { CompositionBackend } from "@still-shift/renderer-core";
import type { Region } from "@still-shift/color-science";
import { runProcess } from "@still-shift/execution-runtime/subprocess";
import { passageError } from "../../renderer-core/src/passage-diagnostics.ts";
import { compositionMediaChecksum } from "./composition-media-probe.ts";
import { probeCompositionVideo } from "./composition-media-probe.ts";
import { renderComposition } from "./composition-render.ts";
import {
  colorSampleOrdinals,
  openColorClip,
  readColorFrames,
  type ColorClip,
  type ColorFrame,
  type ColorFrameOptions,
} from "./composition-color-frames.ts";
import {
  COLOR_STATISTICS_VERSION,
  ColorStatisticsSchema,
  measureColorFrames,
  type ColorStatistics,
} from "./composition-color-measure.ts";
import {
  COLOR_SCOPES_VERSION,
  ColorScopesMeasurementSchema,
  colorGradeDiffImages,
  measureColorScopeFrames,
  type ColorScopesMeasurement,
} from "./composition-color-scopes.ts";
import {
  colorLookEffect,
  readColorCodeValueFrames,
} from "./composition-color-look.ts";
import {
  colorLookApplyEffects,
  colorLookLegacyParams,
  loadedColorLook,
  type ColorLookInput,
  type LoadedColorLook,
} from "./composition-color-look2.ts";
import {
  COLOR_ENGINES,
  DEFAULT_COLOR_ENGINE,
  type ColorEngine,
  type WhiteBalanceModel,
} from "./composition-color-engine.ts";
import {
  assertNeutralRegion,
  sampleNeutralRegion,
} from "./composition-color-neutral.ts";
import {
  applyColorEffects,
  colorSolverFrames,
  COLOR_SOLVER_2_VERSION,
  colorSolverVersion,
  solveColorCorrection,
  type ColorCorrectionEffect,
  type ColorSolution,
  type ColorSolveDecision,
  type ColorSolveSettings,
} from "./composition-color-solve.ts";

import {
  colorLumaProxies,
  detectAdaptiveColorShots,
  type ColorShot,
} from "./composition-color-shots.ts";
import {
  groupColorShotFrames,
  solveTemporalColor,
  temporalColorTracks,
  temporalSampleOrdinals,
  type TemporalColorRejection,
} from "./composition-color-temporal.ts";
import {
  measureShotTone,
  SHOT_MATCH_VERSION,
  solveShotMatch,
  type ShotMatchDetail,
  type ShotMatchDimension,
  type ShotTone,
} from "./composition-color-match.ts";

/** CGA's report, unchanged: `--engine legacy` without `--scopes`. */
export const AUTO_COLOR_REPORT_VERSION = "still-shift-auto-color-report-1";
/**
 * CGA2 A2: report 1 plus `engine`, `solver` and `scopes` (the CG3 scope
 * measurement before and predicted after). Every `--engine grade` report,
 * and a legacy report when `scopes` is asked for.
 */
export const AUTO_COLOR_REPORT_2_VERSION = "still-shift-auto-color-report-2";
/** Default look strength, chosen by the owner from a 50–75% ladder. */
export const AUTO_COLOR_LOOK_STRENGTH = 0.6;
const round = (value: number, digits = 4) => roundTo(value, digits);

export type AutoColorRequest = ColorFrameOptions & {
  input: string;
  /** Rendered MP4. Optional when only `writeComposition` is requested. */
  output?: string | undefined;
  /**
   * A look-1 or look-2 document (look 2 other than one mixer needs `grade`),
   * loaded with its LUT assets (`loadColorLook`) when it has any.
   */
  look?: ColorLookInput | undefined;
  /** Scales the adaptive corrections, 0–1 (default 1). */
  strength?: number | undefined;
  /** Scales the look, 0–1 (default 0.6; the learned look at 1 is strong). */
  lookStrength?: number | undefined;
  /** Adaptive corrections; defaults on without a look and off with one. */
  adaptive?: boolean | undefined;
  /** Per correction: true/false switches it, a 0–1 number scales it. */
  toggles?: ColorSolveSettings | undefined;
  /**
   * CGA2: `legacy` writes CGA's 8-bit `color.*` effects (solver 1), `grade`
   * the default float `grade.*` run (solver 2).
   */
  engine?: ColorEngine | undefined;
  /** Opt-in highlight roll-off for adaptive corrections with the grade engine. */
  protectHighlights?: boolean | undefined;
  whiteBalanceModel?: WhiteBalanceModel | undefined;
  /** Source-pixel rectangle containing a known neutral. Defaults to Bradford when supplied. */
  neutralRegion?: Region | undefined;
  lumaContrast?: boolean | undefined;
  zoneExposure?: boolean | undefined;
  /** Apply one held adaptive grade per detected hard-cut range. */
  perShot?: boolean | undefined;
  /**
   * CGT T4: match every detected shot's overall tone to the shot containing
   * this source frame (0-based), with one held `grade.cdl` per shot. Needs
   * `perShot`; replaces the adaptive solve.
   */
  matchFrame?: number | undefined;
  /**
   * CGT T4 skin matching: the skin matte frames, one per source frame
   * (a pattern with one `%0Nd`, frame 0 first), made on this input. With
   * `skinReference` and `skinReferenceMatte`; needs `perShot`. `auto` makes
   * it with the local matte worker (CGT T5).
   */
  skinMatte?: string | undefined;
  /** The reference still of the presenter (PNG or JPEG). */
  skinReference?: string | undefined;
  /** The reference still's skin mask (white skin), its size, or `auto`. */
  skinReferenceMatte?: string | undefined;
  /**
   * Legacy only: write report 2 with the scopes block (grade reports always
   * have it). Default false, so legacy reports stay report 1 byte for byte.
   */
  scopes?: boolean | undefined;
  /**
   * A folder for `comp grade diff`'s split still and contact sheet
   * (`<stem>.still.png`, `<stem>.sheet.png`); after is the rendered output,
   * or the exact prediction without `output`. Files must not exist.
   */
  diff?: string | undefined;
  /** Save the editable composition here (asset paths relative to it). */
  writeComposition?: string | undefined;
  /** Report path (default: beside the output or composition). */
  report?: string | undefined;
  /** Frames sampled for measurement and solving (default 12). */
  sampleFrames?: number | undefined;
  backend?: CompositionBackend | undefined;
  progress?: ((message: string) => void) | undefined;
};
const AutoColorAudioCheckSchema = z
  .object({
    /** Container audio stream durations (seconds), as players see them. */
    sourceDurationSeconds: z.number().nullable(),
    outputDurationSeconds: z.number().nullable(),
    /** Decoded 48 kHz samples; AAC output decodes with its frame padding. */
    sourceSamples: z.number().nonnegative(),
    outputSamples: z.number().nonnegative(),
    channels: z.number().int().positive(),
    /** RMS of (output − source) PCM over the common samples, dBFS. */
    differenceDb: z.number(),
    correlation: z.number(),
  })
  .strict();
export type AutoColorAudioCheck = z.infer<typeof AutoColorAudioCheckSchema>;

/** The CG3 scope measurement of the sampled frames, before and predicted. */
const AutoColorScopesSchema = z
  .object({
    schema: z.literal(COLOR_SCOPES_VERSION),
    before: ColorScopesMeasurementSchema,
    /** The exact Canvas prediction, as `predicted` statistics. */
    predicted: ColorScopesMeasurementSchema,
    change: z
      .object({
        /**
         * |predicted deviation| − |before deviation| from the skin line,
         * degrees: negative moves skin toward the line. Null without skin.
         */
        absoluteSkinDeviation: z.number().nullable(),
        chromaticFraction: z.number(),
      })
      .strict(),
  })
  .strict();
export type AutoColorScopes = z.infer<typeof AutoColorScopesSchema>;

const StaticColorEffectSchema = z
  .object({
    id: z.string(),
    effect: z.string(),
    params: z.record(z.string(), z.unknown()),
    assets: z.record(z.string(), z.string()).optional(),
    inputs: z.record(z.string(), z.string()).optional(),
  })
  .strict();

const ColorDecisionSchema = z
  .object({
    correction: z.enum([
      "exposure",
      "contrast",
      "saturation",
      "whiteBalance",
      "clipping",
    ]),
    applied: z.boolean(),
    reason: z.string(),
    values: z.record(z.string(), z.number()).optional(),
  })
  .strict();

const frameOrdinal = z.number().int().nonnegative();
const strengthScale = z.number().min(0).max(1);
const ShotToneSchema = z
  .object({
    luma: z.tuple([z.number(), z.number(), z.number()]),
    neutral: z.tuple([z.number(), z.number()]).nullable(),
    saturation: z.number(),
  })
  .strict();
const matchDimension = z.enum(["luma", "neutral", "saturation"]);
/** CGT T4: the hero shot and each shot's match. */
const ShotMatchReportSchema = z
  .object({
    version: z.literal(SHOT_MATCH_VERSION),
    heroFrame: frameOrdinal,
    heroShot: z.number().int().nonnegative(),
    shots: z.array(
      z
        .object({
          hero: z.boolean(),
          outside: z.array(matchDimension),
          matched: z.array(matchDimension),
          before: ShotToneSchema,
          target: ShotToneSchema,
          predicted: ShotToneSchema,
        })
        .strict(),
    ),
  })
  .strict();
type ShotMatchReport = z.infer<typeof ShotMatchReportSchema>;
const LabSchema = z.tuple([z.number(), z.number(), z.number()]);
const Sha256Schema = z.string().regex(/^sha256:[a-f0-9]{64}$/);
/** CGT T4 skin matching: the reference, the matte and each shot's result. */
const SkinMatchReportSchema = z
  .object({
    version: z.literal(SKIN_MATCH_VERSION),
    reference: z
      .object({
        sha256: Sha256Schema,
        maskSha256: Sha256Schema,
        width: z.number().int().positive(),
        height: z.number().int().positive(),
        corePixels: z.number().int().nonnegative(),
        /** Mean CIELAB of the mask's core; only a* and b* are matched. */
        lab: LabSchema,
      })
      .strict(),
    matte: z
      .object({
        manifest: z.string(),
        sha256: Sha256Schema,
        /** The derived sequence feathered shots read, when any. */
        feathered: z
          .object({
            manifest: z.string(),
            sha256: Sha256Schema,
            shots: z.array(z.number().int().nonnegative()).min(1),
          })
          .strict()
          .nullable(),
        /** CGT T5: how the matte worker made it, with `--skin-matte auto`. */
        worker: z
          .object({
            cacheKey: z.string(),
            pipelineVersion: z.string(),
            adapter: z.string(),
            models: z.array(MatteModelSchema).min(1),
            device: z.string(),
            reproducible: z.boolean(),
            /** A rejected shot's frames are black, so it reads as no-skin. */
            shots: z.array(MatteShotSchema).min(1),
          })
          .strict()
          .optional(),
      })
      .strict(),
    shots: z
      .array(
        z
          .object({
            status: z.enum([
              "matched",
              "outside",
              "clipped",
              "within-dead-band",
              "no-skin",
            ]),
            corePixels: z.number().int().nonnegative(),
            before: LabSchema.nullable(),
            /** Where the fit aimed: the reference a*b* (bounded), own L*. */
            target: LabSchema.nullable(),
            /** The exact prediction's core mean. */
            predicted: LabSchema.nullable(),
            distanceBefore: z.number().nullable(),
            distanceAfter: z.number().nullable(),
            correction: z.number().nonnegative(),
            clipScale: z.number().positive(),
            feathered: z.boolean(),
            slopes: z.tuple([z.number(), z.number(), z.number()]).nullable(),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();
type SkinMatchReport = z.infer<typeof SkinMatchReportSchema>;
const TemporalColorReportSchema = z
  .object({
    strengthScale,
    rejected: z.array(
      z
        .object({
          strengthScale,
          issues: z
            .array(
              z
                .object({
                  kind: z.enum(["cutLuma", "cutNeutral", "neutralDrift"]),
                  frame: frameOrdinal,
                  before: z.number().nonnegative(),
                  after: z.number().nonnegative(),
                  limit: z.number().nonnegative(),
                })
                .strict(),
            )
            .min(1),
        })
        .strict(),
    ),
    tracks: z.array(EffectInstanceSchema),
    shots: z
      .array(
        z
          .object({
            start: frameOrdinal,
            endExclusive: frameOrdinal,
            effects: z.array(StaticColorEffectSchema),
            decisions: z.array(ColorDecisionSchema),
          })
          .strict(),
      )
      .min(1),
    match: ShotMatchReportSchema.optional(),
    skin: SkinMatchReportSchema.optional(),
  })
  .strict();

type TemporalColorReport = Omit<
  z.infer<typeof TemporalColorReportSchema>,
  "shots" | "rejected" | "match" | "skin"
> & {
  match?: ShotMatchReport | undefined;
  skin?: SkinMatchReport | undefined;
  rejected: TemporalColorRejection[];
  shots: {
    start: number;
    endExclusive: number;
    effects: ColorCorrectionEffect[];
    decisions: ColorSolveDecision[];
  }[];
};

const reportFields = {
  statisticsVersion: z.literal(COLOR_STATISTICS_VERSION),
  input: z
    .object({
      name: z.string(),
      sha256: z.string(),
      frameCount: z.number().int().positive(),
      fps: z.number().positive(),
    })
    .strict(),
  look: z
    .object({
      sha256s: z.array(z.string()),
      strength: z.number().min(0).max(1),
    })
    .strict()
    .optional(),
  adaptive: z.boolean(),
  strength: z.number().min(0).max(1),
  effects: z.array(StaticColorEffectSchema),
  decisions: z.array(ColorDecisionSchema),
  sampledOrdinals: z.array(z.number().int().nonnegative()).min(1),
  before: ColorStatisticsSchema,
  /** Exact Canvas prediction on the sampled frames. */
  predicted: ColorStatisticsSchema,
  change: z
    .object({
      medianLuma: z.number(),
      meanLuma: z.number(),
      medianSaturation: z.number(),
      clippedFraction: z.number(),
      crushedFraction: z.number(),
    })
    .strict(),
  composition: z.string().optional(),
  output: z
    .object({
      name: z.string(),
      frameCount: z.number().int().positive(),
      durationSeconds: z.number().positive(),
      /** Output code values (the export tags sRGB-encoded pixels BT.709). */
      measured: ColorStatisticsSchema,
      /** Rendered vs predicted pixels on the sampled frames (codec loss). */
      predictedRms: z.number().nonnegative(),
      audio: AutoColorAudioCheckSchema.nullable(),
    })
    .strict()
    .optional(),
};
/**
 * The auto-color report (`<output>.auto-color.json`). Report 1 is CGA's
 * shape; report 2 adds the engine, the solver and the scopes block. Reports
 * are validated before they are written.
 */
export const AutoColorReportSchema = z.discriminatedUnion("schemaVersion", [
  z
    .object({
      schemaVersion: z.literal(AUTO_COLOR_REPORT_VERSION),
      ...reportFields,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(AUTO_COLOR_REPORT_2_VERSION),
      ...reportFields,
      engine: z.enum(COLOR_ENGINES),
      /** The solver, when one ran (`look apply` runs none). */
      solver: z.string().optional(),
      scopes: AutoColorScopesSchema,
      temporal: TemporalColorReportSchema.optional(),
    })
    .strict(),
]);
/**
 * The report's fields shared by both versions. The two members of
 * `AutoColorReport` follow `AutoColorReportSchema`'s two branches (checked
 * against the schema where the report is validated), so a report 1 cannot
 * carry `engine`, `solver` or `scopes`.
 */
type AutoColorReportFields = {
  statisticsVersion: typeof COLOR_STATISTICS_VERSION;
  input: { name: string; sha256: string; frameCount: number; fps: number };
  look?: { sha256s: string[]; strength: number } | undefined;
  adaptive: boolean;
  strength: number;
  /** Static stack. In a multi-shot report, the adaptive effects are in temporal.shots. */
  effects: ColorCorrectionEffect[];
  decisions: ColorSolveDecision[];
  sampledOrdinals: number[];
  before: ColorStatistics;
  /** Exact Canvas prediction on the sampled frames. */
  predicted: ColorStatistics;
  change: {
    medianLuma: number;
    meanLuma: number;
    medianSaturation: number;
    clippedFraction: number;
    crushedFraction: number;
  };
  composition?: string | undefined;
  output?:
    | {
        name: string;
        frameCount: number;
        durationSeconds: number;
        /** Output code values (the export tags sRGB-encoded pixels BT.709). */
        measured: ColorStatistics;
        /** Rendered vs predicted pixels on the sampled frames (codec loss). */
        predictedRms: number;
        audio: AutoColorAudioCheck | null;
      }
    | undefined;
};
export type AutoColorReport =
  /** Report 1: CGA's shape, unchanged. */
  | ({
      schemaVersion: typeof AUTO_COLOR_REPORT_VERSION;
      engine?: undefined;
      solver?: undefined;
      scopes?: undefined;
      temporal?: undefined;
    } & AutoColorReportFields)
  /** Report 2 (CGA2 A2): adds the engine, the solver and the scopes block. */
  | ({
      schemaVersion: typeof AUTO_COLOR_REPORT_2_VERSION;
      engine: ColorEngine;
      solver?: string | undefined;
      scopes: AutoColorScopes;
      temporal?: TemporalColorReport | undefined;
    } & AutoColorReportFields);

/** `--diff` file names for one clip: `<stem>.still.png`, `<stem>.sheet.png`. */
export function autoColorDiffPaths(directory: string, input: string) {
  const stem = basename(input, extname(input));
  return {
    still: join(resolve(directory), `${stem}.still.png`),
    sheet: join(resolve(directory), `${stem}.sheet.png`),
  };
}

function scopesChange(
  before: ColorScopesMeasurement,
  predicted: ColorScopesMeasurement,
): AutoColorScopes["change"] {
  const b = before.skin.deviation,
    p = predicted.skin.deviation;
  return {
    absoluteSkinDeviation:
      b === null || p === null ? null : round(Math.abs(p) - Math.abs(b), 3),
    chromaticFraction: round(
      predicted.hue.chromaticFraction - before.hue.chromaticFraction,
      6,
    ),
  };
}

type ClipAudio = { channels: 1 | 2; sampleCount: number; sha256: string };
const AudioStreams = z.object({
  streams: z.array(z.object({ channels: z.number().int() })),
});
/** One mono/stereo audio stream decoded at 48 kHz, as the audio decoder does. */
async function decodeAudio(
  path: string,
  channels: number,
  signal?: AbortSignal,
): Promise<Float32Array> {
  const bytes = await ffmpegBytes(
    [
      "-v",
      "error",
      "-nostdin",
      "-threads",
      "1",
      "-i",
      path,
      "-map",
      "0:a:0",
      "-vn",
      "-ar",
      "48000",
      "-ac",
      String(channels),
      "-codec:a",
      "pcm_f32le",
      "-f",
      "f32le",
      "pipe:1",
    ],
    2 ** 31,
    "comp-auto-color: audio decode failed",
    signal,
  );
  return new Float32Array(
    bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + (bytes.length & ~3),
    ),
  );
}
async function clipAudio(
  path: string,
  signal?: AbortSignal,
): Promise<ClipAudio | undefined> {
  const { stdout } = await runProcess(
    "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      "a",
      "-show_entries",
      "stream=channels",
      "-of",
      "json",
      path,
    ],
    { signal, maxBuffer: 1024 * 1024 },
  );
  const streams = AudioStreams.parse(JSON.parse(stdout)).streams;
  if (!streams.length) return undefined;
  if (
    streams.length > 1 ||
    (streams[0]!.channels !== 1 && streams[0]!.channels !== 2)
  )
    passageError(
      "comp-auto-color-audio",
      "Source audio must be one mono or stereo stream to be kept",
      { path },
    );
  const channels = streams[0]!.channels as 1 | 2;
  const pcm = await decodeAudio(path, channels, signal);
  return {
    channels,
    sampleCount: pcm.length / channels,
    sha256: await compositionMediaChecksum(path, signal),
  };
}

/** A look's LUT assets with absolute paths (the effects bind them by id). */
function lookLutAssets(
  loaded: LoadedColorLook | undefined,
): CompositionAsset[] {
  return [...(loaded?.luts.values() ?? [])].map((entry) => ({
    ...entry.asset,
    path: entry.path,
  }));
}

export function autoColorComposition(
  clip: ColorClip,
  audio: ClipAudio | undefined,
  effects: readonly ColorCorrectionEffect[],
  compositionDirectory: string | undefined,
  /** LUT assets the effects bind, with absolute paths. */
  luts: readonly CompositionAsset[] = [],
  tracks: readonly NonNullable<CompositionLayer["effects"]>[number][] = [],
  /** CGT T4: the skin matte sequence the skin key reads (absolute paths). */
  skinMatte?: Extract<CompositionAsset, { type: "sequence" }>,
): Composition {
  const fps = clip.probe.frameRate;
  if (fps.denominator !== 1 || fps.numerator > 60)
    passageError(
      "comp-auto-color-rate",
      `Composition output needs an integer rate up to 60 fps; ${clip.name} is ${fps.numerator}/${fps.denominator}`,
      { path: clip.path },
    );
  const path = compositionDirectory
    ? relative(compositionDirectory, clip.path)
    : clip.path;
  const assets: CompositionAsset[] = [
    { ...clip.asset, path },
    ...luts
      .filter((asset) =>
        effects.some((effect) =>
          Object.values(effect.assets ?? {}).includes(asset.id),
        ),
      )
      .map((asset) => ({
        ...asset,
        path: compositionDirectory
          ? relative(compositionDirectory, asset.path)
          : asset.path,
      })),
  ];
  const video: Extract<CompositionLayer, { type: "video" }> = {
    id: "clip",
    type: "video",
    asset: "clip",
    size: [clip.probe.width, clip.probe.height],
    fit: "stretch",
    transform: { anchor: [0, 0], position: [0, 0] },
    effects: [
      ...effects.map((effect) => ({
        id: effect.id,
        effect: effect.effect,
        params: effect.params,
        ...(effect.assets ? { assets: effect.assets } : {}),
        ...(effect.inputs ? { inputs: effect.inputs } : {}),
      })),
      ...tracks,
    ],
  };
  const layers: CompositionLayer[] = [video];
  if (skinMatte) {
    const place = (path: string) =>
      compositionDirectory ? relative(compositionDirectory, path) : path;
    assets.push({
      ...skinMatte,
      path: place(skinMatte.path),
      manifestPath: place(skinMatte.manifestPath),
    });
    // A hidden layer: the skin key reads it through its matte slot.
    layers.push({
      id: SKIN_MATTE_ID,
      type: "sequence",
      asset: SKIN_MATTE_ID,
      enabled: false,
      size: [clip.probe.width, clip.probe.height],
      fit: "stretch",
      transform: { anchor: [0, 0], position: [0, 0] },
    });
  }
  if (audio) {
    const sound: Extract<CompositionAsset, { type: "audio" }> = {
      id: "source-audio",
      type: "audio",
      path,
      sha256: audio.sha256,
      sampleRate: 48000,
      sampleCount: audio.sampleCount,
      channels: audio.channels,
    };
    const track: Extract<CompositionLayer, { type: "audio" }> = {
      id: "source-audio",
      type: "audio",
      asset: "source-audio",
    };
    assets.push(sound);
    layers.push(track);
  }
  // No colorManagement: the effects were predicted for a legacy-srgb
  // composition (gradeRunSegments), which is what renders them.
  return {
    schemaVersion: "composition-1",
    id: "auto-color",
    width: clip.probe.width,
    height: clip.probe.height,
    fps: fps.numerator,
    frameCount: clip.probe.frameCount,
    background: "#000000",
    assets,
    layers,
  };
}

function rmsDifference(a: Uint8Array, b: Uint8Array) {
  let squares = 0,
    count = 0;
  for (let i = 0; i < a.length; i += 4)
    for (let c = 0; c < 3; c++) {
      squares += (a[i + c]! - b[i + c]!) ** 2;
      count++;
    }
  return Math.sqrt(squares / count);
}
async function audioDuration(path: string, signal?: AbortSignal) {
  const { stdout } = await runProcess(
    "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      "a:0",
      "-show_entries",
      "stream=duration",
      "-of",
      "csv=p=0",
      path,
    ],
    { signal, maxBuffer: 1024 * 1024 },
  );
  const value = Number(stdout.trim());
  return Number.isFinite(value) && stdout.trim() ? value : null;
}
export async function compareClipAudio(
  source: string,
  output: string,
  signal?: AbortSignal,
): Promise<AutoColorAudioCheck | null> {
  const audio = await clipAudio(source, signal);
  if (!audio) return null;
  const a = await decodeAudio(source, audio.channels, signal),
    b = await decodeAudio(output, audio.channels, signal);
  const n = Math.min(a.length, b.length);
  let difference = 0,
    ab = 0,
    aa = 0,
    bb = 0;
  for (let i = 0; i < n; i++) {
    difference += (b[i]! - a[i]!) ** 2;
    ab += a[i]! * b[i]!;
    aa += a[i]! ** 2;
    bb += b[i]! ** 2;
  }
  return {
    sourceDurationSeconds: await audioDuration(source, signal),
    outputDurationSeconds: await audioDuration(output, signal),
    sourceSamples: a.length / audio.channels,
    outputSamples: b.length / audio.channels,
    channels: audio.channels,
    differenceDb: round(
      10 * Math.log10(difference / Math.max(1, n) || 1e-12),
      2,
    ),
    // Two silent tracks are identical; one silent track does not correlate.
    correlation:
      aa === 0 && bb === 0 ? 1 : round(ab / Math.sqrt(aa * bb || 1), 5),
  };
}

export async function findColorShots(clip: ColorClip, signal?: AbortSignal) {
  const proxies = await colorLumaProxies(clip, signal, "per-shot");
  if (proxies.length !== clip.probe.frameCount)
    passageError(
      "comp-auto-color-per-shot",
      `Expected ${clip.probe.frameCount} source frames for cut detection, decoded ${proxies.length}`,
      { path: "per-shot" },
    );
  return detectAdaptiveColorShots(proxies);
}

function predictColorFrames(
  frames: readonly ColorFrame[],
  effects: readonly ColorCorrectionEffect[],
  /** CGT T4: the skin matte by ordinal, for the skin key. */
  skinMattes?: ReadonlyMap<number, Uint8Array>,
): ColorFrame[] {
  return frames.map((frame) => ({
    ...frame,
    rgba: applyColorEffects(
      effects,
      frame.rgba,
      skinMattes
        ? new Map([[SKIN_MATCH_KEY_ID, skinMattes.get(frame.ordinal)!]])
        : undefined,
    ),
  }));
}

/** A correction setting as a 0–1 scale: unset is `fallback`, true 1, false 0. */
const toggleScale = (value: boolean | number | undefined, fallback = 1) =>
  value === undefined
    ? fallback
    : value === true
      ? 1
      : value === false
        ? 0
        : Math.max(0, Math.min(1, value));

const roundTone = (tone: ShotTone): ShotTone => ({
  luma: tone.luma.map((v) => round(v, 6)) as ShotTone["luma"],
  neutral: tone.neutral
    ? (tone.neutral.map((v) => round(v, 6)) as [number, number])
    : null,
  saturation: round(tone.saturation, 6),
});

/**
 * CGT T4: the hero is the shot containing `heroFrame`. Every other shot is
 * matched to its tone after the fixed look, at the temporal ladder's
 * strength; the hero gets no correction.
 */
function heroMatch(
  shots: readonly ColorShot[],
  samples: readonly ColorFrame[][],
  heroFrame: number,
  prefix: readonly ColorCorrectionEffect[],
  settings: {
    strength: number;
    dimensions: Partial<Record<ShotMatchDimension, number>>;
  },
) {
  const heroShot = shots.findIndex(
    ([start, end]) => start <= heroFrame && heroFrame < end,
  );
  const solverFrames = (group: readonly ColorFrame[]) =>
    colorSolverFrames(predictColorFrames(group, prefix));
  const hero = measureShotTone(solverFrames(samples[heroShot]!));
  const details = new Map<readonly ColorFrame[], ShotMatchDetail>();
  const solve = (
    group: readonly ColorFrame[],
    scale: number,
  ): ColorSolution => {
    if (group === samples[heroShot]) {
      const predicted = measureColorFrames(solverFrames(group), { step: 1 });
      details.set(group, {
        outside: [],
        matched: [],
        before: hero,
        hero,
        predicted: hero,
      });
      return {
        version: COLOR_SOLVER_2_VERSION,
        strength: settings.strength * scale,
        effects: [],
        decisions: [
          {
            correction: "exposure" as const,
            applied: false,
            reason: "the hero shot: other shots are matched to it",
          },
        ],
        predicted,
      };
    }
    const { match, ...solution } = solveShotMatch(
      colorSolverFrames(group),
      hero,
      {
        prefix,
        strength: settings.strength * scale,
        dimensions: settings.dimensions,
      },
    );
    details.set(group, match);
    return solution;
  };
  return {
    solve,
    report: (
      solutions: readonly { effects: unknown[] }[],
    ): ShotMatchReport => ({
      version: SHOT_MATCH_VERSION,
      heroFrame,
      heroShot,
      shots: samples.map((group, i) => {
        const detail = details.get(group)!;
        return {
          hero: i === heroShot,
          outside: detail.outside,
          matched: solutions[i]!.effects.length ? detail.matched : [],
          before: roundTone(detail.before),
          target: roundTone(hero),
          predicted: roundTone(detail.predicted),
        };
      }),
    }),
  };
}

export async function autoColorClip(
  request: AutoColorRequest,
): Promise<AutoColorReport> {
  // CGT T4: skin matte files a failed run wrote never stay behind to block
  // its retry, whatever step failed.
  const skinFiles: string[] = [];
  try {
    return await autoColorClipRun(request, skinFiles);
  } catch (error) {
    for (const path of skinFiles)
      await rm(path, { recursive: true, force: true });
    throw error;
  }
}

async function autoColorClipRun(
  request: AutoColorRequest,
  skinFiles: string[],
): Promise<AutoColorReport> {
  const progress = request.progress ?? (() => undefined);
  const strength = Math.max(0, Math.min(1, request.strength ?? 1));
  const lookStrength = Math.max(
    0,
    Math.min(1, request.lookStrength ?? AUTO_COLOR_LOOK_STRENGTH),
  );
  const adaptive = request.adaptive ?? !request.look;
  const engine = request.engine ?? DEFAULT_COLOR_ENGINE;
  for (const [enabled, path, code] of [
    [
      request.protectHighlights,
      "protect-highlights",
      "comp-auto-color-highlight-protection",
    ],
    [request.neutralRegion, "neutral-region", "comp-auto-color-neutral-region"],
    [
      request.whiteBalanceModel === "adaptation",
      "white-balance-model",
      "comp-auto-color-grade-option",
    ],
    [request.lumaContrast, "luma-contrast", "comp-auto-color-grade-option"],
    [request.zoneExposure, "zone-exposure", "comp-auto-color-grade-option"],
    [request.matchFrame !== undefined, "match-frame", "comp-auto-color-match"],
    [request.perShot, "per-shot", "comp-auto-color-per-shot"],
  ] as const)
    if (enabled && (engine !== "grade" || !adaptive))
      passageError(
        code,
        `--${path} requires the grade engine and adaptive correction`,
        { path },
      );
  if (
    request.neutralRegion &&
    (request.whiteBalanceModel === "gains" ||
      request.toggles?.whiteBalance === false ||
      request.toggles?.whiteBalance === 0)
  )
    passageError(
      "comp-auto-color-neutral-region",
      "--neutral-region requires enabled Bradford white balance",
      { path: "neutral-region" },
    );
  // One rectangle marks a neutral in one scene; a later shot can put any
  // color there, and the cut guard would accept neutralizing it.
  if (request.neutralRegion && request.perShot)
    passageError(
      "comp-auto-color-neutral-region",
      "--neutral-region cannot be combined with --per-shot: one rectangle cannot mark a neutral in every shot",
      { path: "neutral-region" },
    );
  if (request.matchFrame !== undefined && !request.perShot)
    passageError(
      "comp-auto-color-match",
      "--match-frame requires --per-shot true: the hero is a detected shot",
      { path: "match-frame" },
    );
  if (
    request.matchFrame !== undefined &&
    !(Number.isInteger(request.matchFrame) && request.matchFrame >= 0)
  )
    passageError(
      "comp-auto-color-match",
      "--match-frame must be a source frame number from 0",
      { path: "match-frame" },
    );
  // The matcher fits one CDL to the hero's tone: the A4 solver's own
  // options have nothing to act on, so they fail rather than pass unused.
  if (request.matchFrame !== undefined)
    for (const [enabled, path] of [
      [toggleScale(request.toggles?.contrast, 0) > 0, "contrast"],
      [request.protectHighlights, "protect-highlights"],
      [request.whiteBalanceModel === "adaptation", "white-balance-model"],
      [request.lumaContrast, "luma-contrast"],
      [request.zoneExposure, "zone-exposure"],
    ] as const)
      if (enabled)
        passageError(
          "comp-auto-color-match",
          `--${path} does not apply with --match-frame: contrast is not matched, and the match is one CDL fitted to the hero's tone`,
          { path },
        );
  // CGT T4 skin matching: the three inputs go together, per shot.
  const skinInputs = [
    request.skinMatte,
    request.skinReference,
    request.skinReferenceMatte,
  ];
  if (
    skinInputs.some((value) => value !== undefined) &&
    skinInputs.some((value) => value === undefined)
  )
    passageError(
      "comp-auto-color-skin",
      "--skin-matte, --skin-reference and --skin-reference-matte go together",
      { path: "skin-reference" },
    );
  if (request.skinReference !== undefined && !request.perShot)
    passageError(
      "comp-auto-color-skin",
      "--skin-reference requires --per-shot true: skin is matched per detected shot",
      { path: "skin-reference" },
    );
  if (engine === "grade" && request.scopes === false)
    passageError(
      "comp-auto-color-scopes",
      "Grade-engine reports always include scopes; --scopes false applies to --engine legacy only",
      { path: "scopes" },
    );
  // Report 2 (with scopes) for the grade engine, or when asked for.
  const scoped = engine === "grade" || request.scopes === true;
  if (!request.output && !request.writeComposition)
    passageError(
      "comp-auto-color-output",
      "Specify --output, --write-composition, or both",
      { path: "output" },
    );
  // Never overwrite: outputs, compositions and reports must be new paths.
  const reportTarget = request.report
    ? resolve(request.report)
    : resolve(request.output ?? request.writeComposition!).replace(
        /\.[^./]+$/,
        "",
      ) + ".auto-color.json";
  const diffPaths = request.diff
    ? autoColorDiffPaths(request.diff, request.input)
    : undefined;
  // CGT T4: the pinned skin matte's manifest, and the feathered copy when a
  // shot needs one, are written beside the report.
  const skinBase = reportTarget.replace(/\.json$/, "") + ".skin-matte";
  const skinPaths = request.skinReference
    ? {
        manifest: `${skinBase}.json`,
        feathered: `${skinBase}-feathered`,
        // The worker's frames, copied beside the report.
        frames: request.skinMatte === AUTO_MATTE ? skinBase : undefined,
        featheredManifest: `${skinBase}-feathered.json`,
      }
    : undefined;
  // The matte frames' path is a numbered pattern, which allows one % only.
  if (skinPaths && skinBase.includes("%"))
    passageError(
      "comp-auto-color-output",
      `The skin matte is written beside the report, whose path must not contain %: ${reportTarget}`,
      { path: "report" },
    );
  for (const [path, option] of [
    [request.output, "output"],
    [request.writeComposition, "write-composition"],
    [reportTarget, "report"],
    [diffPaths?.still, "diff"],
    [diffPaths?.sheet, "diff"],
    [skinPaths?.manifest, "report"],
    [skinPaths?.frames, "report"],
    [skinPaths?.feathered, "report"],
    [skinPaths?.featheredManifest, "report"],
  ] as const)
    if (
      path !== undefined &&
      (await access(resolve(path)).then(
        () => true,
        () => false,
      ))
    )
      passageError(
        "comp-auto-color-output",
        `${resolve(path)} already exists; choose a new path`,
        { path: option },
      );
  const clip = await openColorClip(request.input, request);
  if (
    request.matchFrame !== undefined &&
    request.matchFrame >= clip.probe.frameCount
  )
    passageError(
      "comp-auto-color-match",
      `--match-frame ${request.matchFrame} is past the last source frame (${clip.probe.frameCount - 1})`,
      { path: "match-frame" },
    );
  // The probe gives the source size, so a neutral region outside it fails
  // before any frame is decoded or any folder made.
  if (request.neutralRegion)
    assertNeutralRegion(
      request.neutralRegion,
      clip.probe.width,
      clip.probe.height,
    );
  // The `--diff` folder is made now, so a path that cannot be a folder (an
  // existing file, or one under a file) fails before any frame is decoded,
  // never after the output is published.
  if (diffPaths) {
    const folder = dirname(diffPaths.still);
    await mkdir(folder, { recursive: true }).catch(() =>
      passageError(
        "comp-auto-color-output",
        `${folder} is not a folder that can be written; choose another --diff`,
        { path: "diff" },
      ),
    );
  }
  if (request.perShot) progress(`detecting shots in ${clip.name}`);
  const shots = request.perShot
    ? await findColorShots(clip, request.signal)
    : undefined;
  const temporal = shots !== undefined && shots.length > 1;
  const sampleCount = request.sampleFrames ?? 12;
  const ordinals = temporal
    ? temporalSampleOrdinals(shots, sampleCount)
    : colorSampleOrdinals(clip.probe.frameCount, sampleCount);
  progress(`measuring ${clip.name} (${ordinals.length} frames)`);
  const frames = await readColorFrames(clip, ordinals, request);
  const before = measureColorFrames({
    frames: frames,
    width: clip.probe.width,
  });
  const effects: ColorCorrectionEffect[] = [];
  const loaded = request.look && loadedColorLook(request.look);
  const look = loaded?.look;
  const lookLuts = lookLutAssets(loaded);
  if (look && engine === "legacy")
    effects.push(
      colorLookEffect({ params: colorLookLegacyParams(look) }, lookStrength),
    );
  // Look 1 reads as a one-entry grade.rgb-mixer look (A1's mapping).
  else if (loaded)
    effects.push(
      ...colorLookApplyEffects(loaded, lookStrength, { closed: adaptive }),
    );
  const solve = (samples: readonly ColorFrame[], scale: number) =>
    solveColorCorrection(colorSolverFrames(samples), {
      ...request.toggles,
      strength: strength * scale,
      engine,
      prefix: effects,
      protectHighlights: request.protectHighlights,
      whiteBalanceModel: request.whiteBalanceModel,
      neutralSample: request.neutralRegion
        ? sampleNeutralRegion(samples, request.neutralRegion, effects)
        : undefined,
      lumaContrast: request.lumaContrast,
      zoneExposure: request.zoneExposure,
      // A look measured from a graded edit supplies the solver's targets.
      ...(look?.targets ? { targets: look.targets } : {}),
    });
  let decisions: ColorSolveDecision[] = [];
  let temporalReport: TemporalColorReport | undefined;
  let predictedFrames: ColorFrame[];
  let shotSamples: ColorFrame[][] = [];
  let shotEffects: ColorCorrectionEffect[][] = [];
  if (temporal) {
    const samples = groupColorShotFrames(shots, frames);
    shotSamples = samples;
    const match =
      request.matchFrame === undefined
        ? undefined
        : heroMatch(shots, samples, request.matchFrame, effects, {
            strength,
            // --exposure, --white-balance and --saturation switch or scale
            // the dimension they name.
            dimensions: {
              luma: toggleScale(request.toggles?.exposure),
              neutral: toggleScale(request.toggles?.whiteBalance),
              saturation: toggleScale(request.toggles?.saturation),
            },
          });
    const { solutions, strengthScale, rejected } = solveTemporalColor(
      samples,
      effects,
      // Per-shot runs reject --neutral-region, so the guard uses its
      // automatic near-neutral mask.
      { signal: request.signal, solve: match?.solve ?? solve },
    );
    const tracks = temporalColorTracks(shots, solutions);
    shotEffects = solutions.map((solution) => [...solution.effects]);
    temporalReport = {
      strengthScale,
      rejected,
      tracks,
      shots: shots.map(([start, endExclusive], i) => ({
        start,
        endExclusive,
        effects: solutions[i]!.effects,
        decisions: solutions[i]!.decisions,
      })),
      ...(match ? { match: match.report(solutions) } : {}),
    };
    predictedFrames = samples.flatMap((group, i) =>
      predictColorFrames(group, [...effects, ...solutions[i]!.effects]),
    );
  } else if (request.matchFrame !== undefined) {
    // One detected shot: it is the hero, so nothing is matched.
    const tone = roundTone(
      measureShotTone(colorSolverFrames(predictColorFrames(frames, effects))),
    );
    decisions = [
      {
        correction: "exposure",
        applied: false,
        reason: "one detected shot: it is the hero shot, so nothing is matched",
      },
    ];
    temporalReport = {
      strengthScale: 1,
      rejected: [],
      tracks: [],
      shots: [
        {
          start: 0,
          endExclusive: clip.probe.frameCount,
          effects: [],
          decisions,
        },
      ],
      match: {
        version: SHOT_MATCH_VERSION,
        heroFrame: request.matchFrame,
        heroShot: 0,
        shots: [
          {
            hero: true,
            outside: [],
            matched: [],
            before: tone,
            target: tone,
            predicted: tone,
          },
        ],
      },
    };
    predictedFrames = predictColorFrames(frames, effects);
  } else {
    if (adaptive) {
      const solution = solve(frames, 1);
      effects.push(...solution.effects);
      decisions = solution.decisions;
      if (shots)
        temporalReport = {
          strengthScale: 1,
          rejected: [],
          tracks: [],
          shots: [
            {
              start: 0,
              endExclusive: clip.probe.frameCount,
              effects: solution.effects,
              decisions,
            },
          ],
        };
    }
    predictedFrames = predictColorFrames(frames, effects);
  }
  // CGT T4 skin matching, after the look and any tone match.
  let skinMatte: Extract<CompositionAsset, { type: "sequence" }> | undefined;
  if (request.skinReference && skinPaths) {
    progress("matching skin to the reference still");
    const reference = await loadSkinReference(
      request.skinReference,
      request.skinReferenceMatte!,
      request.signal,
    );
    const ranges: (readonly [number, number])[] = temporal
      ? shots
      : [[0, clip.probe.frameCount]];
    let pattern = request.skinMatte!;
    let worker: PreparedMatteResult | undefined;
    if (skinPaths.frames) {
      progress(
        `making the skin matte (${clip.probe.frameCount} frames; a few seconds each unless cached)`,
      );
      skinFiles.push(skinPaths.frames);
      const { width, height } = clip.probe;
      const made = await writeSkinMatte(
        { path: clip.path, width, height, shots: ranges },
        skinPaths.frames,
        request.signal,
      );
      pattern = made.pattern;
      worker = made.result;
    }
    skinFiles.push(skinPaths.manifest);
    const pinned = await pinSkinMatte(clip, pattern, skinPaths.manifest);
    skinMatte = pinned;
    const hardMattes = await readSkinMatte(pinned, ordinals, request);
    const mattes = new Map(hardMattes);
    const groups = temporal ? shotSamples : [frames];
    const before = (i: number) =>
      temporal ? [...effects, ...shotEffects[i]!] : effects;
    const results = groups.map((group, i) =>
      solveSkinShot(
        predictColorFrames(group, before(i)),
        hardMattes,
        clip.probe.width,
        clip.probe.height,
        reference,
        strength,
      ),
    );
    const featheredShots = results.flatMap((result, i) =>
      result.detail.feathered ? [i] : [],
    );
    if (featheredShots.length) {
      skinFiles.push(skinPaths.feathered, skinPaths.featheredManifest);
      skinMatte = await writeFeatheredSkinMatte(
        clip,
        pinned,
        featheredShots.map((i) => ranges[i]!),
        skinPaths.feathered,
        skinPaths.featheredManifest,
        request,
      );
      const soft = await readSkinMatte(
        skinMatte,
        ordinals.filter((ordinal) =>
          featheredShots.some(
            (i) => ranges[i]![0] <= ordinal && ordinal < ranges[i]![1],
          ),
        ),
        request,
      );
      for (const [ordinal, matte] of soft) mattes.set(ordinal, matte);
    }
    // Every shot carries the key, so its matte binding stays constant.
    const skinEffects = results.map((result) => [
      skinMatchKey(),
      ...result.effects,
    ]);
    if (temporal) {
      shotEffects = shotEffects.map((list, i) => [...list, ...skinEffects[i]!]);
      temporalReport!.tracks = temporalColorTracks(
        shots,
        shotEffects.map((list) => ({ effects: list })),
      );
      temporalReport!.shots = temporalReport!.shots.map((shot, i) => ({
        ...shot,
        effects: shotEffects[i]!,
      }));
      predictedFrames = shotSamples.flatMap((group, i) =>
        predictColorFrames(group, [...effects, ...shotEffects[i]!], mattes),
      );
    } else {
      effects.push(...skinEffects[0]!);
      if (temporalReport)
        temporalReport.shots = temporalReport.shots.map((shot) => ({
          ...shot,
          effects: [...shot.effects, ...skinEffects[0]!],
        }));
      predictedFrames = predictColorFrames(frames, effects, mattes);
    }
    const byOrdinal = new Map(
      predictedFrames.map((frame) => [frame.ordinal, frame] as const),
    );
    const round3 = (lab: Lab | null) =>
      lab ? (lab.map((v) => round(v, 3)) as Lab) : null;
    const shotReport = (
      detail: SkinShotDetail,
      group: readonly ColorFrame[],
    ) => {
      const after = meanCoreLab(
        group.map((frame) => ({
          rgba: byOrdinal.get(frame.ordinal)!.rgba,
          core: skinCore(
            hardMattes.get(frame.ordinal)!,
            clip.probe.width,
            clip.probe.height,
          ),
        })),
      );
      const predictedLab = after.pixels ? after.lab : null;
      return {
        status: detail.status,
        corePixels: detail.corePixels,
        before: round3(detail.before),
        target: round3(detail.target),
        predicted: round3(predictedLab),
        distanceBefore:
          detail.distanceBefore === null
            ? null
            : round(detail.distanceBefore, 3),
        distanceAfter: predictedLab
          ? round(deltaAb(predictedLab, reference.lab), 3)
          : null,
        correction: round(detail.correction, 3),
        clipScale: round(detail.clipScale, 6),
        feathered: detail.feathered,
        slopes: detail.slopes
          ? (detail.slopes.map((v) => round(v, 6)) as [number, number, number])
          : null,
      };
    };
    const skinReport: SkinMatchReport = {
      version: SKIN_MATCH_VERSION,
      reference: {
        sha256: reference.sha256,
        maskSha256: reference.maskSha256,
        width: reference.width,
        height: reference.height,
        corePixels: reference.corePixels,
        lab: round3(reference.lab)!,
      },
      matte: {
        manifest: pinned.manifestPath,
        sha256: pinned.sha256,
        feathered: featheredShots.length
          ? {
              manifest: skinMatte.manifestPath,
              sha256: skinMatte.sha256,
              shots: featheredShots,
            }
          : null,
        ...(worker
          ? {
              worker: {
                cacheKey: worker.cacheKey,
                pipelineVersion: worker.pipelineVersion,
                adapter: worker.adapter,
                models: worker.models,
                device: worker.device,
                reproducible: worker.reproducible,
                shots: worker.shots,
              },
            }
          : {}),
      },
      shots: results.map((result, i) => shotReport(result.detail, groups[i]!)),
    };
    temporalReport!.skin = skinReport;
  }
  const predicted = measureColorFrames({
    frames: predictedFrames,
    width: clip.probe.width,
  });
  const audio = await clipAudio(clip.path, request.signal);
  const compositionPath = request.writeComposition
    ? resolve(request.writeComposition)
    : undefined;
  const compositionFor = (directory?: string) =>
    autoColorComposition(
      clip,
      audio,
      effects,
      directory,
      lookLuts,
      temporalReport?.tracks,
      skinMatte,
    );
  if (temporal) {
    const validated = CompositionSchema.safeParse(compositionFor());
    if (!validated.success)
      passageError(
        "comp-auto-color-per-shot",
        `The per-shot composition could not be authored: ${validated.error.issues[0]?.message}`,
        { path: "per-shot" },
      );
  }
  // Key order is the report's byte order: report 2 adds `engine` and
  // `solver` after `look` and `scopes` after `change`, so a legacy report 1
  // stays byte-identical.
  const head: Pick<
    AutoColorReportFields,
    "statisticsVersion" | "input" | "look"
  > = {
    statisticsVersion: COLOR_STATISTICS_VERSION,
    input: {
      name: clip.name,
      sha256: clip.probe.sourceHash,
      frameCount: clip.probe.frameCount,
      fps: clip.probe.frameRate.numerator / clip.probe.frameRate.denominator,
    },
    ...(look
      ? {
          look: {
            sha256s: [
              ...look.sources.before.map((source) => source.sha256),
              look.sources.after.sha256,
            ],
            strength: lookStrength,
          },
        }
      : {}),
  };
  const body: Omit<
    AutoColorReportFields,
    "statisticsVersion" | "input" | "look" | "composition" | "output"
  > = {
    adaptive,
    strength,
    effects,
    decisions,
    sampledOrdinals: ordinals,
    before,
    predicted,
    change: {
      medianLuma: round(predicted.luma.p50 - before.luma.p50, 6),
      meanLuma: round(predicted.luma.mean - before.luma.mean, 6),
      medianSaturation: round(
        predicted.saturation.p50 - before.saturation.p50,
        6,
      ),
      clippedFraction: round(
        predicted.clippedFraction - before.clippedFraction,
        6,
      ),
      crushedFraction: round(
        predicted.crushedFraction - before.crushedFraction,
        6,
      ),
    },
  };
  let report: AutoColorReport;
  if (scoped) {
    const scopesBefore = measureColorScopeFrames(frames),
      scopesPredicted = measureColorScopeFrames(predictedFrames);
    report = {
      schemaVersion: AUTO_COLOR_REPORT_2_VERSION,
      ...head,
      engine,
      // The solver is named only when one ran (`look apply` runs none).
      ...(adaptive
        ? {
            solver:
              request.matchFrame === undefined
                ? colorSolverVersion(engine)
                : SHOT_MATCH_VERSION,
          }
        : {}),
      ...body,
      scopes: {
        schema: COLOR_SCOPES_VERSION,
        before: scopesBefore,
        predicted: scopesPredicted,
        change: scopesChange(scopesBefore, scopesPredicted),
      },
      ...(temporalReport ? { temporal: temporalReport } : {}),
    };
  } else
    report = { schemaVersion: AUTO_COLOR_REPORT_VERSION, ...head, ...body };
  // `--diff`'s after frames: the rendered output's, else the prediction.
  let diffAfter: readonly ColorFrame[] = predictedFrames;
  // Render and verify into a staged file first; publish the output, the
  // composition and the report only once everything succeeded, so a failed
  // run leaves nothing behind that would block its retry.
  let publish: (() => Promise<void>) | undefined;
  let staged: string | undefined;
  // `--diff` images staged beside their targets and linked into place before
  // the output is published; a run that fails removes the ones it linked, so
  // they never block its retry.
  const stagedDiff: string[] = [];
  const linkedDiff: string[] = [];
  const unlinkDiff = async () => {
    for (const path of linkedDiff.splice(0)) await rm(path, { force: true });
  };
  let published = false;
  try {
    if (request.output) {
      const output = resolve(request.output);
      await mkdir(dirname(output), { recursive: true });
      staged = join(
        dirname(output),
        `.${basename(output)}.${randomUUID()}.mp4`,
      );
      const work = await mkdtemp(join(tmpdir(), "still-shift-auto-color-"));
      try {
        const path = join(work, "composition.json");
        await writeFile(path, JSON.stringify(compositionFor()));
        progress(`rendering ${basename(output)}`);
        await renderComposition({
          compositionPath: path,
          outputPath: staged,
          backend: request.backend ?? "canvas2d",
          ...(request.cacheDirectory
            ? { cacheDirectory: request.cacheDirectory }
            : {}),
          signal: request.signal,
        });
      } finally {
        await rm(work, { recursive: true, force: true });
      }
      progress(`verifying ${basename(output)}`);
      const rendered = await probeCompositionVideo(staged, {
        signal: request.signal,
      });
      const outputClip = await openColorClip(staged, request);
      const codeValues = await readColorCodeValueFrames(
        outputClip,
        ordinals,
        request.signal,
      );
      const measured = measureColorFrames({
        frames: ordinals.map((ordinal) => ({
          ordinal,
          rgba: codeValues.get(ordinal)!,
        })),
        width: clip.probe.width,
      });
      diffAfter = frames.map((frame) => ({
        ...frame,
        rgba: codeValues.get(frame.ordinal)!,
      }));
      let squares = 0;
      for (const frame of predictedFrames)
        squares +=
          rmsDifference(frame.rgba, codeValues.get(frame.ordinal)!) ** 2;
      report.output = {
        name: basename(output),
        frameCount: rendered.frameCount,
        durationSeconds: rendered.durationSeconds,
        measured,
        predictedRms: round(Math.sqrt(squares / predictedFrames.length)),
        audio: await compareClipAudio(clip.path, staged, request.signal),
      };
      const verified = staged;
      // A hard link publishes atomically and fails if the output appeared.
      publish = () => link(verified, output);
    }
    request.signal?.throwIfAborted();
    // Check the report's shape and build the `--diff` images before anything
    // is published, so neither can fail a run whose output already exists.
    AutoColorReportSchema.parse(
      report satisfies z.input<typeof AutoColorReportSchema>,
    );
    if (diffPaths) {
      const images = colorGradeDiffImages(frames, diffAfter);
      const files = [
        [diffPaths.still, images.still],
        [diffPaths.sheet, images.sheet],
      ] as const;
      for (const [target, bytes] of files) {
        const temp = join(
          dirname(target),
          `.${basename(target)}.${randomUUID()}`,
        );
        stagedDiff.push(temp);
        await writeFile(temp, bytes, { flag: "wx" });
      }
      // Like the output, a hard link never replaces a file that appeared
      // since the check at the start.
      for (const [index, [target]] of files.entries()) {
        try {
          await link(stagedDiff[index]!, target);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "EEXIST")
            passageError(
              "comp-auto-color-output",
              `${target} already exists; choose a new path`,
              { path: "diff" },
            );
          throw error;
        }
        linkedDiff.push(target);
      }
    }
    await publish?.();
    published = true;
  } finally {
    for (const path of stagedDiff) await rm(path, { force: true });
    if (!published) await unlinkDiff();
    // The staged render and the renderer's sidecars never stay behind.
    if (staged)
      for (const path of [
        staged,
        `${staged}.scene.json`,
        `${staged}.result.json`,
      ])
        await rm(path, { force: true });
  }
  try {
    if (compositionPath) {
      await mkdir(dirname(compositionPath), { recursive: true });
      const composition = compositionFor(dirname(compositionPath));
      await writeFile(
        compositionPath,
        JSON.stringify(composition, null, 2) + "\n",
        { flag: "wx" },
      );
      report.composition = compositionPath;
    }
    // Validate first: a report that does not match its schema is never written.
    AutoColorReportSchema.parse(report);
    await mkdir(dirname(reportTarget), { recursive: true });
    await writeFile(reportTarget, JSON.stringify(report, null, 2) + "\n", {
      flag: "wx",
    });
  } catch (error) {
    await unlinkDiff();
    throw error;
  }
  return report;
}
