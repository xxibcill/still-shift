/**
 * CGT T5 `comp matte-flicker` (engine plan, decision 18): how much edge
 * flicker a matted correction adds in each shot.
 *
 * The composition is rendered as it is and with the correction switched off.
 * The matte worker compares the two along the matte's edge. A shot above the
 * limit is flagged for a person to look at, with a before | after close-up; it
 * has not failed.
 */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  CompositionSchema,
  type Composition,
  type CompositionAsset,
} from "@still-shift/scene-contract";
import { passageError } from "../../renderer-core/src/passage-diagnostics.ts";
import type { CompositionBackend } from "../../renderer-core/src/index.ts";
import type { MatteFlickerResult } from "../../scene-contract/src/matte-worker.ts";
import { findColorShots } from "./composition-auto-color.ts";
import { openColorClip } from "./composition-color-frames.ts";
import { measureMatteFlicker } from "./composition-color-matte.ts";
import { SKIN_MATCH_CDL_ID, SKIN_MATTE_ID } from "./composition-color-skin.ts";
import { renderComposition } from "./composition-render.ts";

export const MATTE_FLICKER_REPORT_VERSION = "still-shift-matte-flicker-1";

export type MatteFlickerRequest = {
  /** The composition with the matted correction. */
  input: string;
  /** A new folder for the report and the close-ups. */
  output: string;
  /** The correction to switch off for "before" (default: skin matching). */
  effect?: string | undefined;
  /** Or the composition without it, for a hold built from layers. */
  before?: string | undefined;
  /** The matte's sequence asset (default: skin matching's). */
  matte?: string | undefined;
  /** Default: the hard cuts of the composition's video. */
  shots?: readonly (readonly [number, number])[] | undefined;
  backend?: CompositionBackend | undefined;
  signal?: AbortSignal | undefined;
  progress?: ((message: string) => void) | undefined;
};

export type MatteFlickerReport = Omit<
  MatteFlickerResult,
  "protocolVersion" | "status"
> & {
  schemaVersion: typeof MATTE_FLICKER_REPORT_VERSION;
  input: string;
  before: { composition: string } | { withoutEffect: string };
  matte: { asset: string; sha256: string };
  /** Shot numbers from 1, as the close-ups are named. */
  flaggedShots: number[];
};

const fail = (message: string, path: string): never =>
  passageError("comp-matte-flicker", message, { path });

/** The composition with asset paths that hold from any folder. */
async function readComposition(path: string): Promise<Composition> {
  const composition = CompositionSchema.parse(
    JSON.parse(await readFile(path, "utf8")),
  );
  const place = (asset: string) => resolve(dirname(path), asset);
  return {
    ...composition,
    assets: composition.assets.map((asset) => ({
      ...asset,
      ...("path" in asset ? { path: place(asset.path) } : {}),
      ...("manifestPath" in asset
        ? { manifestPath: place(asset.manifestPath) }
        : {}),
    })) as CompositionAsset[],
  };
}

function withoutEffect(composition: Composition, id: string): Composition {
  let found = false;
  const layers = composition.layers.map((layer) => {
    if (!("effects" in layer) || !layer.effects?.some((e) => e.id === id))
      return layer;
    found = true;
    return {
      ...layer,
      effects: layer.effects.map((effect) =>
        effect.id === id ? { ...effect, enabled: false } : effect,
      ),
    };
  });
  if (!found)
    fail(
      `No layer has the effect ${id}; name the matted correction with --effect, or give --before`,
      "effect",
    );
  return { ...composition, layers } as Composition;
}

/** The matte as frames of the composition: one per frame, the same size. */
function matteSequence(composition: Composition, id: string) {
  const asset = composition.assets.find((candidate) => candidate.id === id);
  if (asset?.type !== "sequence")
    return fail(`The composition has no matte sequence ${id}`, "matte");
  if (
    asset.firstFrame !== 0 ||
    asset.frameCount !== composition.frameCount ||
    asset.width !== composition.width ||
    asset.height !== composition.height
  )
    fail(
      `The matte ${id} must have one frame per composition frame, at the composition's size`,
      "matte",
    );
  return asset;
}

async function detectShots(composition: Composition, signal?: AbortSignal) {
  const videos = composition.assets.filter((asset) => asset.type === "video");
  const [video] = videos;
  if (
    videos.length !== 1 ||
    !video ||
    video.frameCount !== composition.frameCount
  )
    return fail(
      "Shots are detected only when one video fills the composition frame for frame; give --shots",
      "shots",
    );
  return findColorShots(await openColorClip(video.path, { signal }), signal);
}

export async function reviewMatteFlicker(
  request: MatteFlickerRequest,
): Promise<MatteFlickerReport> {
  const { signal } = request;
  const progress = request.progress ?? (() => {});
  const input = resolve(request.input);
  const output = resolve(request.output);
  const effect = request.effect ?? SKIN_MATCH_CDL_ID;
  const after = await readComposition(input);
  const before = request.before
    ? await readComposition(resolve(request.before))
    : withoutEffect(after, effect);
  const matte = matteSequence(after, request.matte ?? SKIN_MATTE_ID);
  if (!request.shots) progress("detecting shots");
  const shots = request.shots ?? (await detectShots(after, signal));
  try {
    await mkdir(dirname(output), { recursive: true });
    await mkdir(output, { recursive: false });
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    fail(
      code === "EEXIST"
        ? `${output} must be a new folder`
        : `${output} cannot be made (${code})`,
      "output",
    );
  }
  const work = join(output, ".frames");
  try {
    const render = async (name: string, composition: Composition) => {
      progress(`rendering ${name} (${composition.frameCount} frames)`);
      const folder = join(work, name);
      await mkdir(folder, { recursive: true });
      const path = join(work, `${name}.composition.json`);
      await writeFile(path, JSON.stringify(composition));
      const outputPath = join(folder, "frame.%06d.png");
      await renderComposition({
        compositionPath: path,
        outputPath,
        format: "png8",
        backend: request.backend ?? "canvas2d",
        signal,
      });
      return outputPath;
    };
    const plain = await render("before", before);
    const matted = await render("after", after);
    progress("measuring edge flicker");
    const { fps } = after;
    const measured = await measureMatteFlicker(
      {
        before: plain,
        after: matted,
        matte: matte.path,
        shots,
        frameRate: String(fps),
        output,
      },
      signal,
    );
    const report: MatteFlickerReport = {
      schemaVersion: MATTE_FLICKER_REPORT_VERSION,
      input,
      before: request.before
        ? { composition: resolve(request.before) }
        : { withoutEffect: effect },
      matte: { asset: matte.id, sha256: matte.sha256 },
      flagAbove: measured.flagAbove,
      flowModel: measured.flowModel,
      device: measured.device,
      flaggedShots: measured.shots.flatMap(({ flagged }, i) =>
        flagged ? [i + 1] : [],
      ),
      shots: measured.shots,
    };
    await writeFile(
      join(output, "matte-flicker.json"),
      JSON.stringify(report, null, 2) + "\n",
      { flag: "wx" },
    );
    await rm(work, { recursive: true, force: true });
    return report;
  } catch (error) {
    // This run made the folder, so a failed run leaves nothing behind.
    await rm(output, { recursive: true, force: true });
    throw error;
  }
}
