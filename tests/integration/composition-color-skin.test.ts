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
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CompositionSchema } from "@still-shift/scene-contract";
import { AutoColorReportSchema } from "@still-shift/animation-engine";
import { runCli } from "../../tools/still-shift-cli/src/cli.ts";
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
      expect(shot.feathered).toBe(shot.correction > 4);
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
    expect(
      skin.shots.some((shot) => !shot.feathered && shot.correction > 0),
    ).toBe(true);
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

  it("feathers a shot moved more than 4 Δab and bounds it at 6", async () => {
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
