/**
 * CG10a: the `shotColor` block of the composition lint policy, which turns on
 * the skin and shot colour rules, and the measured evidence they read
 * (`shot-color.ts` holds the rules). Nothing here ships a bound: a rule
 * without a declared tolerance reports its numbers and gives no finding
 * (owner, 2026-12-24).
 */
import { z } from "zod";
import type { Composition } from "@still-shift/scene-contract";
import { passageError } from "../passage-diagnostics.ts";

/** CG10a rules; they run only when `shotColor` is declared. */
export const SHOT_COLOR_CODES = [
  "skin-target",
  "skin-shot-mismatch",
  "tone-shot-mismatch",
] as const;
export type ShotColorCode = (typeof SHOT_COLOR_CODES)[number];

const layerId = z.string().min(1).max(1024);
const shotId = z.string().min(1).max(200);
const bound = z.number().finite().nonnegative();

export const CompositionShotColorSchema = z
  .object({
    /** Shot id to the graded root layer it shows; other shots are skipped. */
    footage: z
      .record(shotId, layerId)
      .refine((footage) => Object.keys(footage).length > 0, {
        message: "Name the footage layer of at least one shot",
      }),
    skin: z
      .object({
        /** Root layer, hidden or not, whose gray picture marks the skin. */
        matte: layerId,
        /** CIELAB (D65) the skin should have; without it only cuts are judged. */
        target: z
          .tuple([
            z.number().min(0).max(100),
            z.number().min(-200).max(200),
            z.number().min(-200).max(200),
          ])
          .optional(),
      })
      .strict()
      .optional(),
    tolerance: z
      .object({
        /** Largest a*b* distance of a shot's skin from the target. */
        skinTarget: bound.max(400).optional(),
        /** Largest a*b* distance between two shots' skin. */
        skinCut: bound.max(400).optional(),
        tone: z
          .object({
            /** Largest change of encoded median luma (0–1). */
            luma: bound.max(1).optional(),
            /** Largest relative change of a neutral ratio (0.04 is 4 %). */
            neutral: bound.max(10).optional(),
            /** Allowed ratio of mean saturation, later shot over earlier. */
            saturation: z
              .tuple([
                z.number().positive().max(1),
                z.number().min(1).max(1000),
              ])
              .optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
    waivers: z
      .array(
        z
          .object({
            shot: shotId,
            rules: z
              .array(z.enum(SHOT_COLOR_CODES))
              .min(1)
              .max(SHOT_COLOR_CODES.length),
            reason: z.string().min(1).max(400),
          })
          .strict(),
      )
      .max(1000)
      .optional(),
  })
  .strict();
export type CompositionShotColor = z.infer<typeof CompositionShotColorSchema>;

export type ShotColorLab = [number, number, number];
/** T4's tone measures of a shot (`ShotTone`, reduced to what is compared). */
export type ShotColorTone = {
  /** Encoded median luma. */
  luma: number;
  /** R/G and B/G of the near-neutral pixels' linear mean; null when too few. */
  neutral: [number, number] | null;
  /** Mean HSV saturation. */
  saturation: number;
};
/** One side of a shot, before (`source`) or after (`graded`) its grade. */
export type ShotColorSide = {
  /** Mean CIELAB of the skin core; null without a core pixel. */
  skin: ShotColorLab | null;
  /** Null when the footage covers no pixel of any sampled frame. */
  tone: ShotColorTone | null;
};
export type ShotColorShotEvidence = {
  sampledFrames: number[];
  /** Sampled frames on which the footage covers at least one pixel. */
  coveredFrames: number;
  /** Skin-core pixels over the sampled frames, before the grade. */
  skinPixels: number;
  /** Covered pixels over the sampled frames, before and after the grade. */
  coveredPixels: [number, number];
  /**
   * The matte against the footage, by the source frame each draws: `differs`
   * on a sampled frame, or `unknown` when their sources do not pair up.
   */
  matteTiming?: "differs" | "unknown";
  source: ShotColorSide;
  graded: ShotColorSide;
};
/** Measured by the lint runner from isolated renders; never saved. */
export type ShotColorEvidence = {
  shots: Record<string, ShotColorShotEvidence>;
  /** Why the runner could not measure the declared shots. */
  unmeasured?: string;
};

/** Whether a lint policy (or the saved reading policy) declares `shotColor`. */
export function declaresShotColor(
  policy: { shotColor?: unknown },
  saved?: unknown,
) {
  return Boolean(
    policy.shotColor ||
      (saved as { shotColor?: unknown } | undefined)?.shotColor,
  );
}

/** References a schema cannot check; a wrong one must not read as "no finding". */
export function assertShotColorReferences(
  comp: Composition,
  shotColor: CompositionShotColor,
  shots: readonly { id: string }[],
) {
  const fail = (message: string, path: string): never =>
    passageError("comp-lint-shot-color", message, {
      path: `shotColor.${path}`,
    });
  const known = new Set(shots.map((shot) => shot.id));
  const layers = new Map(comp.layers.map((layer) => [layer.id, layer]));
  const PICTURELESS = new Set([
    "audio",
    "null",
    "camera",
    "light",
    "adjustment",
  ]);
  const drawn = (id: string, path: string) => {
    const layer = layers.get(id);
    if (!layer) fail(`No root layer "${id}" in the composition`, path);
    if (PICTURELESS.has(layer!.type))
      fail(`Layer "${id}" (${layer!.type}) has no picture to measure`, path);
  };
  for (const [shot, layer] of Object.entries(shotColor.footage)) {
    if (!known.has(shot)) fail(`No shot "${shot}" in shots`, `footage.${shot}`);
    drawn(layer, `footage.${shot}`);
  }
  if (shotColor.skin) drawn(shotColor.skin.matte, "skin.matte");
  shotColor.waivers?.forEach((waiver, index) => {
    if (!Object.hasOwn(shotColor.footage, waiver.shot))
      fail(
        `Waiver names shot "${waiver.shot}", which has no footage`,
        `waivers.${index}.shot`,
      );
  });
  // A tolerance whose rule cannot run would read as a passed check.
  if (shotColor.tolerance?.skinTarget !== undefined && !shotColor.skin?.target)
    fail("skinTarget needs skin.target", "tolerance.skinTarget");
  if (shotColor.tolerance?.skinCut !== undefined && !shotColor.skin)
    fail("skinCut needs skin.matte", "tolerance.skinCut");
}
