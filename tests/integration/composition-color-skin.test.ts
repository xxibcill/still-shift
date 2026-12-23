/**
 * CGT T4 skin matching end to end: `comp auto-color --per-shot true` with a
 * skin matte sequence and a reference still on a synthetic two-shot clip.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CompositionSchema } from "@still-shift/scene-contract";
import { AutoColorReportSchema } from "@still-shift/animation-engine";
import { runCli } from "../../tools/still-shift-cli/src/cli.ts";
import { loadSkinReference } from "../../packages/animation-engine/src/composition-color-skin.ts";
import { encodeColorPng } from "../../packages/animation-engine/src/composition-color-png.ts";
import {
  CGA_SYNTHETIC,
  writeCgaClip,
} from "../../benchmarks/fixtures/color/cga-synthetic.ts";

const { width: W, height: H } = CGA_SYNTHETIC;
/** The skin square: 60 × 80 from (18, 40); its core is 40 × 60. */
const inSkin = (x: number, y: number) =>
  x >= 18 && x < 78 && y >= 40 && y < 120;

function picture(background: number[], skin: number[]) {
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      // A little texture so the adaptive solver has a tonal range.
      const t = ((x * 7 + y * 3) % 23) - 11;
      const base = inSkin(x, y) ? skin : background;
      rgba.set(
        [...base.map((v) => Math.max(0, Math.min(255, v + t))), 255],
        (y * W + x) * 4,
      );
    }
  return rgba;
}
const matte = () => {
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const v = inSkin(x, y) ? 255 : 0;
      rgba.set([v, v, v, 255], (y * W + x) * 4);
    }
  return rgba;
};

let root: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "cgt-t4-skin-"));
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});
async function run(args: string[]) {
  let stdout = "",
    stderr = "";
  const code = await runCli(["comp", ...args], {
    stdout: (value) => {
      stdout += value;
    },
    stderr: (value) => {
      stderr += value;
    },
  });
  return { code, stdout, stderr };
}
const failure = (stderr: string) =>
  JSON.parse(stderr.trim().split("\n").at(-1)!) as {
    diagnostics: { code: string; path: string }[];
  };
const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

/** A two-shot clip (a hard cut at frame 6), its matte and a reference. */
async function fixture(name: string, referenceSkin: number[]) {
  const dir = join(root, name);
  await mkdir(join(dir, "matte"), { recursive: true });
  const clip = join(dir, "clip.mkv");
  await writeCgaClip(clip, [
    ...Array.from({ length: 6 }, () => picture([70, 80, 95], [214, 160, 150])),
    ...Array.from({ length: 6 }, () =>
      picture([170, 175, 165], [200, 166, 134]),
    ),
  ]);
  for (let i = 0; i < 12; i++)
    await writeFile(
      join(dir, "matte", `m.${String(i).padStart(6, "0")}.png`),
      encodeColorPng(W, H, matte()),
    );
  const still = join(dir, "reference.png"),
    mask = join(dir, "reference-mask.png");
  await writeFile(
    still,
    encodeColorPng(W, H, picture([120, 120, 120], referenceSkin)),
  );
  await writeFile(mask, encodeColorPng(W, H, matte()));
  const args = (extra: string[] = []) => [
    "auto-color",
    "--input",
    clip,
    "--engine",
    "grade",
    "--per-shot",
    "true",
    "--frames",
    "6",
    "--skin-matte",
    join(dir, "matte", "m.%06d.png"),
    "--skin-reference",
    still,
    "--skin-reference-matte",
    mask,
    ...extra,
  ];
  return { dir, clip, still, mask, args };
}

describe("CGT T4 skin matching", () => {
  it("matches each shot's skin a*b* to the reference through the matte", async () => {
    // About 1.4 Δab from the first shot (hard matte) and far from the second.
    const f = await fixture("match", [212, 160, 150]);
    const composition = join(f.dir, "out.composition.json");
    const result = await run(
      f.args([
        "--write-composition",
        composition,
        "--output",
        join(f.dir, "out.mp4"),
      ]),
    );
    expect(result.code, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout).skin).toHaveLength(2);
    const report = AutoColorReportSchema.parse(
      JSON.parse(await readFile(join(f.dir, "out.auto-color.json"), "utf8")),
    );
    if (report.schemaVersion !== "still-shift-auto-color-report-2")
      throw Error("Expected report 2");
    const skin = report.temporal!.skin!;
    expect(skin.version).toBe("still-shift-skin-match-1");
    expect(skin.shots).toHaveLength(2);
    for (const shot of skin.shots) {
      // L* is held: the prediction keeps the shot's own lightness.
      expect(Math.abs(shot.predicted![0] - shot.before![0])).toBeLessThan(0.6);
      // Feathered exactly when the move exceeds 4 Δab (decision 15(a)).
      // Every corrected shot is feathered (owner, 2026-12-11).
      expect(shot.feathered).toBe(shot.correction > 0);
      if (shot.status === "matched")
        expect(shot.distanceAfter!).toBeLessThan(0.6);
      else {
        // Too far: moved by the bound, toward the reference.
        expect(shot.status).toBe("outside");
        expect(shot.correction).toBeCloseTo(6, 3);
        expect(
          Math.abs(shot.distanceAfter! - (shot.distanceBefore! - 6)),
        ).toBeLessThan(0.6);
      }
    }
    expect(skin.shots.some((shot) => shot.status === "matched")).toBe(true);
    // The composition binds the pinned matte to the held skin key.
    const parsed = CompositionSchema.parse(
      JSON.parse(await readFile(composition, "utf8")),
    );
    const matteAsset = parsed.assets.find((a) => a.id === "skin-matte");
    expect(matteAsset).toMatchObject({ type: "sequence", frameCount: 12 });
    expect(parsed.layers.find((l) => l.id === "skin-matte")).toMatchObject({
      type: "sequence",
      enabled: false,
    });
    const key = parsed.layers[0]!.effects!.find(
      (e) => e.id === "auto-skin-match-key",
    );
    expect(key).toMatchObject({
      effect: "grade.key",
      inputs: { matte: "skin-matte" },
    });
    expect(await exists(join(f.dir, "out.auto-color.skin-matte.json"))).toBe(
      true,
    );
    // The render agrees with the prediction (H.264 output, as tone matching).
    expect(report.output!.predictedRms).toBeLessThan(5);
  }, 120_000);

  it("feathers a far shot and bounds it at 6", async () => {
    // A reference far more yellow than either shot.
    const f = await fixture("far", [196, 170, 112]);
    const result = await run(
      f.args(["--write-composition", join(f.dir, "far.composition.json")]),
    );
    expect(result.code, result.stderr).toBe(0);
    const report = AutoColorReportSchema.parse(
      JSON.parse(
        await readFile(join(f.dir, "far.composition.auto-color.json"), "utf8"),
      ),
    );
    if (report.schemaVersion !== "still-shift-auto-color-report-2")
      throw Error("Expected report 2");
    const skin = report.temporal!.skin!;
    const far = skin.shots.filter((shot) => shot.distanceBefore! > 6);
    expect(far.length).toBeGreaterThan(0);
    for (const shot of far) {
      expect(shot.status).toBe("outside");
      expect(shot.correction).toBeCloseTo(6, 3);
      expect(shot.feathered).toBe(true);
    }
    expect(skin.matte.feathered).not.toBeNull();
    const parsed = CompositionSchema.parse(
      JSON.parse(await readFile(join(f.dir, "far.composition.json"), "utf8")),
    );
    const asset = parsed.assets.find((a) => a.id === "skin-matte")!;
    expect(JSON.stringify(asset)).toContain("skin-matte-feathered");
    expect(
      await exists(
        join(f.dir, "far.composition.auto-color.skin-matte-feathered"),
      ),
    ).toBe(true);
  }, 120_000);

  it("makes the matte and the reference mask with the matte worker", async () => {
    // The fake adapter marks warm pixels; the second shot's skin and the
    // still are warm too, so both shots and the mask are found.
    process.env.STILL_SHIFT_MATTE_ADAPTER = "fake";
    process.env.STILL_SHIFT_CACHE_DIR = join(root, "worker-cache");
    try {
      const f = await fixture("auto", [212, 160, 150]);
      // A new folder: the matte is the first thing written into it.
      const out = join(f.dir, "new", "folder");
      const composition = join(out, "out.composition.json");
      const auto = f
        .args(["--write-composition", composition])
        .map((value, i, all) =>
          ["--skin-matte", "--skin-reference-matte"].includes(all[i - 1]!)
            ? "auto"
            : value,
        );
      const result = await run(auto);
      expect(result.code, result.stderr).toBe(0);
      const report = AutoColorReportSchema.parse(
        JSON.parse(
          await readFile(join(out, "out.composition.auto-color.json"), "utf8"),
        ),
      );
      if (report.schemaVersion !== "still-shift-auto-color-report-2")
        throw Error("Expected report 2");
      const { matte, shots, reference } = report.temporal!.skin!;
      expect(matte.worker).toMatchObject({
        adapter: "fake",
        device: "cpu",
        reproducible: true,
        shots: [
          { start: 0, endExclusive: 6, status: "written" },
          { start: 6, endExclusive: 12, status: "written" },
        ],
      });
      expect(shots.every((shot) => shot.corePixels > 2000)).toBe(true);
      expect(reference.corePixels).toBeGreaterThan(2000);
      // The frames are copied beside the report, out of the worker's cache.
      const frames = join(out, "out.composition.auto-color.skin-matte");
      expect(await readdir(frames)).toHaveLength(12);
      expect(await readFile(composition, "utf8")).not.toContain("worker-cache");

      // A failed worker leaves nothing behind that would block a retry.
      process.env.STILL_SHIFT_MATTE_DEVICE = "mps";
      const other = join(f.dir, "other.composition.json");
      const failed = await run(
        auto.map((value) => (value === composition ? other : value)),
      );
      expect(failed.code).not.toBe(0);
      const [diagnostic] = failure(failed.stderr).diagnostics;
      expect(diagnostic!.code).toBe("comp-matte-worker");
      expect(diagnostic!.path).toBe("skin-reference-matte");
      expect(await readdir(f.dir)).not.toContain(
        "other.composition.auto-color.skin-matte",
      );
    } finally {
      delete process.env.STILL_SHIFT_MATTE_ADAPTER;
      delete process.env.STILL_SHIFT_MATTE_DEVICE;
      delete process.env.STILL_SHIFT_CACHE_DIR;
    }
  }, 120_000);

  it("reviews the edge flicker a skin match adds", async () => {
    process.env.STILL_SHIFT_MATTE_ADAPTER = "fake";
    try {
      const f = await fixture("flicker", [212, 160, 150]);
      const composition = join(f.dir, "out.composition.json");
      const made = await run(f.args(["--write-composition", composition]));
      expect(made.code, made.stderr).toBe(0);
      // The folder above it is new too.
      const review = join(f.dir, "new", "review");
      const args = [
        ...["matte-flicker", "--input", composition],
        ...["--output", review],
      ];
      const result = await run(args);
      expect(result.code, result.stderr).toBe(0);
      const report = JSON.parse(result.stdout);
      expect(report).toMatchObject({
        schemaVersion: "still-shift-matte-flicker-1",
        before: { withoutEffect: "auto-skin-match" },
        flagAbove: 0.5,
        flaggedShots: [],
        shots: [
          { start: 0, endExclusive: 6, frames: 4, flagged: false },
          { start: 6, endExclusive: 12, frames: 4, flagged: false },
        ],
      });
      // "Before" really is without the correction, and nothing moves.
      for (const shot of report.shots) {
        expect(shot.appliedCorrection).toBeGreaterThan(0.5);
        expect(Math.abs(shot.addedFlicker)).toBeLessThan(0.1);
      }
      // The rendered frames are gone; the report stays.
      expect(await readdir(review)).toEqual(["matte-flicker.json"]);

      const again = await run(args);
      expect(failure(again.stderr).diagnostics[0]).toMatchObject({
        code: "comp-matte-flicker",
        path: "output",
        message: expect.stringContaining("must be a new folder"),
      });
      const other = join(f.dir, "other-review");
      const unknown = await run([
        ...["matte-flicker", "--input", composition],
        ...["--output", other, "--effect", "nothing"],
      ]);
      expect(failure(unknown.stderr).diagnostics[0]!.path).toBe("effect");
      expect(await exists(other)).toBe(false);
    } finally {
      delete process.env.STILL_SHIFT_MATTE_ADAPTER;
    }
  }, 180_000);

  it("refuses a reference still or mask stored rotated or mirrored", async () => {
    const f = await fixture("rotated", [212, 160, 150]);
    /** The picture as a JPEG with this EXIF orientation. */
    const oriented = async (png: string, orientation: number) => {
      const jpeg = execFileSync("ffmpeg", [
        ...["-v", "error", "-i", png, "-f", "mjpeg", "-q:v", "2", "-"],
      ]);
      const exif = Buffer.from(
        "457869660000" + // "Exif", 0, 0
          "4d4d002a00000008" + // big-endian TIFF, first directory at 8
          `0001011200030000000100${orientation.toString().padStart(2, "0")}0000` +
          "00000000",
        "hex",
      );
      const head = Buffer.from([0xff, 0xe1, 0, exif.length + 2]);
      const path = `${png}.${orientation}.jpg`;
      await writeFile(
        path,
        Buffer.concat([jpeg.subarray(0, 2), head, exif, jpeg.subarray(2)]),
      );
      return path;
    };
    const upright = await loadSkinReference(await oriented(f.still, 1), f.mask);
    expect(upright.corePixels).toBe(2400);
    // 6 turns a phone photo upright; 2 mirrors it and keeps its size.
    for (const orientation of [2, 6])
      await expect(
        loadSkinReference(await oriented(f.still, orientation), f.mask),
      ).rejects.toThrow(/reference.*stored rotated or mirrored/);
    await expect(
      loadSkinReference(f.still, await oriented(f.mask, 6)),
    ).rejects.toThrow(/mask.*stored rotated or mirrored/);
  }, 60_000);

  it("refuses incomplete skin options, no per-shot, and existing matte files", async () => {
    const f = await fixture("options", [208, 162, 146]);
    const out = ["--write-composition", join(f.dir, "o.composition.json")];
    const missing = f
      .args(out)
      .filter(
        (_, i, all) =>
          all[i] !== "--skin-reference-matte" &&
          all[i - 1] !== "--skin-reference-matte",
      );
    const noPerShot = f
      .args(out)
      .map((v, i, all) => (all[i - 1] === "--per-shot" ? "false" : v));
    for (const [args, code] of [
      [missing, "comp-auto-color-skin"],
      [noPerShot, "comp-auto-color-skin"],
    ] as const) {
      const result = await run([...args]);
      expect(result.code).not.toBe(0);
      expect(failure(result.stderr).diagnostics[0]!.code).toBe(code);
    }
    // The matte's numbered pattern allows one %, so this fails before any work.
    const percent = join(f.dir, "50%", "o.composition.json");
    const pattern = await run(f.args(["--write-composition", percent]));
    expect(pattern.code).not.toBe(0);
    expect(failure(pattern.stderr).diagnostics[0]).toMatchObject({
      code: "comp-auto-color-output",
      path: "report",
    });
    expect(await exists(join(f.dir, "50%"))).toBe(false);
    await writeFile(
      join(f.dir, "o.composition.auto-color.skin-matte.json"),
      "keep\n",
    );
    const blocked = await run(f.args(out));
    expect(blocked.code).not.toBe(0);
    expect(failure(blocked.stderr).diagnostics[0]!.code).toBe(
      "comp-auto-color-output",
    );
    expect(await exists(join(f.dir, "o.composition.json"))).toBe(false);
  }, 120_000);
});
