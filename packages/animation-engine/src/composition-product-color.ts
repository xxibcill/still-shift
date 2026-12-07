/**
 * CGT T1 `comp product-color`: a product's colour per shot, before and after
 * one layer's grade, against a reference colour (a listing photo's region or
 * given CIELAB values).
 *
 * For each shot, frames are sampled at bin centres inside the shot (away
 * from its cuts). Each sampled frame is rendered twice by the export renderer
 * in the pinned browser, as `comp probe` renders a key's input: the layer
 * isolated (its parents and, for a group, its content kept), fully opaque
 * with the normal blend, no background; once with no effects (source) and
 * once with its whole effect stack (graded). The shot's region is measured on
 * the same pixels in both: pixels the layer fully covers in the source render
 * and that pass the gate there. If the graded render does not fully cover
 * every one of them, the measurement is refused. See `@still-shift/color-science`
 * `product-color.ts` for the measurement and the verdict rule.
 *
 * The grade measured is the layer's own stack, which must hold only colour
 * effects (`grade.*`, `color.*`); a grade on an adjustment layer or on another
 * layer is not part of it. A reference image is decoded by
 * FFmpeg to sRGB bytes; an embedded ICC profile is not applied, and only its
 * fully opaque pixels are measured.
 */
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import { CompositionNodeMemory } from "@still-shift/execution-runtime/export";
import type * as Renderer from "@still-shift/renderer-core";
import {
  PassageError,
  type PassageDiagnostic,
} from "@still-shift/renderer-core";
import type { Composition } from "@still-shift/scene-contract";
import {
  measureProductFrame,
  productSampleFrames,
  referenceLab,
  summarizeProductShot,
  type Lab,
} from "@still-shift/color-science";
import { passageError } from "../../renderer-core/src/passage-diagnostics.ts";
import { withRendererPage } from "./composition-browser-page.ts";
import { ffmpegBytes } from "./composition-color-ffmpeg.ts";
import {
  keyInputComposition,
  loadMeasuredComposition,
} from "./composition-color-isolate.ts";
import { MAX_PROBE_REGION_PIXELS } from "./composition-color-probe.ts";
import { roundTo } from "./composition-color-round.ts";
import { decodeCompositionRgbaPng } from "./composition-media-color.ts";
import { compositionMediaChecksum } from "./composition-media-probe.ts";

export const PRODUCT_COLOR_SPEC_VERSION = "still-shift-product-color-spec-1";
export const PRODUCT_COLOR_REPORT_VERSION = "still-shift-product-color-1";
/** Shots per report, sampled frames per shot. */
export const MAX_PRODUCT_SHOTS = 64;
export const MAX_PRODUCT_SAMPLES = 16;
/** Effects that change colour only: what a "grade" means here. */
const COLOUR_EFFECT = /^(grade|color)\./;
/** The default chroma below which no hue angle is reported. */
export const PRODUCT_HUE_MIN_CHROMA = 6;

const RegionSchema = z
  .object({
    x: z.number().int().min(0),
    y: z.number().int().min(0),
    width: z.number().int().min(1),
    height: z.number().int().min(1),
  })
  .strict();
const BoundSchema = z
  .object({ pass: z.number().min(0), fail: z.number().min(0) })
  .strict()
  .refine((b) => b.fail >= b.pass, "fail must be at least pass");

const ToleranceSchema = z
  .object({
    sourceDistance: BoundSchema.optional(),
    gradeShift: BoundSchema.optional(),
    totalDistance: BoundSchema.optional(),
    gradedA: z
      .object({ min: z.number(), max: z.number() })
      .strict()
      .refine((r) => r.max >= r.min, "max must be at least min")
      .optional(),
  })
  .strict();

export const ProductColorSpecSchema = z
  .object({
    schema: z.literal(PRODUCT_COLOR_SPEC_VERSION),
    layer: z.string().min(1),
    reference: z.union([
      z.object({ lab: z.tuple([z.number(), z.number(), z.number()]) }).strict(),
      z
        .object({
          /** Relative to the spec file. */
          image: z.string().min(1),
          region: RegionSchema,
        })
        .strict(),
    ]),
    shots: z
      .array(
        z
          .object({
            id: z.string().min(1),
            /** [start, end) composition frames. */
            frames: z.tuple([z.number().int().min(0), z.number().int().min(1)]),
            region: RegionSchema,
          })
          .strict(),
      )
      .min(1)
      .max(MAX_PRODUCT_SHOTS),
    samples: z.number().int().min(1).max(MAX_PRODUCT_SAMPLES).default(3),
    gate: z
      .object({
        lightness: z
          .tuple([z.number(), z.number()])
          .refine(([min, max]) => max >= min, "lightness must be [min, max]")
          .optional(),
        chromaMax: z.number().min(0).optional(),
      })
      .strict()
      .default({}),
    hueMinChroma: z.number().min(0).default(PRODUCT_HUE_MIN_CHROMA),
    tolerance: ToleranceSchema.optional(),
  })
  .strict();
export type ProductColorSpec = z.input<typeof ProductColorSpecSchema>;

const Verdict = z.enum(["pass", "review", "fail"]).nullable();
const Triple = z.tuple([z.number(), z.number(), z.number()]);
const Pair = z.tuple([z.number(), z.number()]);
const Side = z
  .object({
    lab: Triple,
    chroma: z.number(),
    hue: z.number().nullable(),
    offset: Pair,
    distance: z.number(),
    deltaL: z.number(),
  })
  .strict();
export const ProductColorReportSchema = z
  .object({
    schema: z.literal(PRODUCT_COLOR_REPORT_VERSION),
    composition: z.string(),
    layer: z.string(),
    backend: z.enum(["canvas2d", "webgl2"]),
    effects: z.array(z.string()),
    reference: z
      .object({
        lab: Triple,
        image: z
          .object({
            path: z.string(),
            sha256: z.string(),
            region: RegionSchema,
            pixels: z.number().int(),
            /** a*, b* interquartile ranges of the region's pixels. */
            spread: z.object({ a: z.number(), b: z.number() }).strict(),
          })
          .strict()
          .nullable(),
      })
      .strict(),
    settings: z
      .object({
        samples: z.number().int(),
        gate: z
          .object({
            lightness: Pair.optional(),
            chromaMax: z.number().optional(),
          })
          .strict(),
        hueMinChroma: z.number(),
      })
      .strict(),
    tolerance: ToleranceSchema.nullable(),
    shots: z.array(
      z
        .object({
          id: z.string(),
          frames: Pair,
          region: RegionSchema,
          sampledFrames: z.array(z.number().int()),
          pixels: z.number().int(),
          source: Side,
          graded: Side,
          grade: z
            .object({
              shift: Pair,
              pixelShift: Pair,
              distance: z.number(),
              deltaL: z.number(),
            })
            .strict(),
          spread: z
            .object({
              sourceA: z.number(),
              sourceB: z.number(),
              gradedA: z.number(),
              gradedB: z.number(),
              gradeShift: z.number(),
            })
            .strict()
            .nullable(),
          verdicts: z
            .object({
              sourceDistance: Verdict,
              gradeShift: Verdict,
              totalDistance: Verdict,
              gradedA: Verdict,
            })
            .strict(),
        })
        .strict(),
    ),
  })
  .strict();
export type ProductColorReport = z.infer<typeof ProductColorReportSchema>;

export type ProductColorOptions = {
  backend?: "canvas2d" | "webgl2" | undefined;
  isolate?: boolean | undefined;
  cacheDirectory?: string | undefined;
  signal?: AbortSignal | undefined;
  nodeMemory?: CompositionNodeMemory | undefined;
};

const round = (value: number) => roundTo(value, 6);
const roundAll = <T extends number[]>(values: T) => values.map(round) as T;

/** Parse a spec, reporting the first problem as a passage diagnostic. */
export function parseProductColorSpec(value: unknown) {
  const parsed = ProductColorSpecSchema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    passageError(
      "comp-product-color-spec",
      `Product-colour spec: ${issue.message}`,
      { path: issue.path.join(".") || "spec" },
    );
  }
  return parsed.data!;
}

async function decodeReferenceImage(path: string, signal?: AbortSignal) {
  const png = await ffmpegBytes(
    [
      "-v",
      "error",
      "-nostdin",
      "-i",
      path,
      "-frames:v",
      "1",
      "-pix_fmt",
      "rgba",
      "-f",
      "image2pipe",
      "-c:v",
      "png",
      "-",
    ],
    512 * 1024 * 1024,
    "comp-product-color: the reference image could not be decoded",
    signal,
  );
  return decodeCompositionRgbaPng(png);
}

export async function measureProductColor(
  input: string,
  specPath: string,
  options: ProductColorOptions = {},
): Promise<ProductColorReport> {
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(specPath, "utf8"));
  } catch (error) {
    passageError(
      "comp-product-color-spec",
      `Product-colour spec ${specPath} is not readable JSON: ${(error as Error).message}`,
      { path: "spec" },
    );
  }
  const spec = parseProductColorSpec(raw);
  const owner = new CompositionNodeMemory(options.nodeMemory);
  try {
    const backend = options.backend ?? "canvas2d";
    const loaded = await loadMeasuredComposition(input, backend, {
      ...options,
      nodeMemory: owner,
    });
    const comp = loaded.composition;
    const layer = comp.layers.find((l) => l.id === spec.layer);
    if (!layer)
      passageError(
        "comp-product-color-layer",
        `No top-level layer "${spec.layer}" in the composition`,
        { path: "layer" },
      );
    const shots = spec.shots.map((shot, index) => {
      const [start, end] = shot.frames;
      if (end <= start || end > comp.frameCount)
        passageError(
          "comp-product-color-frames",
          `Shot "${shot.id}" frames ${start}:${end} are not a non-empty range within 0:${comp.frameCount}`,
          { path: `shots.${index}.frames` },
        );
      const r = shot.region;
      if (
        r.x + r.width > comp.width ||
        r.y + r.height > comp.height ||
        r.width * r.height > MAX_PROBE_REGION_PIXELS
      )
        passageError(
          "comp-product-color-region",
          `Shot "${shot.id}" region ${r.x},${r.y},${r.width},${r.height} must lie inside the ${comp.width}x${comp.height} frame and hold at most ${MAX_PROBE_REGION_PIXELS} pixels`,
          { path: `shots.${index}.region` },
        );
      return {
        ...shot,
        sampled: productSampleFrames(start, end, spec.samples),
      };
    });
    if (new Set(shots.map((s) => s.id)).size !== shots.length)
      passageError(
        "comp-product-color-spec",
        "Product-colour spec: shot ids must be unique",
        { path: "shots" },
      );

    let reference: Lab;
    let image: ProductColorReport["reference"]["image"] = null;
    if ("lab" in spec.reference) reference = spec.reference.lab;
    else {
      const path = resolve(dirname(specPath), spec.reference.image);
      const decoded = await decodeReferenceImage(path, options.signal);
      const r = spec.reference.region;
      if (r.x + r.width > decoded.width || r.y + r.height > decoded.height)
        passageError(
          "comp-product-color-region",
          `Reference region ${r.x},${r.y},${r.width},${r.height} must lie inside the ${decoded.width}x${decoded.height} image`,
          { path: "reference.region" },
        );
      const measured = referenceLab(decoded, r);
      if (!measured.pixels)
        passageError(
          "comp-product-color-reference",
          `Reference region ${r.x},${r.y},${r.width},${r.height} has no fully opaque pixel`,
          { path: "reference.region" },
        );
      reference = measured.lab;
      image = {
        path: spec.reference.image,
        sha256: await compositionMediaChecksum(path, options.signal),
        region: r,
        pixels: measured.pixels,
        spread: {
          a: round(measured.spread.a),
          b: round(measured.spread.b),
        },
      };
    }

    const effects = layer!.effects ?? [];
    // The grade is the layer's colour effects. Anything else (a blur, a
    // transform, grain) mixes or moves pixels, so the same pixel before and
    // after would no longer hold the same part of the product.
    const moving = effects.findIndex(
      (e) => e.enabled !== false && !COLOUR_EFFECT.test(e.effect),
    );
    if (moving >= 0)
      passageError(
        "comp-product-color-effects",
        `Layer "${layer!.id}" effect "${effects[moving]!.id}" (${effects[moving]!.effect}) is not a colour effect; product colour measures grade.* and color.* stacks only`,
        { path: `layers.${layer!.id}.effects.${moving}` },
      );
    const variants = [
      keyInputComposition(comp, layer!.id, options.isolate, []),
      keyInputComposition(comp, layer!.id, options.isolate, effects),
    ];
    const requests = shots.flatMap((shot) =>
      shot.sampled.map((frame) => ({ frame, region: shot.region })),
    );
    const result = await withRendererPage(
      loaded.assetPaths,
      { ...options, cacheDirectoryPrefix: "composition-product-color-vite-" },
      (page) =>
        page.evaluate(
          async ({ docs, preparedMedia, backend, requests }) => {
            const renderer = (
              globalThis as typeof globalThis & {
                __stillShiftLintRenderer: typeof Renderer;
              }
            ).__stillShiftLintRenderer;
            // No named functions in here: tsx would wrap them in __name.
            const encoded: string[][] = [[], []];
            try {
              for (let d = 0; d < docs.length; d++) {
                const comp = JSON.parse(docs[d]!) as Composition;
                const resources = await renderer.loadCompositionResources(
                  comp,
                  (id: string) => `/_lint/assets/${encodeURIComponent(id)}`,
                  preparedMedia ? { preparedMedia } : {},
                );
                const preview = renderer.createCompositionPreview(
                  document.createElement("canvas"),
                  comp,
                  resources,
                  // A transparent root: pixels outside the layer stay alpha 0.
                  { backend, preserveAlpha: true },
                );
                try {
                  for (const { frame, region } of requests) {
                    // Native media must be decoded before the frame draws.
                    await preview.prepareFrame(frame);
                    await renderer.renderCompositionFrameAsync(preview, frame);
                    const pixels = preview.readPixels();
                    const row = region.width * 4;
                    const bytes = new Uint8Array(row * region.height);
                    for (let y = 0; y < region.height; y++) {
                      const from = ((region.y + y) * comp.width + region.x) * 4;
                      bytes.set(pixels.subarray(from, from + row), y * row);
                    }
                    let binary = "";
                    for (let i = 0; i < bytes.length; i += 0x8000)
                      binary += String.fromCharCode(
                        ...bytes.subarray(i, i + 0x8000),
                      );
                    encoded[d]!.push(btoa(binary));
                  }
                } finally {
                  preview.dispose();
                }
              }
              return { ok: true as const, encoded };
            } catch (error) {
              return {
                ok: false as const,
                diagnostics: renderer.passageDiagnostics(error),
              };
            }
          },
          {
            docs: variants.map((v) => JSON.stringify(v)),
            preparedMedia: loaded.preparedMedia,
            backend,
            requests,
          },
        ),
    );
    if (!result.ok)
      throw new PassageError(result.diagnostics as PassageDiagnostic[]);

    let next = 0;
    const tolerance = spec.tolerance;
    const reports = shots.map((shot, index) => {
      const frames = shot.sampled.map((frame) => {
        const k = next++;
        const measured = measureProductFrame(
          Buffer.from(result.encoded[0]![k]!, "base64"),
          Buffer.from(result.encoded[1]![k]!, "base64"),
          spec.gate,
        );
        if (measured.gradedUncovered)
          passageError(
            "comp-product-color-coverage",
            `Shot "${shot.id}" frame ${frame}: the graded layer does not fully cover ${measured.gradedUncovered} of the ${measured.pixels} selected pixels, so before and after would not be the same pixels`,
            { path: `shots.${index}.region` },
          );
        if (!measured.pixels)
          passageError(
            "comp-product-color-empty",
            `Shot "${shot.id}" frame ${frame}: no pixel in the region is covered by the layer and inside the gate`,
            { path: `shots.${index}.region` },
          );
        return measured;
      });
      const summary = summarizeProductShot(frames, reference, {
        hueMinChroma: spec.hueMinChroma,
        tolerance,
      });
      const side = (s: typeof summary.source) => ({
        lab: roundAll(s.lab),
        chroma: round(s.chroma),
        hue: s.hue === null ? null : round(s.hue),
        offset: roundAll(s.offset),
        distance: round(s.distance),
        deltaL: round(s.deltaL),
      });
      return {
        id: shot.id,
        frames: shot.frames,
        region: shot.region,
        sampledFrames: shot.sampled,
        pixels: summary.pixels,
        source: side(summary.source),
        graded: side(summary.graded),
        grade: {
          shift: roundAll(summary.grade.shift),
          pixelShift: roundAll(summary.grade.pixelShift),
          distance: round(summary.grade.distance),
          deltaL: round(summary.grade.deltaL),
        },
        spread: summary.spread && {
          sourceA: round(summary.spread.sourceA),
          sourceB: round(summary.spread.sourceB),
          gradedA: round(summary.spread.gradedA),
          gradedB: round(summary.spread.gradedB),
          gradeShift: round(summary.spread.gradeShift),
        },
        verdicts: summary.verdicts,
      };
    });
    const report: ProductColorReport = {
      schema: PRODUCT_COLOR_REPORT_VERSION,
      composition: comp.id,
      layer: layer!.id,
      backend,
      effects: effects.map((e) => e.id),
      reference: { lab: roundAll([...reference] as Lab), image },
      settings: {
        samples: spec.samples,
        gate: spec.gate,
        hueMinChroma: spec.hueMinChroma,
      },
      tolerance: tolerance ?? null,
      shots: reports,
    };
    return ProductColorReportSchema.parse(report);
  } finally {
    owner.dispose();
  }
}
