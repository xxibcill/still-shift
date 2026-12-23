/**
 * CGT T5: the local matte worker (`services/matte-worker`). It makes a clip's
 * skin matte for `comp auto-color --skin-matte auto`, and measures the edge
 * flicker a matte adds for `comp matte-flicker`.
 *
 * The worker caches mattes. Their frames are copied out of the cache, so a
 * composition that reads them does not depend on it.
 */
import { access, copyFile, mkdir } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { runProcess } from "@still-shift/execution-runtime/subprocess";
import { passageError } from "../../renderer-core/src/passage-diagnostics.ts";
import {
  parseMatteWorkerResponse,
  type MatteWorkerResponse,
} from "../../scene-contract/src/matte-worker.ts";
import { compositionSequenceFramePath } from "./composition-media-sequence.ts";

/** The value of `--skin-matte` and `--skin-reference-matte` that asks for one. */
export const AUTO_MATTE = "auto";

const projectRoot = resolve(import.meta.dirname, "../../..");

type Source = {
  path: string;
  width: number;
  height: number;
  shots: readonly (readonly [number, number])[];
};

/** Run one worker command; `option` names the CLI option in failures. */
async function runMatteWorker<Status extends "prepared" | "measured">(
  args: string[],
  status: Status,
  option: string,
  signal?: AbortSignal,
): Promise<Extract<MatteWorkerResponse, { status: Status }>> {
  const fail = (message: string): never =>
    passageError("comp-matte-worker", message, { path: option });
  const command = join(projectRoot, ".venv/bin/still-shift-matte");
  await access(command).catch(() =>
    fail(
      "The matte worker is not installed; run `still-shift setup matte` (in a repository checkout, `uv sync --frozen`)",
    ),
  );
  const { stdout } = await runProcess(command, args, {
    signal,
    maxBuffer: 16 * 1024 * 1024,
  }).catch((error: { stdout?: unknown }) => {
    signal?.throwIfAborted();
    // A failure is reported on stdout with exit code 2.
    return { stdout: typeof error.stdout === "string" ? error.stdout : "" };
  });
  let value: unknown;
  try {
    value = JSON.parse(stdout);
  } catch {
    value = undefined;
  }
  const response = parseMatteWorkerResponse(value);
  if (response.status === "failed") {
    const { code, message, context } = response.error;
    const reason = context?.reason ? `: ${String(context.reason)}` : "";
    return fail(`The matte worker failed (${code}): ${message}${reason}`);
  }
  if (response.status !== status)
    fail(`The matte worker answered with ${response.status}`);
  return response as Extract<MatteWorkerResponse, { status: Status }>;
}

const shotList = (shots: Source["shots"]) =>
  shots.map((shot) => shot.join(":")).join(",");

/** Make (or read from the cache) a skin matte for every frame of `source`. */
async function prepareSkinMatte(
  source: Source,
  option: string,
  signal?: AbortSignal,
) {
  const response = await runMatteWorker(
    [
      "prepare",
      ...["--input", source.path],
      ...["--kind", "skin"],
      ...["--shots", shotList(source.shots)],
      ...["--adapter", process.env.STILL_SHIFT_MATTE_ADAPTER ?? "skin-sam2.1"],
      ...["--device", process.env.STILL_SHIFT_MATTE_DEVICE ?? "cpu"],
    ],
    "prepared",
    option,
    signal,
  );
  const { width, height } = response.sequence;
  if (width !== source.width || height !== source.height)
    passageError(
      "comp-matte-worker",
      `The matte is ${width}x${height}; the source is ${source.width}x${source.height}`,
      { path: option },
    );
  return response;
}

/** Measure a matted correction's edge flicker on rendered frames. */
export const measureMatteFlicker = (
  request: {
    before: string;
    after: string;
    matte: string;
    shots: Source["shots"];
    frameRate: string;
    output: string;
  },
  signal?: AbortSignal,
) =>
  runMatteWorker(
    [
      "flicker",
      ...["--before", request.before],
      ...["--after", request.after],
      ...["--matte", request.matte],
      ...["--shots", shotList(request.shots)],
      ...["--frame-rate", request.frameRate],
      ...["--output", request.output],
      ...["--device", process.env.STILL_SHIFT_MATTE_DEVICE ?? "auto"],
      // The fake adapter's fixtures need no flow model either.
      ...(process.env.STILL_SHIFT_MATTE_ADAPTER === "fake"
        ? ["--flow", "still"]
        : []),
    ],
    "measured",
    "input",
    signal,
  );

/**
 * Make the clip's skin matte and copy its frames into the new folder
 * `directory`. Returns the copy's numbered pattern and the worker's result.
 */
export async function writeSkinMatte(
  source: Source,
  directory: string,
  signal?: AbortSignal,
) {
  const result = await prepareSkinMatte(source, "skin-matte", signal);
  const { path, frameCount } = result.sequence;
  await mkdir(dirname(directory), { recursive: true });
  await mkdir(directory, { recursive: false });
  for (let ordinal = 0; ordinal < frameCount; ordinal++) {
    signal?.throwIfAborted();
    const frame = compositionSequenceFramePath(path, ordinal);
    await copyFile(frame, join(directory, basename(frame)));
  }
  return { pattern: join(directory, basename(path)), result };
}

/** The skin mask of one still image: a path into the worker's cache. */
export async function stillSkinMask(
  still: Omit<Source, "shots">,
  signal?: AbortSignal,
) {
  const { shots, sequence } = await prepareSkinMatte(
    { ...still, shots: [[0, 1]] },
    "skin-reference-matte",
    signal,
  );
  const [shot] = shots;
  if (shot?.status === "rejected")
    passageError(
      "comp-matte-worker",
      `No usable skin was found in the reference still (${shot.reason}); pass a mask with --skin-reference-matte`,
      { path: "skin-reference-matte" },
    );
  return compositionSequenceFramePath(sequence.path, 0);
}
