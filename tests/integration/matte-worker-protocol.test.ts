/**
 * CGT T5 W1: the real Python CLI (fake adapter, no weights) against the shared
 * schema, and its matte read back through the composition media path.
 */
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readSkinMatte } from "../../packages/animation-engine/src/composition-color-skin.ts";
import { openColorClip } from "../../packages/animation-engine/src/composition-color-frames.ts";
import {
  MattePreparedResponseSchema,
  MatteWorkerFailureSchema,
} from "../../packages/scene-contract/src/matte-worker.ts";
import {
  CGA_SYNTHETIC,
  writeCgaClip,
} from "../../benchmarks/fixtures/color/cga-synthetic.ts";

const run = promisify(execFile);
const python = resolve(".venv/bin/python");
const { width: W, height: H } = CGA_SYNTHETIC;
const FRAMES = 6;
/** A warm square that moves 5 px per frame, on a cool background. */
const warm = (index: number, x: number, y: number) =>
  x >= 10 + index * 5 && x < 40 + index * 5 && y >= 30 && y < 70;

let directory: string;
let clip: string;

async function worker(...args: string[]) {
  const invocation = ["-m", "still_shift_matte.cli", "prepare", ...args];
  try {
    const { stdout } = await run(python, invocation);
    return { exitCode: 0, value: JSON.parse(stdout) as unknown };
  } catch (error) {
    const failure = error as { code: number; stdout: string };
    if (typeof failure.stdout !== "string" || !failure.stdout) throw error;
    return {
      exitCode: failure.code,
      value: JSON.parse(failure.stdout) as unknown,
    };
  }
}
const request = (input: string, shots: string) => [
  ...["--input", input, "--kind", "skin", "--shots", shots],
  ...["--adapter", "fake", "--cache-dir", join(directory, "mattes")],
];

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "still-shift-matte-protocol-"));
  clip = join(directory, "clip.mkv");
  await writeCgaClip(
    clip,
    Array.from({ length: FRAMES }, (_, index) => {
      const rgba = new Uint8Array(W * H * 4);
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++)
          rgba.set(
            // The last two frames are the second shot and have no warm pixels.
            index < 4 && warm(index, x, y)
              ? [214, 160, 150, 255]
              : [70, 80, 95, 255],
            (y * W + x) * 4,
          );
      return rgba;
    }),
  );
});

afterAll(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
});

describe("Python matte worker response contract", () => {
  it("prepares, caches and pins a matte the engine reads frame for frame", async () => {
    const first = await worker(...request(clip, "0:4,4:6"));
    const second = await worker(...request(clip, "0:4,4:6"));
    expect([first.exitCode, second.exitCode]).toEqual([0, 0]);
    const prepared = MattePreparedResponseSchema.parse(first.value);
    const cached = MattePreparedResponseSchema.parse(second.value);
    // Strict in both directions: the worker sends no field the schema drops.
    expect(prepared).toEqual(first.value);
    expect([prepared.cacheStatus, cached.cacheStatus]).toEqual(["miss", "hit"]);
    expect(cached.sequence).toEqual(prepared.sequence);
    expect(cached.shots).toEqual(prepared.shots);
    expect(prepared.shots).toMatchObject([
      { status: "written", seedFrame: 2 },
      { status: "rejected", reason: "seed-too-small", seedPixels: 0 },
    ]);

    const { probe } = await openColorClip(clip);
    expect(prepared.sourceHash).toBe(probe.sourceHash);
    expect(prepared.sequence).toMatchObject({
      width: probe.width,
      height: probe.height,
      frameCount: probe.frameCount,
    });
    const mattes = await readSkinMatte(
      {
        ...prepared.sequence,
        id: "skin-matte",
        type: "sequence",
        frameRate: probe.frameRate,
        color: {
          primaries: "bt709",
          transfer: "iec61966-2-1",
          matrix: "gbr",
          range: "pc",
        },
      },
      Array.from({ length: FRAMES }, (_, index) => index),
      { cacheDirectory: join(directory, "media") },
    );
    for (const [index, matte] of mattes) {
      const expected = new Uint8Array(W * H);
      if (index < 4)
        for (let y = 0; y < H; y++)
          for (let x = 0; x < W; x++)
            if (warm(index, x, y)) expected[y * W + x] = 255;
      expect(Buffer.compare(matte, expected), `frame ${index}`).toBe(0);
    }
    expect(mattes.size).toBe(FRAMES);
  });

  it("reports failures on the shared contract", async () => {
    const text = join(directory, "text.mp4");
    await writeFile(text, "not a video");
    const cases = [
      ["INPUT_UNREADABLE", join(directory, "missing.mp4"), "0:6"],
      ["INPUT_DECODE_FAILED", text, "0:6"],
      ["SHOTS_INVALID", clip, "0:4"],
      ["SHOTS_INVALID", clip, "0:4,5:6"],
    ] as const;
    const results = await Promise.all(
      cases.map(([, input, shots]) => worker(...request(input, shots))),
    );
    for (const [index, { exitCode, value }] of results.entries()) {
      expect(exitCode).toBe(2);
      expect(MatteWorkerFailureSchema.parse(value).error.code).toBe(
        cases[index]![0],
      );
    }
  });
});
