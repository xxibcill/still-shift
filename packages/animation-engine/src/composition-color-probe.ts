/**
 * CG3 `comp probe`: pixel values at a point or region of a rendered frame,
 * before and after every stage of one layer's effect stack.
 *
 * Stage k renders the composition with the layer's first k effects (stage 0
 * is the input, with no effects). With `isolate` (default) every other layer
 * is disabled, except the probed layer's parents and, for a group, its content
 * (the layers parented into it), so values are the layer's own pixels over the
 * background. Rendering is the export
 * renderer's, in the pinned browser (as `comp lint --pixels`); values are the
 * 8-bit output, reported in encoded, linear, HSL, CIELAB and OKLab
 * coordinates, with a qualifier suggestion for the sampled region (at most
 * MAX_PROBE_REGION_PIXELS pixels). The suggestion samples the stack's output
 * (the input of a key added at its end) or, with `forKey`, the input of that
 * `grade.key` (the stage at its position), since a key reads its own input.
 * It is taken from the layer's straight value at that stage, as a key reads
 * it: the layer and its parents at full opacity with the normal blend and no
 * background, counting only pixels the layer covers.
 *
 * CGT T3: a `grade.chroma` stage also reports how many of those pixels its
 * working gamut held back, from the same straight value entering that stage.
 */
import { CompositionNodeMemory } from "@still-shift/execution-runtime/export";
import {
  compositionWorkingSpace,
  type Composition,
} from "@still-shift/scene-contract";
import {
  displayToWorking,
  KEY_QUALIFIERS,
  pixelCoordinates,
  suggestQualifier,
  suggestSampledKey,
  type Region,
} from "@still-shift/color-science";
import { evaluateComp } from "../../renderer-core/src/composition/evaluate/evaluate.ts";
import { floatGradeOp } from "../../renderer-core/src/composition/render/float-grade.ts";
import { passageError } from "../../renderer-core/src/passage-diagnostics.ts";
import {
  isolateLayer,
  keyInputComposition,
  loadMeasuredComposition,
} from "./composition-color-isolate.ts";
import { renderLayerRegions } from "./composition-color-regions.ts";
import { roundTo } from "./composition-color-round.ts";

/**
 * 2 (CG6): adds `gradeKey` and `gradeKeySampled`, ready `grade.key` params,
 * and `suggestionStage`, the stage they were sampled from.
 */
export const COLOR_PROBE_VERSION = "still-shift-color-probe-2";
/** The largest region one probe samples (a 3840x2160 frame). */
export const MAX_PROBE_REGION_PIXELS = 3840 * 2160;

export type ColorProbeRequest = {
  layer: string;
  /** Pixel x, y (with `radius`, a square of side 2·radius + 1). */
  at?: readonly [number, number] | undefined;
  radius?: number | undefined;
  region?: Region | undefined;
  frame?: number | undefined;
  backend?: "canvas2d" | "webgl2" | undefined;
  isolate?: boolean | undefined;
  /** Suggest for this `grade.key` on the layer: sample its input. */
  forKey?: string | undefined;
};
export type ColorProbeOptions = {
  cacheDirectory?: string | undefined;
  signal?: AbortSignal | undefined;
  nodeMemory?: CompositionNodeMemory | undefined;
};

const round = (value: number) => roundTo(value, 6);

export async function probeCompositionFile(
  input: string,
  request: ColorProbeRequest,
  options: ColorProbeOptions = {},
) {
  const owner = new CompositionNodeMemory(options.nodeMemory);
  try {
    const backend = request.backend ?? "canvas2d";
    const loaded = await loadMeasuredComposition(input, backend, {
      ...options,
      nodeMemory: owner,
    });
    const comp = loaded.composition;
    const layer = comp.layers.find((l) => l.id === request.layer);
    if (!layer)
      passageError(
        "comp-probe-layer",
        `No top-level layer "${request.layer}" in the composition`,
        { path: "layer" },
      );
    const frame = request.frame ?? 0;
    if (!Number.isInteger(frame) || frame < 0 || frame >= comp.frameCount)
      passageError(
        "comp-probe-frame",
        `Frame ${frame} is outside 0–${comp.frameCount - 1}`,
        { path: "frame" },
      );
    const region = probeRegion(comp, request);
    const effects = layer!.effects ?? [];
    let sampled = effects.length;
    if (request.forKey !== undefined) {
      sampled = effects.findIndex((e) => e.id === request.forKey);
      if (sampled < 0 || effects[sampled]!.effect !== "grade.key")
        passageError(
          "comp-probe-key",
          `Layer "${layer!.id}" has no grade.key effect "${request.forKey}"`,
          { path: "for-key" },
        );
    }
    const chromaStages = effects.flatMap((effect, i) =>
      effect.effect === "grade.chroma" && effect.enabled !== false ? [i] : [],
    );
    // Stage k renders the first k effects (as composited, for the means).
    const stageVariants = Array.from({ length: effects.length + 1 }, (_, k) =>
      isolateLayer(comp, layer!.id, request.isolate, (l) =>
        l.id === layer!.id
          ? ({ ...l, effects: effects.slice(0, k) } as typeof l)
          : l,
      ),
    );
    // The layer's straight value entering a stage, as a key reads it (no
    // opacity, blend or background): each grade.chroma's, then the
    // suggestion's.
    const straightVariants = [...chromaStages, sampled].map((stage) =>
      keyInputComposition(
        comp,
        layer!.id,
        request.isolate,
        effects.slice(0, stage),
      ),
    );
    // Stage variants are read as channel sums; the straight ones keep their
    // transparent root and are read whole.
    const readings = await renderLayerRegions(
      loaded,
      [
        ...stageVariants.map((composition) => ({
          composition,
          preserveAlpha: false,
          read: "sums" as const,
        })),
        ...straightVariants.map((composition) => ({
          composition,
          preserveAlpha: true,
          read: "bytes" as const,
        })),
      ],
      [{ frame, region }],
      backend,
      { ...options, cacheDirectoryPrefix: "composition-probe-vite-" },
    );
    const sums = readings
      .slice(0, stageVariants.length)
      .map((r) => r[0] as [number, number, number]);
    const reductions = new Map(
      chromaStages.map((stage, i) => [
        stage,
        gamutReduction(
          comp,
          layer!.id,
          frame,
          stage,
          readings[stageVariants.length + i]![0] as Buffer,
        ),
      ]),
    );
    const last = readings.at(-1)![0] as Buffer;
    const count = region.width * region.height;
    const stageName = (k: number) =>
      k === 0 ? "input" : `effects[${effects[k - 1]!.id}]`;
    const stages = sums.map((sum, k) => {
      const mean = sum.map((value) => value / count);
      const coordinates = pixelCoordinates(
        mean.map((v) => v / 255) as [number, number, number],
      );
      return {
        stage: stageName(k),
        ...(k === 0 ? {} : { effect: effects[k - 1]!.effect }),
        bytes: mean.map((v) => round(v)),
        coordinates: {
          encoded: coordinates.encoded.map(round),
          linear: coordinates.linear.map(round),
          hsl: coordinates.hsl.map(round),
          lab: coordinates.lab.map(round),
          oklab: coordinates.oklab.map(round),
        },
        ...(reductions.has(k - 1)
          ? { gamutReduced: reductions.get(k - 1)! }
          : {}),
      };
    });
    const pixels = {
      width: region.width,
      height: region.height,
      rgba: last,
    };
    // No suggestions when the region holds none of the layer's pixels (a
    // probe of the background still reports its stages).
    const covered = pixels.rgba.some((value, i) => i % 4 === 3 && value > 0);
    const qualifier = covered ? suggestQualifier(pixels) : null;
    const samples = covered ? suggestSampledKey(pixels) : null;
    return {
      schema: COLOR_PROBE_VERSION,
      composition: comp.id,
      layer: layer!.id,
      frame,
      backend,
      isolate: request.isolate !== false,
      region,
      pixels: count,
      stages,
      qualifier: qualifier && {
        ...qualifier,
        hue: qualifier.hue && {
          center: round(qualifier.hue.center),
          width: round(qualifier.hue.width),
          softness: round(qualifier.hue.softness),
        },
        saturation: mapRound(qualifier.saturation),
        luminance: mapRound(qualifier.luminance),
      },
      // CG6: the suggestions as `grade.key` parameters (contract bounds),
      // from the layer's straight value entering this stage.
      suggestionStage: stageName(sampled),
      gradeKey: qualifier && {
        qualifier: KEY_QUALIFIERS.hsl,
        hueCenter: round(qualifier.hue?.center ?? 0),
        hueWidth: round(Math.min(360, qualifier.hue?.width ?? 360)),
        hueSoftness: round(Math.min(180, qualifier.hue?.softness ?? 0)),
        saturationMin: round(qualifier.saturation.min),
        saturationMax: round(qualifier.saturation.max),
        saturationSoftness: round(Math.min(1, qualifier.saturation.softness)),
        luminanceMin: round(qualifier.luminance.min),
        luminanceMax: round(qualifier.luminance.max),
        luminanceSoftness: round(Math.min(1, qualifier.luminance.softness)),
      },
      gradeKeySampled: samples && {
        qualifier: KEY_QUALIFIERS.sampled,
        sampleCount: samples.samples.length,
        ...Object.fromEntries(
          samples.samples.map((hex, i) => [`sample${i + 1}`, hex]),
        ),
        sampleRadius: round(Math.min(1, samples.radius)),
        sampleSoftness: round(Math.min(1, samples.softness)),
      },
    };
  } finally {
    owner.dispose();
  }
}

/**
 * CGT T3: how many of a stage's input pixels (straight RGBA8) ask
 * `grade.chroma` for more chroma than the working gamut holds, of those the
 * layer covers. The stage's value is read at 8 bits, and before any
 * `grade.key` mixes the result.
 */
function gamutReduction(
  comp: Composition,
  layerId: string,
  frame: number,
  stage: number,
  rgba: Buffer,
) {
  const workingSpace = compositionWorkingSpace(comp);
  const effect = evaluateComp(comp, frame).layers.find((l) => l.id === layerId)!
    .effects[stage]!;
  const op = floatGradeOp("grade.chroma", effect.params as never, {
    workingSpace,
  });
  const toWorking = displayToWorking(workingSpace);
  const reducedColors = new Map<number, boolean>();
  let covered = 0,
    pixels = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (!rgba[i + 3]) continue;
    covered++;
    const color = rgba.readUIntBE(i, 3);
    let reduced = reducedColors.get(color);
    if (reduced === undefined) {
      reduced =
        op?.gamutReduced?.(
          toWorking.apply([
            rgba[i]! / 255,
            rgba[i + 1]! / 255,
            rgba[i + 2]! / 255,
          ]),
        ) ?? false;
      reducedColors.set(color, reduced);
    }
    if (reduced) pixels++;
  }
  return { pixels, fraction: covered ? round(pixels / covered) : 0 };
}

const mapRound = (value: { min: number; max: number; softness: number }) => ({
  min: round(value.min),
  max: round(value.max),
  softness: round(value.softness),
});

function probeRegion(comp: Composition, request: ColorProbeRequest): Region {
  let region: Region;
  if (request.region) region = request.region;
  else if (request.at) {
    const r = request.radius ?? 0;
    region = {
      x: request.at[0] - r,
      y: request.at[1] - r,
      width: 2 * r + 1,
      height: 2 * r + 1,
    };
  } else
    passageError(
      "comp-probe-region",
      "Give --at x,y (optionally --radius) or --region x,y,w,h",
      { path: "at" },
    );
  if (
    ![region!.x, region!.y, region!.width, region!.height].every(
      Number.isInteger,
    ) ||
    region!.x < 0 ||
    region!.y < 0 ||
    region!.width < 1 ||
    region!.height < 1 ||
    region!.x + region!.width > comp.width ||
    region!.y + region!.height > comp.height
  )
    passageError(
      "comp-probe-region",
      `Probe region ${region!.x},${region!.y},${region!.width},${region!.height} must be whole pixels inside the ${comp.width}x${comp.height} frame`,
      { path: "region" },
    );
  if (region!.width * region!.height > MAX_PROBE_REGION_PIXELS)
    passageError(
      "comp-probe-region",
      `Probe region ${region!.width}x${region!.height} has ${region!.width * region!.height} pixels; the limit is ${MAX_PROBE_REGION_PIXELS} (3840x2160)`,
      { path: "region" },
    );
  return region!;
}
