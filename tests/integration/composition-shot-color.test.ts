/**
 * CG10a: `comp lint` skin and shot colour rules on native video, with a hidden
 * matte that no effect reads (docs/color-grading-engine-plan.md, CG10a). The
 * pictures are flat areas, so every expected value is worked out here from
 * their colours, apart from the measuring code.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "../../tools/still-shift-cli/src/cli.ts";
import type { CompositionLintReport } from "../../packages/animation-engine/src/composition-lint.ts";
import { probeCompositionVideo } from "../../packages/animation-engine/src/composition-media-probe.ts";
import {
  floatGradeBytes,
  floatGradeOp,
} from "../../packages/renderer-core/src/composition/render/float-grade.ts";
import {
  CGA_SYNTHETIC,
  writeCgaClip,
} from "../../benchmarks/fixtures/color/cga-synthetic.ts";
import { compositionEffectDefinition } from "@still-shift/scene-contract";

const { width: W, height: H } = CGA_SYNTHETIC;
type Rgb = [number, number, number];
/** The skin block is 60 × 80; each shot has it in another place. */
const SKIN_SHARE = (60 * 80) / (W * H);
const picture = (back: Rgb, skin: Rgb, left: number) => {
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      rgba.set(
        [
          ...(x >= left && x < left + 60 && y >= 40 && y < 120 ? skin : back),
          255,
        ],
        (y * W + x) * 4,
      );
  return rgba;
};
const A = { back: [128, 124, 120] as Rgb, skin: [200, 160, 140] as Rgb };
const B = { back: [124, 130, 132] as Rgb, skin: [190, 150, 120] as Rgb };

// --- Expected values, from the published formulas ---
const linear = (v: number) =>
  v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4;
function lab([r, g, b]: Rgb) {
  const [R, G, B] = [linear(r), linear(g), linear(b)];
  const f = (t: number) =>
    t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116;
  const x = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.9505),
    y = f(0.2126 * R + 0.7152 * G + 0.0722 * B),
    z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.089);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)] as const;
}
const luma = ([r, g, b]: Rgb) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
const hsvSaturation = (c: Rgb) => 1 - Math.min(...c) / Math.max(...c);
function expected(from: typeof A, to: typeof A) {
  const p = lab(from.skin),
    q = lab(to.skin);
  const ratio = (c: Rgb, i: 0 | 2) => linear(c[i]) / linear(c[1]);
  const mean = (s: typeof A) =>
    SKIN_SHARE * hsvSaturation(s.skin) +
    (1 - SKIN_SHARE) * hsvSaturation(s.back);
  return {
    skin: Math.hypot(q[1] - p[1], q[2] - p[2]),
    deltaL: q[0] - p[0],
    luma: luma(to.back) - luma(from.back),
    neutral: Math.max(
      ...([0, 2] as const).map((i) =>
        Math.abs(ratio(to.back, i) / ratio(from.back, i) - 1),
      ),
    ),
    saturation: mean(to) / mean(from),
  };
}
// The grade: identity on shot A, this on shot B.
const LOOK = { gainR: 1.08, gainB: 0.94, saturation: 1.2 };
const looked = (rgb: Rgb) =>
  floatGradeBytes(
    [
      floatGradeOp("grade.primary", {
        ...Object.fromEntries(
          Object.entries(
            compositionEffectDefinition("grade.primary")!.properties,
          ).map(([key, property]) => [key, property.default as number]),
        ),
        ...LOOK,
      })!,
    ],
    rgb.map((v) => v / 255) as Rgb,
  ) as Rgb;
const BEFORE = expected(A, B);
const AFTER = expected(A, { back: looked(B.back), skin: looked(B.skin) });

let root: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "cg10-shot-color-"));
  const each = (frame: Uint8Array) => Array.from({ length: 6 }, () => frame);
  await writeCgaClip(join(root, "clip.mkv"), [
    ...each(picture(A.back, A.skin, 2)),
    ...each(picture(B.back, B.skin, 34)),
    ...each(picture(B.back, B.skin, 34)),
  ]);
  const white: Rgb = [255, 255, 255],
    black: Rgb = [0, 0, 0];
  // The third shot has no skin.
  await writeCgaClip(join(root, "matte.mkv"), [
    ...each(picture(black, white, 2)),
    ...each(picture(black, white, 34)),
    ...each(picture(black, black, 0)),
  ]);
  // Gray as lossy 4:2:0 video gives it back: a code or two off.
  await writeCgaClip(
    join(root, "lossy.mkv"),
    each(picture([2, 0, 1], [253, 255, 254], 2)).flatMap((f) => [f, f, f]),
  );
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

const video = async (id: string, file: string) => {
  const media = await probeCompositionVideo(join(root, file));
  return {
    id,
    type: "video",
    path: file,
    sha256: media.sourceHash,
    width: media.width,
    height: media.height,
    frameCount: media.frameCount,
    frameRate: media.frameRate,
    color: media.color,
  };
};
const held = (value: number) => ({
  keys: [
    { frame: 0, value: 1, interpolation: "hold" },
    { frame: 6, value, interpolation: "hold" },
  ],
});
/** A title card, then the clip from frame 6; the matte is hidden and unused. */
async function write(
  name: string,
  matte = "matte",
  edit: (layers: Record<string, unknown>[]) => object = () => ({}),
) {
  const placed = {
    type: "video",
    size: [W, H],
    fit: "stretch",
    transform: { anchor: [0, 0], position: [0, 0] },
    inPoint: 6,
    startFrame: 6,
  };
  const path = join(root, `${name}.json`);
  const layers: Record<string, unknown>[] = [
    { id: "card", type: "solid", size: [W, H], color: "#223344" },
    {
      ...placed,
      id: "clip",
      asset: "clip",
      effects: [
        {
          id: "look",
          effect: "grade.primary",
          params: Object.fromEntries(
            Object.entries(LOOK).map(([key, value]) => [key, held(value)]),
          ),
        },
      ],
    },
    { ...placed, id: "matte", asset: matte, enabled: false },
  ];
  await writeFile(
    path,
    JSON.stringify({
      schemaVersion: "composition-1",
      id: "cg10-shot-color",
      width: W,
      height: H,
      fps: 24,
      frameCount: 24,
      background: "#000000",
      assets: [
        await video("clip", "clip.mkv"),
        await video("matte", "matte.mkv"),
        await video("lossy", "lossy.mkv"),
      ],
      layers,
      ...edit(layers),
    }),
  );
  return path;
}
const SHOTS = ["card", "A", "B", "C"].map((id, i) => ({
  id,
  start: i * 6,
  end: i * 6 + 6,
}));
async function lint(input: string, policy: object, extra: string[] = []) {
  const path = `${input}.${Math.random().toString(36).slice(2)}.policy.json`;
  await writeFile(
    path,
    JSON.stringify({ shots: SHOTS, maxFrozenFrames: 100, ...policy }),
  );
  let stdout = "",
    stderr = "";
  const code = await runCli(
    ["comp", "lint", "--input", input, "--policy", path, ...extra],
    {
      stdout: (value) => void (stdout += value),
      stderr: (value) => void (stderr += value),
    },
  );
  return {
    code,
    stderr,
    report: (stdout ? JSON.parse(stdout) : undefined) as CompositionLintReport,
  };
}
const shotColor = {
  footage: { A: "clip", B: "clip", C: "clip" },
  skin: { matte: "matte", target: lab(A.skin) },
};

describe("CG10a shot colour lint", () => {
  it.each(["canvas2d", "webgl2"])(
    "recovers known skin and tone offsets on %s, and judges them",
    async (backend) => {
      const input = await write(`recovery-${backend}`);
      const { code, stderr, report } = await lint(
        input,
        {
          shotColor: {
            ...shotColor,
            tolerance: {
              skinCut: BEFORE.skin + 0.5,
              skinTarget: 50,
              tone: { luma: 0.5, saturation: [0.9, 1.1] },
            },
          },
        },
        ["--pixels", "true", "--backend", backend],
      );
      expect(code, stderr).toBe(0);
      const color = report.shotColor!;
      const skin = color.skinCuts![0]!,
        tone = color.toneCuts[0]!;
      // The plan's bounds: 0.1 Δab, 0.005 luma, 0.5 % neutral, 1 % saturation.
      for (const [side, want] of [
        [skin.before, BEFORE],
        [skin, AFTER],
      ] as const) {
        expect(Math.abs(side.distance - want.skin)).toBeLessThan(0.1);
        expect(Math.abs(side.deltaL - want.deltaL)).toBeLessThan(0.1);
      }
      for (const [side, want] of [
        ["before", BEFORE],
        ["change", AFTER],
      ] as const) {
        expect(Math.abs(tone.luma[side]! - want.luma)).toBeLessThan(0.005);
        expect(Math.abs(tone.neutral[side]! - want.neutral)).toBeLessThan(
          0.005,
        );
        expect(
          Math.abs(tone.saturation[side]! / want.saturation - 1),
        ).toBeLessThan(0.01);
      }
      // The backgrounds count as near neutral, before and after the look, and
      // the offsets are large enough for a wrong measure to miss the bounds.
      for (const back of [A.back, B.back, looked(B.back)])
        expect(hsvSaturation(back)).toBeLessThan(0.18);
      expect(BEFORE.neutral).toBeGreaterThan(0.05);
      expect(BEFORE.skin).toBeGreaterThan(3);
      expect(AFTER.skin - BEFORE.skin).toBeGreaterThan(1);

      // Shot A is on target; B's step exceeds only after the grade.
      const onTarget = color.shots[0]!.skinTarget as {
        status: string;
        distance: number;
      };
      expect(onTarget.status).toBe("within");
      expect(onTarget.distance).toBeLessThan(0.1);
      expect(color.shots[0]!.before).toEqual(color.shots[0]!.after);
      const found = report.diagnostics.filter((d) => d.shotColor);
      expect(found.map((d) => [d.code, d.shotColor!.dimension])).toEqual([
        ["skin-shot-mismatch", undefined],
        ["tone-shot-mismatch", "saturation"],
      ]);
      expect(found[0]).toMatchObject({
        frames: [11, 12],
        shotColor: { shots: ["A", "B"], cause: "grade" },
      });
      expect(tone.luma.status).toBe("within");
      expect(tone.neutral.status).toBe("no-tolerance");

      // Shot C has no skin: named, and not counted as a passed cut.
      expect(color.skippedShots).toEqual(["card"]);
      expect(color.skinCuts).toHaveLength(1);
      expect(color.shots[2]).toMatchObject({
        skinPixels: 0,
        skinTarget: { status: "unmeasured" },
      });
      expect(color.limitations).toEqual([
        expect.stringMatching(/Skin was not measured in "C"/),
      ]);
      // Six frames, five samples, a 40 × 60 core on each.
      expect(color.shots[0]!.sampledFrames).toEqual([6, 7, 9, 10, 11]);
      expect(color.shots[0]!.skinPixels).toBe(5 * 40 * 60);
    },
    120_000,
  );

  it("blames the grade when it sits on a parent group", async () => {
    const input = await write("grouped", "matte", (layers) => {
      const clip = layers[1]!;
      layers.splice(1, 0, {
        id: "group",
        type: "group",
        size: [W, H],
        transform: { anchor: [0, 0], position: [0, 0] },
        // The look's keys run on the layer's own clock.
        inPoint: 6,
        startFrame: 6,
        effects: clip.effects,
      });
      delete clip.effects;
      clip.parent = "group";
      // A driven setting: the picture before the grade must stay valid.
      return {
        expressions: { "group.effects[look].gainG": { source: "1" } },
      };
    });
    const { code, stderr, report } = await lint(
      input,
      {
        shotColor: { ...shotColor, tolerance: { skinCut: BEFORE.skin + 0.5 } },
      },
      ["--pixels", "true"],
    );
    expect(code, stderr).toBe(0);
    const cut = report.shotColor!.skinCuts![0]!;
    expect(Math.abs(cut.before.distance - BEFORE.skin)).toBeLessThan(0.1);
    expect(Math.abs(cut.distance - AFTER.skin)).toBeLessThan(0.1);
    expect(report.diagnostics.flatMap((d) => d.shotColor?.cause ?? [])).toEqual(
      ["grade"],
    );
  }, 120_000);

  it("says when the matte does not run with the footage", async () => {
    const input = await write("late", "matte", (layers) => {
      layers[2]!.startFrame = 9;
      return {};
    });
    const { report } = await lint(
      input,
      { shotColor: { ...shotColor, footage: { B: "clip" } } },
      ["--pixels", "true"],
    );
    expect(report.shotColor!.limitations).toEqual([
      expect.stringContaining('other source frames than the footage in "B"'),
    ]);
  }, 120_000);

  it("accepts a matte that lossy video left slightly off gray", async () => {
    const input = await write("lossy", "lossy");
    const { code, stderr, report } = await lint(
      input,
      { shotColor: { ...shotColor, footage: { A: "clip" } } },
      ["--pixels", "true"],
    );
    expect(code, stderr).toBe(0);
    expect(report.shotColor!.shots[0]!.skinPixels).toBe(5 * 40 * 60);
  }, 120_000);

  it("refuses a coloured matte and an unknown layer", async () => {
    const input = await write("coloured", "clip");
    const coloured = await lint(input, { shotColor }, ["--pixels", "true"]);
    expect(coloured.code).toBe(1);
    expect(coloured.stderr).toContain("comp-lint-shot-color");
    expect(coloured.stderr).toContain("is not gray on frame 6");
    const unknown = await lint(
      input,
      { shotColor: { footage: { A: "gone" } } },
      ["--pixels", "true"],
    );
    expect(unknown.code).toBe(1);
    expect(unknown.stderr).toContain('No root layer \\"gone\\"');
  }, 120_000);

  it("adds only its own block, and says when pixels were not read", async () => {
    const input = await write("bytes");
    const pixels = ["--pixels", "true"];
    const without = await lint(input, {}, pixels);
    const { report } = await lint(input, { shotColor }, pixels);
    expect(without.report).not.toHaveProperty("shotColor");
    const { shotColor: block, ...rest } = report;
    expect(block!.measured).toBe(true);
    expect(JSON.stringify(rest)).toBe(JSON.stringify(without.report));
    const state = await lint(input, { shotColor });
    expect(state.report.shotColor).toMatchObject({
      measured: false,
      skinCuts: [],
      limitations: [expect.stringContaining("--pixels true")],
    });
  }, 120_000);
});
