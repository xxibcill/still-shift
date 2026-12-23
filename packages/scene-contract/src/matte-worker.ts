/**
 * The matte worker's wire protocol (engine plan, CGT T5): what
 * `still-shift-matte prepare` and `flicker` print, on success and on failure.
 *
 * Import this module by path. It is left out of the package index because the
 * index is part of the native 3D appearance identity, which a worker protocol
 * must not change.
 */
import { z } from "zod";

export const MATTE_WORKER_PROTOCOL_VERSION = "matte-worker-1" as const;

const NonEmptyStringSchema = z.string().trim().min(1);
const HashSchema = z.string().regex(/^[a-f0-9]{64}$/);
const ChecksumSchema = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const DurationSchema = z.number().finite().nonnegative();
const CountSchema = z.number().int().nonnegative();
const PositiveSchema = z.number().int().positive();
const MemoryBytesSchema = CountSchema.nullable();
const ShareSchema = z.number().finite().min(0).max(1);
const CacheStatusSchema = z.enum(["hit", "miss"]);

export const MatteKindSchema = z.enum(["skin"]);

/** Why a shot's matte was not written. Its frames are black instead. */
export const MatteRejectionSchema = z.enum([
  /** The seed mask covers too little of the seed frame. */
  "seed-too-small",
  /** The seeding model is not confident in its mask. */
  "low-confidence",
  /** The propagated matte strays too far from the seeding model's masks. */
  "disagreement",
]);

const shot = {
  /** Source frame numbers; `endExclusive` is one past the last frame. */
  start: CountSchema,
  endExclusive: PositiveSchema,
  /** What the verdict was read from; null when the adapter has no such value. */
  seedFrame: CountSchema,
  seedPixels: CountSchema,
  seedConfidence: ShareSchema.nullable(),
  /** Overlap with the seeding model's masks: the median of five frames… */
  agreement: ShareSchema.nullable(),
  /** …and the worst of every fourth frame. */
  lowestAgreement: ShareSchema.nullable(),
};

export const MatteShotSchema = z.discriminatedUnion("status", [
  z.object({ ...shot, status: z.literal("written") }),
  z.object({
    ...shot,
    status: z.literal("rejected"),
    reason: MatteRejectionSchema,
  }),
]);

export const MatteModelSchema = z.object({
  id: NonEmptyStringSchema,
  revision: NonEmptyStringSchema,
  license: NonEmptyStringSchema,
  weightsChecksum: ChecksumSchema,
});

/** How a matte was made: the part of the response that reports keep. */
export const MatteProvenanceSchema = z.object({
  cacheKey: HashSchema,
  pipelineVersion: NonEmptyStringSchema,
  adapter: NonEmptyStringSchema,
  models: z.array(MatteModelSchema).min(1),
  device: NonEmptyStringSchema,
  /** False when the device may give other bytes for the same input. */
  reproducible: z.boolean(),
  /** A rejected shot's frames are black, so it reads as a shot without skin. */
  shots: z.array(MatteShotSchema).min(1),
});

export const MatteWorkerMetricsSchema = z.object({
  inferenceMs: DurationSchema,
  totalPreparationMs: DurationSchema,
  requestMs: DurationSchema,
  peakCpuMemoryBytes: MemoryBytesSchema,
  peakGpuMemoryBytes: MemoryBytesSchema,
  hardwareDescription: NonEmptyStringSchema,
});

export const MattePreparedResponseSchema = z
  .object({
    protocolVersion: z.literal(MATTE_WORKER_PROTOCOL_VERSION),
    status: z.literal("prepared"),
    ...MatteProvenanceSchema.shape,
    kind: MatteKindSchema,
    sourceHash: ChecksumSchema,
    cacheStatus: CacheStatusSchema,
    cacheInvalidated: z.boolean(),
    cacheDirectory: NonEmptyStringSchema,
    /** One opaque gray PNG per source frame, pinned by `manifestPath`. */
    sequence: z.object({
      path: NonEmptyStringSchema,
      manifestPath: NonEmptyStringSchema,
      /** The SHA-256 of the `composition-sequence-1` manifest's bytes. */
      sha256: ChecksumSchema,
      firstFrame: z.literal(0),
      width: PositiveSchema,
      height: PositiveSchema,
      frameCount: PositiveSchema,
    }),
    metrics: MatteWorkerMetricsSchema,
  })
  .superRefine(({ shots, sequence }, context) => {
    let next = 0;
    for (const [index, { start, endExclusive, seedFrame }] of shots.entries()) {
      if (start !== next || endExclusive <= start)
        context.addIssue({
          code: "custom",
          path: ["shots", index],
          message: "Shots must cover the sequence in order, without gaps",
        });
      if (seedFrame < start || seedFrame >= endExclusive)
        context.addIssue({
          code: "custom",
          path: ["shots", index, "seedFrame"],
          message: "The seed frame must lie inside its shot",
        });
      next = endExclusive;
    }
    if (next !== sequence.frameCount)
      context.addIssue({
        code: "custom",
        path: ["shots"],
        message: "Shots must end at the sequence's last frame",
      });
  });

/** `still-shift-matte flicker`: one shot's added edge flicker (decision 18). */
export const MatteFlickerShotSchema = z.object({
  start: CountSchema,
  endExclusive: PositiveSchema,
  /** Frames measured: those with both neighbours in the shot and an edge. */
  frames: CountSchema,
  /** The correction applied inside the matte, in Δab; null without a core. */
  appliedCorrection: DurationSchema.nullable(),
  /** 95th percentile over edge pixels, in Δab: the worst frame's… */
  addedFlicker: z.number().finite().nullable(),
  /** …and the median frame's. */
  typicalAddedFlicker: z.number().finite().nullable(),
  worstFrame: CountSchema.nullable(),
  /** The part of the worst frame with the most added flicker. */
  region: z
    .object({
      x: CountSchema,
      y: CountSchema,
      width: PositiveSchema,
      height: PositiveSchema,
    })
    .nullable(),
  /** Above `flagAbove`: a person should look at the close-up. */
  flagged: z.boolean(),
  closeUp: NonEmptyStringSchema.nullable(),
});

export const MatteFlickerResponseSchema = z.object({
  protocolVersion: z.literal(MATTE_WORKER_PROTOCOL_VERSION),
  status: z.literal("measured"),
  flagAbove: z.number().positive(),
  flowModel: MatteModelSchema,
  device: NonEmptyStringSchema,
  shots: z.array(MatteFlickerShotSchema).min(1),
});

export const MatteWorkerFailureSchema = z.object({
  protocolVersion: z.literal(MATTE_WORKER_PROTOCOL_VERSION),
  status: z.literal("failed"),
  error: z.object({
    code: NonEmptyStringSchema,
    message: NonEmptyStringSchema,
    context: z.record(z.string(), z.unknown()).optional(),
  }),
});

export const MatteWorkerResponseSchema = z.discriminatedUnion("status", [
  MattePreparedResponseSchema,
  MatteFlickerResponseSchema,
  MatteWorkerFailureSchema,
]);

export type MatteKind = z.infer<typeof MatteKindSchema>;
export type MatteRejection = z.infer<typeof MatteRejectionSchema>;
export type MatteShot = z.infer<typeof MatteShotSchema>;
export type PreparedMatteResult = z.infer<typeof MattePreparedResponseSchema>;
export type MatteFlickerResult = z.infer<typeof MatteFlickerResponseSchema>;
export type MatteWorkerFailure = z.infer<typeof MatteWorkerFailureSchema>;
export type MatteWorkerResponse = z.infer<typeof MatteWorkerResponseSchema>;

/** Reject older or unknown protocols without exposing unvalidated worker data. */
export function parseMatteWorkerResponse(value: unknown): MatteWorkerResponse {
  const result = MatteWorkerResponseSchema.safeParse(value);
  if (result.success) return result.data;
  return {
    protocolVersion: MATTE_WORKER_PROTOCOL_VERSION,
    status: "failed",
    error: {
      code: "PREPARATION_FAILED",
      message: "Matte worker returned an invalid response",
    },
  };
}
