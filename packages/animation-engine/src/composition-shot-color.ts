/**
 * CG10a: the pixel evidence for the skin and shot colour lint rules
 * (`shot-color.ts` in renderer-core). Runs only when the lint policy declares
 * `shotColor` and lint measures pixels.
 *
 * Each shot is sampled at five frames inside it, as T1 samples a product. On
 * each frame the footage layer is rendered alone twice, before its grade (its
 * effects, and those of its parents and content) and after it, and the skin
 * matte once, all in composition space by the export renderer. Skin is T4's core (matte ≥ 128, eroded) and mean CIELAB;
 * tone is T4's `shotTone` over every pixel the footage covers.
 *
 * Memory: frames are read in batches and reduced to sums at once, so what is
 * held does not grow with the shot count (see `SHOT_COLOR_FRAME_BYTES`).
 */
import { dirname, resolve } from "node:path";
import {
  declaresShotColor,
  resolveCompositionQualityPolicy,
  shotColorGradeLayers,
  PassageError,
  passageDiagnostics,
  type CompositionQualityPolicy,
  type ShotColorEvidence,
  type ShotColorShotEvidence,
  type ShotColorSide,
} from "@still-shift/renderer-core";
import type { Composition } from "@still-shift/scene-contract";
import { BT709_LUMA, productSampleFrames } from "@still-shift/color-science";
import { passageError } from "../../renderer-core/src/passage-diagnostics.ts";
import { compositionMediaFrameDependencies } from "../../renderer-core/src/composition/render/graphs.ts";
import {
  withRendererPage,
  type RendererPageOptions,
} from "./composition-browser-page.ts";
import { keyInputComposition } from "./composition-color-isolate.ts";
import { colorStatisticsAccumulator } from "./composition-color-measure.ts";
import { shotTone } from "./composition-color-match.ts";
import { readLayerRegions } from "./composition-color-regions.ts";
import { meanCoreLab, skinCore } from "./composition-color-skin.ts";
import {
  prepareCompositionMedia,
  type CompositionMediaPreparationOptions,
} from "./composition-media.ts";
import type { LoadedComposition } from "./composition-render.ts";

/** Frames sampled per shot (within 0.08 Δab of the whole shot on LST121). */
export const SHOT_COLOR_SAMPLES = 5;
/**
 * Batch budget for what Node holds: a batch's pixels, their base64 text and
 * the skin cores. The browser's own copies and the message between the two
 * processes are not counted, so total memory use is higher.
 */
export const SHOT_COLOR_FRAME_BYTES = 128 * 1024 * 1024;

/**
 * Frames read per batch: RGBA8 pixels plus their base64 copy, beside the skin
 * core (one byte per pixel) kept for every sample of the shot. 0 when not
 * even one frame fits.
 */
export function shotColorBatchFrames(width: number, height: number) {
  const pixels = width * height;
  return Math.max(
    0,
    Math.min(
      SHOT_COLOR_SAMPLES,
      Math.floor(
        (SHOT_COLOR_FRAME_BYTES - SHOT_COLOR_SAMPLES * pixels) /
          (pixels * 4 * (1 + 4 / 3)),
      ),
    ),
  );
}

type Layer = Composition["layers"][number];

/**
 * The matte as `grade.key` reads one with `matteMode` 1: the layer drawn over
 * black, also when it is hidden.
 */
export function skinMatteComposition(
  comp: Composition,
  id: string,
): Composition {
  const parentOf = new Map(
    comp.layers.map((layer) => [layer.id, layer.parent]),
  );
  const shown = new Set<string>();
  for (let at: string | undefined = id; at; at = parentOf.get(at))
    shown.add(at);
  const layer = comp.layers.find((candidate) => candidate.id === id)!;
  const isolated = keyInputComposition(comp, id, true, layer.effects ?? []);
  return {
    ...isolated,
    background: "#000000",
    // `solo` on another layer would hide the matte here; a slot ignores it.
    layers: isolated.layers.map(({ solo: _solo, ...candidate }) =>
      shown.has(candidate.id)
        ? ({ ...candidate, enabled: true } as Layer)
        : (candidate as Layer),
    ),
  };
}

/**
 * The footage before its grade. The effects are switched off, not removed:
 * an expression or driver on a removed effect would make the copy invalid.
 */
export function ungradedComposition(
  comp: Composition,
  id: string,
): Composition {
  const graded = shotColorGradeLayers(comp, id);
  const off = (layer: Layer): Layer =>
    graded.has(layer) && layer.effects
      ? ({
          ...layer,
          effects: layer.effects.map((effect) => ({
            ...effect,
            enabled: false,
          })),
        } as Layer)
      : layer;
  return {
    ...comp,
    layers: comp.layers.map(off),
    ...(comp.precomps
      ? {
          precomps: comp.precomps.map((precomp) => ({
            ...precomp,
            layers: precomp.layers.map(off),
          })),
        }
      : {}),
  };
}

/** Whether the prepared media holds every source frame `frames` draw. */
function preparedFor(
  comp: Composition,
  frames: readonly number[],
  prepared: LoadedComposition["preparedMedia"],
) {
  const held = new Set(
    prepared?.frames.map(({ asset, ordinal }) => `${asset}:${ordinal}`),
  );
  return frames.every((frame) =>
    [...compositionMediaFrameDependencies(comp, frame, { cull: false })].every(
      ([asset, ordinals]) =>
        [...ordinals].every((ordinal) => held.has(`${asset}:${ordinal}`)),
    ),
  );
}

/**
 * Whether the matte draws the same source frames as the footage. Sources of
 * equal length are taken as paired, as `comp auto-color` writes a matte; a
 * still has no timing.
 */
export function matteTiming(
  comp: Composition,
  footage: string,
  matte: Composition,
  frames: readonly number[],
): ShotColorShotEvidence["matteTiming"] {
  // Without the grade: a matte it reads is not part of the picture.
  const ungraded = ungradedComposition(comp, footage);
  const picture = keyInputComposition(
    ungraded,
    footage,
    true,
    ungraded.layers.find(({ id }) => id === footage)!.effects ?? [],
  );
  const length = (id: string) => {
    const asset = comp.assets.find((candidate) => candidate.id === id);
    return asset && "frameCount" in asset ? asset.frameCount : undefined;
  };
  let timing: ShotColorShotEvidence["matteTiming"];
  for (const frame of frames) {
    const [drawn, marked] = [picture, matte].map((composition) => [
      ...compositionMediaFrameDependencies(composition, frame, { cull: false }),
    ]);
    if (!drawn!.length || !marked!.length) continue;
    const [[asset, shown]] = drawn as [[string, Set<number>]],
      [[matteAsset, read]] = marked as [[string, Set<number>]];
    if (
      drawn!.length > 1 ||
      marked!.length > 1 ||
      length(asset) !== length(matteAsset)
    )
      timing ??= "unknown";
    else if (
      shown.size !== read.size ||
      [...shown].some((ordinal) => !read.has(ordinal))
    )
      return "differs";
  }
  return timing;
}

/**
 * Largest difference between a matte pixel's channels. Lossy 4:2:0 video
 * leaves gray 1–2 codes off; a picture that is not a matte is far beyond this.
 */
export const SKIN_MATTE_CHANNEL_SPREAD = 8;

/** The matte's luma per pixel, as `grade.key` reads it; refuses a coloured one. */
export function matteGray(rgba: Uint8Array, id: string, frame: number) {
  const gray = new Uint8Array(rgba.length / 4);
  for (let i = 0; i < gray.length; i++) {
    const r = rgba[i * 4]!,
      g = rgba[i * 4 + 1]!,
      b = rgba[i * 4 + 2]!;
    if (Math.max(r, g, b) - Math.min(r, g, b) > SKIN_MATTE_CHANNEL_SPREAD)
      passageError(
        "comp-lint-shot-color",
        `Skin matte "${id}" is not gray on frame ${frame}`,
        { path: "shotColor.skin.matte" },
      );
    gray[i] = Math.round(
      BT709_LUMA[0] * r + BT709_LUMA[1] * g + BT709_LUMA[2] * b,
    );
  }
  return gray;
}

/** The pixels the layer fully covers; the frame itself when that is all. */
export function coveredPixels(rgba: Uint8Array): Uint8Array {
  let count = 0;
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] === 255) count++;
  if (count * 4 === rgba.length) return rgba;
  const out = new Uint8Array(count * 4);
  for (let i = 0, at = 0; i < rgba.length; i += 4)
    if (rgba[i + 3] === 255) {
      out.set(rgba.subarray(i, i + 4), at);
      at += 4;
    }
  return out;
}

/** Skin and tone of one side of a shot, one frame at a time. */
export function shotSideAccumulator() {
  // Rows of one pixel: only the covered pixels are left, in no shape.
  const tone = colorStatisticsAccumulator(1, { step: 1 });
  const lab = [0, 0, 0];
  let skinPixels = 0,
    covered = 0,
    coveredFrames = 0;
  return {
    add(rgba: Uint8Array, core: Uint8Array | undefined, ordinal: number) {
      const pixels = coveredPixels(rgba);
      if (pixels.length) {
        tone.add({ ordinal, rgba: pixels });
        covered += pixels.length / 4;
        coveredFrames++;
      }
      if (!core) return;
      const drawn =
        pixels === rgba
          ? core
          : core.map((value, i) => (rgba[i * 4 + 3] === 255 ? value : 0));
      const mean = meanCoreLab([{ rgba, core: drawn }]);
      skinPixels += mean.pixels;
      mean.lab.forEach((value, i) => (lab[i]! += value * mean.pixels));
    },
    finish() {
      const measured = covered ? shotTone(tone.finish()) : null;
      const side: ShotColorSide = {
        skin: skinPixels
          ? (lab.map((value) => value / skinPixels) as [number, number, number])
          : null,
        tone: measured && {
          luma: measured.luma[1],
          neutral: measured.neutral,
          saturation: measured.saturation,
        },
      };
      return { side, skinPixels, covered, coveredFrames };
    },
  };
}

/**
 * The policy with `shotColorEvidence` when it (or the composition's saved
 * reading policy) declares `shotColor`; otherwise the policy as given.
 */
export async function withShotColorEvidence(
  loaded: LoadedComposition,
  input: string,
  policy: CompositionQualityPolicy,
  options: Omit<RendererPageOptions, "cacheDirectoryPrefix"> &
    CompositionMediaPreparationOptions & { backend: "canvas2d" | "webgl2" },
): Promise<CompositionQualityPolicy> {
  const comp = loaded.composition;
  if (!declaresShotColor(policy, comp.metadata?.readingPolicy)) return policy;
  let resolved;
  try {
    resolved = resolveCompositionQualityPolicy(comp, policy);
  } catch (error) {
    // The same diagnostics the analysis itself would report.
    throw new PassageError(passageDiagnostics(error));
  }
  const shotColor = resolved.shotColor!;
  const unmeasured = (reason: string): CompositionQualityPolicy => ({
    ...policy,
    shotColorEvidence: { shots: {}, unmeasured: reason },
  });
  const batch = shotColorBatchFrames(comp.width, comp.height);
  if (!batch)
    return unmeasured(
      `one ${comp.width}x${comp.height} frame does not fit the ${SHOT_COLOR_FRAME_BYTES / 1024 / 1024} MiB measuring budget.`,
    );
  if (loaded.preparedNative3D)
    return unmeasured("native 3D compositions are not supported.");

  const footageShots = resolved.shots.flatMap((shot) =>
    Object.hasOwn(shotColor.footage, shot.id)
      ? [
          {
            ...shot,
            frames: productSampleFrames(
              shot.start,
              shot.end,
              SHOT_COLOR_SAMPLES,
            ),
          },
        ]
      : [],
  );
  const matteComposition =
    shotColor.skin && skinMatteComposition(comp, shotColor.skin.matte);
  // Loading prepares only frames the composition shows; a hidden matte that no
  // effect reads has none, so its own composition is prepared then.
  const matteMedia =
    matteComposition &&
    (preparedFor(
      matteComposition,
      footageShots.flatMap((shot) => shot.frames),
      loaded.preparedMedia,
    )
      ? { assetPaths: {}, preparedMedia: loaded.preparedMedia }
      : await prepareCompositionMedia(
          matteComposition,
          dirname(resolve(input)),
          options,
        ));
  const region = { x: 0, y: 0, width: comp.width, height: comp.height };
  const shots: ShotColorEvidence["shots"] = {};
  await withRendererPage(
    { ...loaded.assetPaths, ...matteMedia?.assetPaths },
    { ...options, cacheDirectoryPrefix: "composition-shot-color-vite-" },
    async (page) => {
      for (const shot of footageShots) {
        const footage = shotColor.footage[shot.id]!;
        const { frames } = shot;
        /** Render one composition's sampled frames, a batch at a time. */
        const read = async (
          composition: Composition,
          preserveAlpha: boolean,
          preparedMedia: LoadedComposition["preparedMedia"],
          use: (rgba: Uint8Array, index: number) => void,
        ) => {
          for (let from = 0; from < frames.length; from += batch) {
            options.signal?.throwIfAborted();
            const [readings] = await readLayerRegions(
              page,
              preparedMedia,
              [{ composition, preserveAlpha, read: "bytes" }],
              frames
                .slice(from, from + batch)
                .map((frame) => ({ frame, region })),
              options.backend,
            );
            readings!.forEach((rgba, i) => use(rgba as Buffer, from + i));
          }
        };
        const cores: Uint8Array[] = [];
        if (matteComposition)
          await read(
            matteComposition,
            false,
            matteMedia!.preparedMedia,
            (rgba, i) => {
              cores[i] = skinCore(
                matteGray(rgba, shotColor.skin!.matte, frames[i]!),
                comp.width,
                comp.height,
              );
            },
          );
        const side = async (from: Composition) => {
          const sums = shotSideAccumulator();
          const { effects } = from.layers.find(({ id }) => id === footage)!;
          await read(
            keyInputComposition(from, footage, true, effects ?? []),
            true,
            loaded.preparedMedia,
            (rgba, i) => sums.add(rgba, cores[i], frames[i]!),
          );
          return sums.finish();
        };
        const source = await side(ungradedComposition(comp, footage));
        const graded = await side(comp);
        const timing =
          matteComposition &&
          matteTiming(comp, footage, matteComposition, frames);
        shots[shot.id] = {
          sampledFrames: frames,
          coveredFrames: source.coveredFrames,
          skinPixels: source.skinPixels,
          coveredPixels: [source.covered, graded.covered],
          ...(timing ? { matteTiming: timing } : {}),
          source: source.side,
          graded: graded.side,
        } satisfies ShotColorShotEvidence;
      }
    },
  );
  return { ...policy, shotColorEvidence: { shots } };
}
