/**
 * CG3: `comp scopes`, `comp probe` and `comp grade diff` on the CG0 fixtures.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "../../tools/still-shift-cli/src/cli.ts";
import {
  ColorScopesReportSchema,
  measureColorScopes,
} from "../../packages/animation-engine/src/composition-color-scopes.ts";
import { decodeCompositionRgbaPng } from "../../packages/animation-engine/src/composition-media-color.ts";
import { probeCompositionVideo } from "../../packages/animation-engine/src/composition-media-probe.ts";
import { compositionEffectDefinition } from "@still-shift/scene-contract";
import {
  floatGradeBytes,
  floatGradeOp,
} from "../../packages/renderer-core/src/composition/render/float-grade.ts";
import {
  NEUTRAL_KEY_QUALIFIER,
  qualify,
} from "../../packages/color-science/src/index.ts";

const fixtures = join(
  import.meta.dirname,
  "../../benchmarks/fixtures/color/cg0",
);
const clip = join(fixtures, "media/moving-disc.mp4");
let root: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "cg3-scopes-"));
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});
async function run(args: string[]) {
  let stdout = "",
    stderr = "";
  const code = await runCli(["comp", ...args], {
    stdout: (value) => void (stdout += value),
    stderr: (value) => void (stderr += value),
  });
  return { code, stdout, stderr };
}
const failure = (stderr: string) =>
  JSON.parse(stderr.trim().split("\n").at(-1)!) as {
    diagnostics: { code: string }[];
  };

describe("comp scopes", () => {
  it("embeds color-stats' statistics unchanged and validates against its schema", async () => {
    const scopes = await run(["scopes", "--input", clip]);
    expect(scopes.code, scopes.stderr).toBe(0);
    const report = JSON.parse(scopes.stdout);
    expect(ColorScopesReportSchema.safeParse(report).success).toBe(true);
    const stats = await run(["color-stats", "--input", clip]);
    expect(report.statistics).toEqual(JSON.parse(stats.stdout).statistics);
    expect(report.selection.ordinals).toEqual(
      JSON.parse(stats.stdout).sampledOrdinals,
    );
  });
  it("is byte-stable across reruns, including the scope images", async () => {
    const reports: string[] = [];
    const images: string[] = [];
    for (const n of [1, 2]) {
      const dir = join(root, `images-${n}`);
      const result = await run([
        "scopes",
        "--input",
        clip,
        "--frame-range",
        "10:14",
        "--images",
        dir,
      ]);
      expect(result.code, result.stderr).toBe(0);
      reports.push(result.stdout);
      const hashes = [];
      for (const name of [
        "waveform.png",
        "parade.png",
        "vectorscope.png",
        "cie1931.png",
      ])
        hashes.push(
          createHash("sha256")
            .update(await readFile(join(dir, name)))
            .digest("hex"),
        );
      images.push(hashes.join(","));
    }
    expect(reports[1]).toBe(reports[0]);
    expect(images[1]).toBe(images[0]);
    expect(JSON.parse(reports[0]!).selection.ordinals).toEqual([
      10, 11, 12, 13,
    ]);
  });
  it("measures a region: background only has no skin and a green-grey hue", async () => {
    // Top-left corner: the disc never enters it.
    const result = await run([
      "scopes",
      "--input",
      clip,
      "--region",
      "0,0,40,40",
    ]);
    expect(result.code, result.stderr).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(report.selection.region).toEqual({
      x: 0,
      y: 0,
      width: 40,
      height: 40,
    });
    expect(report.statistics.pixels).toBe(12 * 20 * 20);
    const shares: number[] = report.measurement.hue.shares;
    // Background encoded (0.42, 0.45, 0.36): HSV hue exactly 80°, the edge
    // between bins 7 and 8, so noise splits it: the two hold most pixels.
    expect(shares[7]! + shares[8]!).toBeGreaterThan(0.6);
    expect(report.measurement.skin.pixels).toBe(0);
  });
  it("batches frames within the media limit with identical results", async () => {
    const whole = await measureColorScopes(clip, { range: [0, 8] });
    const frameBytes = 640 * 360 * 4;
    const batched = await measureColorScopes(
      clip,
      { range: [0, 8] },
      { limits: { decodedFrameBytes: frameBytes * 3 } },
    );
    expect(batched.selection.batchFrames).toBe(3);
    expect({
      ...batched,
      selection: { ...batched.selection, batchFrames: 0 },
    }).toEqual({
      ...whole,
      selection: { ...whole.selection, batchFrames: 0 },
    });
  });
  it("fails clearly when one frame is over the media limit, or the request is out of range", async () => {
    await expect(
      measureColorScopes(clip, {}, { limits: { decodedFrameBytes: 1024 } }),
    ).rejects.toMatchObject({
      diagnostics: [expect.objectContaining({ code: "comp-scope-limit" })],
    });
    const range = await run([
      "scopes",
      "--input",
      clip,
      "--frame-range",
      "40:60",
    ]);
    expect(range.code).toBe(1);
    expect(failure(range.stderr).diagnostics[0]!.code).toBe("comp-scope-range");
    const region = await run([
      "scopes",
      "--input",
      clip,
      "--region",
      "600,0,80,10",
    ]);
    expect(region.code).toBe(1);
  });
});

describe("comp probe", () => {
  // CGT T1: a native-video layer failed with comp-media-not-ready, because
  // the probe drew each stage without preparing the frame's media first.
  it("probes a native-video layer at the requested frame, with key suggestions", async () => {
    const media = await probeCompositionVideo(clip);
    const composition = {
      schemaVersion: "composition-1",
      id: "cgt-probe-video",
      width: media.width,
      height: media.height,
      fps: 24,
      frameCount: media.frameCount,
      background: "#000000",
      assets: [
        {
          id: "clip",
          type: "video",
          path: clip,
          sha256: media.sourceHash,
          width: media.width,
          height: media.height,
          frameCount: media.frameCount,
          frameRate: media.frameRate,
          color: media.color,
        },
      ],
      layers: [
        {
          id: "clip",
          type: "video",
          asset: "clip",
          size: [media.width, media.height],
          fit: "stretch",
          transform: { anchor: [0, 0] },
          effects: [
            {
              id: "key",
              effect: "grade.key",
              params: { qualifier: 3, luminanceMin: 0.2 },
            },
            {
              id: "lift",
              effect: "grade.primary",
              params: { gainMaster: 1.2 },
            },
          ],
        },
      ],
    };
    const input = join(root, "probe-video.json");
    await writeFile(input, JSON.stringify(composition));
    const probe = async (frame: number, extra: string[] = []) => {
      const result = await run([
        "probe",
        "--input",
        input,
        "--layer",
        "clip",
        "--at",
        "324,198",
        "--radius",
        "2",
        "--frame",
        String(frame),
        ...extra,
      ]);
      expect(result.code, result.stderr).toBe(0);
      return JSON.parse(result.stdout);
    };
    // The disc's centre at frame 24 (see the CG0 manifest); background at 0.
    const [start, middle] = [await probe(0), await probe(24)];
    for (const report of [start, middle])
      expect(report.stages.map((s: { stage: string }) => s.stage)).toEqual([
        "input",
        "effects[key]",
        "effects[lift]",
      ]);
    const distance = (a: number[], b: number[]) =>
      Math.max(...a.map((v, i) => Math.abs(v - b[i]!)));
    expect(
      distance(start.stages[0].bytes, middle.stages[0].bytes),
    ).toBeGreaterThan(20);
    expect(middle.gradeKey).not.toBeNull();
    expect(middle.gradeKeySampled).not.toBeNull();
    const forKey = await probe(24, ["--for-key", "key"]);
    expect(forKey.suggestionStage).toBe("input");
    expect(forKey.gradeKey).not.toBeNull();
  });

  it("counts the pixels grade.chroma's gamut held back, per stage (CGT T3)", async () => {
    // Left half: a pure red no gain can add chroma to. Right half: a grey-
    // brown with room. The layer covers the top 40 of 80 rows.
    const composition = {
      schemaVersion: "composition-1",
      id: "cgt-t3-probe",
      width: 80,
      height: 80,
      fps: 24,
      frameCount: 2,
      background: "#000000",
      assets: [],
      layers: [
        {
          id: "pair",
          type: "group",
          size: [80, 40],
          transform: { anchor: [0, 0] },
          effects: [
            { id: "neutral", effect: "grade.chroma", params: {} },
            {
              id: "rich",
              effect: "grade.chroma",
              params: {
                gain: {
                  keys: [
                    { frame: 0, value: 0.8 },
                    { frame: 1, value: 1.3 },
                  ],
                },
              },
            },
            {
              id: "off",
              effect: "grade.chroma",
              enabled: false,
              params: { gain: 4 },
            },
            {
              id: "late",
              effect: "grade.chroma",
              inPoint: 1,
              params: { gain: 1.3 },
            },
          ],
        },
        ...["#ff0000", "#8a7f74"].map((color, i) => ({
          id: `half-${i}`,
          type: "solid",
          parent: "pair",
          size: [40, 40],
          color,
          transform: { anchor: [0, 0], position: [i * 40, 0] },
        })),
      ],
    };
    const input = join(root, "probe-chroma.json");
    await writeFile(input, JSON.stringify(composition));
    const probe = async (frame: number) => {
      const result = await run([
        "probe",
        "--input",
        input,
        "--layer",
        "pair",
        "--region",
        "0,0,80,80",
        "--frame",
        String(frame),
      ]);
      expect(result.code, result.stderr).toBe(0);
      return (
        JSON.parse(result.stdout) as {
          stages: { gamutReduced?: { pixels: number; fraction: number } }[];
        }
      ).stages.map((stage) => stage.gamutReduced);
    };
    const none = { pixels: 0, fraction: 0 };
    const half = { pixels: 1600, fraction: 0.5 };
    // The input stage, a disabled effect and one before its in point report
    // no count.
    expect(await probe(0)).toEqual([
      undefined,
      none,
      none,
      undefined,
      undefined,
    ]);
    expect(await probe(1)).toEqual([undefined, none, half, undefined, half]);
  });

  it.each(["canvas2d", "webgl2"])(
    "counts from the unclamped value grade.chroma reads, on %s (CGT T3)",
    async (backend) => {
      // Saturation 1.3 leaves the first color outside BT.709 and outside
      // ACEScg, and the second inside ACEScg: display bytes show neither.
      const colors = ["#e0a020", "#1e5ad2"];
      const chroma = { id: "c", effect: "grade.chroma", params: { gain: 1.2 } };
      const composition = {
        schemaVersion: "composition-1",
        id: "cgt-t3-probe-managed",
        width: 80,
        height: 40,
        fps: 24,
        frameCount: 1,
        background: "#000000",
        colorManagement: { workingSpace: "acescg" },
        assets: [],
        layers: [
          {
            id: "pair",
            type: "group",
            size: [80, 40],
            transform: { anchor: [0, 0], opacity: 0.5 },
            effects: [
              {
                id: "p",
                effect: "grade.primary",
                params: { saturation: 1.3 },
              },
              chroma,
              // A key that selects nothing: the count comes before its mix.
              {
                id: "k",
                effect: "grade.key",
                params: { qualifier: 1, hueCenter: 120, hueWidth: 1 },
              },
              { ...chroma, id: "keyed" },
            ],
          },
          ...colors.map((color, i) => ({
            id: `half-${i}`,
            type: "solid",
            parent: "pair",
            size: [40, 40],
            color,
            transform: { anchor: [0, 0], position: [i * 40, 0] },
          })),
        ],
      };
      const input = join(root, `probe-chroma-${backend}.json`);
      await writeFile(input, JSON.stringify(composition));
      const result = await run([
        "probe",
        "--input",
        input,
        "--layer",
        "pair",
        "--region",
        "0,0,80,40",
        "--backend",
        backend,
      ]);
      expect(result.code, result.stderr).toBe(0);
      const half = { pixels: 1600, fraction: 0.5 };
      expect(
        (
          JSON.parse(result.stdout) as { stages: { gamutReduced?: unknown }[] }
        ).stages.map((stage) => stage.gamutReduced),
      ).toEqual([undefined, undefined, half, undefined, half]);
    },
  );

  it("reports a graded pixel before and after each stage, matching the float64 reference", async () => {
    const chart = join(root, "chart-24.png");
    await copyFile(join(fixtures, "stills/chart-24.png"), chart);
    const bytes = await readFile(chart);
    const primary = { gainMaster: 1.3, saturation: 1.4, hue: 15, shadows: 0.2 };
    const cdl = { slopeR: 1.1, powerB: 0.85, saturation: 0.9, clamp: 1 };
    const composition = {
      schemaVersion: "composition-1",
      id: "cg3-probe",
      width: 384,
      height: 256,
      fps: 24,
      frameCount: 1,
      background: "#000000",
      assets: [
        {
          id: "chart",
          type: "image",
          path: "chart-24.png",
          sha256: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
          width: 384,
          height: 256,
        },
      ],
      layers: [
        {
          id: "chart",
          type: "image",
          sources: [{ asset: "chart" }],
          size: [384, 256],
          fit: "stretch",
          transform: { anchor: [0, 0] },
          effects: [
            { id: "primary", effect: "grade.primary", params: primary },
            { id: "cdl", effect: "grade.cdl", params: cdl },
          ],
        },
      ],
    };
    const input = join(root, "probe.json");
    await writeFile(input, JSON.stringify(composition));
    // Patch 7 (row 1, column 0) centre.
    const result = await run([
      "probe",
      "--input",
      input,
      "--layer",
      "chart",
      "--at",
      "32,96",
      "--backend",
      "canvas2d",
    ]);
    expect(result.code, result.stderr).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(report.stages.map((s: { stage: string }) => s.stage)).toEqual([
      "input",
      "effects[primary]",
      "effects[cdl]",
    ]);
    const { rgba } = decodeCompositionRgbaPng(bytes);
    const at = (96 * 384 + 32) * 4;
    const source = [rgba[at]!, rgba[at + 1]!, rgba[at + 2]!];
    const defaults = (id: string) =>
      Object.fromEntries(
        Object.entries(compositionEffectDefinition(id)!.properties).map(
          ([k, p]) => [k, p.default as number],
        ),
      );
    const ops = [
      floatGradeOp("grade.primary", {
        ...defaults("grade.primary"),
        ...primary,
      })!,
      floatGradeOp("grade.cdl", { ...defaults("grade.cdl"), ...cdl })!,
    ];
    const unit = source.map((v) => v / 255) as [number, number, number];
    expect(report.stages[0].bytes).toEqual(source);
    expect(report.stages[1].bytes).toEqual(
      floatGradeBytes(ops.slice(0, 1), unit),
    );
    expect(report.stages[2].bytes).toEqual(floatGradeBytes(ops, unit));
    for (const stage of report.stages)
      expect(Object.keys(stage.coordinates)).toEqual([
        "encoded",
        "linear",
        "hsl",
        "lab",
        "oklab",
      ]);
    expect(report.qualifier.hue).not.toBeNull();
    // CG6: the suggestions are ready grade.key parameters that select the
    // probed (uniform) patch.
    expect(report.schema).toBe("still-shift-color-probe-2");
    const key = compositionEffectDefinition("grade.key")!;
    for (const suggestion of [report.gradeKey, report.gradeKeySampled])
      expect(key.params.safeParse(suggestion).success).toBe(true);
    expect(report.gradeKeySampled.sampleCount).toBe(1);
    const graded = report.stages[2].bytes.map((v: number) => v / 255);
    expect(
      qualify(graded, { ...NEUTRAL_KEY_QUALIFIER, ...report.gradeKey }),
    ).toBeGreaterThan(0.9999); // ranges are rounded to 6 decimals
    expect(report.suggestionStage).toBe("effects[cdl]");

    // For an existing key, the suggestion samples that key's input.
    const keyed = structuredClone(composition);
    keyed.layers[0]!.effects.splice(1, 0, {
      id: "key",
      effect: "grade.key",
      params: {},
    } as never);
    await writeFile(join(root, "probe-key.json"), JSON.stringify(keyed));
    const probeKey = (key: string) =>
      run([
        "probe",
        "--input",
        join(root, "probe-key.json"),
        "--layer",
        "chart",
        "--at",
        "32,96",
        "--for-key",
        key,
      ]);
    const forKey = await probeKey("key");
    expect(forKey.code, forKey.stderr).toBe(0);
    const keyReport = JSON.parse(forKey.stdout);
    expect(keyReport.suggestionStage).toBe("effects[primary]");
    const keyInput = keyReport.stages[1].bytes.map((v: number) => v / 255);
    expect(
      qualify(keyInput, { ...NEUTRAL_KEY_QUALIFIER, ...keyReport.gradeKey }),
    ).toBeGreaterThan(0.9999);
    const notKey = await probeKey("cdl");
    expect(notKey.code).not.toBe(0);
    expect(failure(notKey.stderr).diagnostics[0]!.code).toBe("comp-probe-key");

    // R19: key suggestions come from the layer's straight value, as the key
    // reads it: opacity, a screen blend and a coloured background change the
    // composited stages but not the suggestion.
    const composited = structuredClone(composition);
    composited.background = "#336699";
    Object.assign(composited.layers[0]!, {
      blendMode: "screen",
      transform: { anchor: [0, 0], opacity: 0.5 },
    });
    await writeFile(join(root, "probe-mixed.json"), JSON.stringify(composited));
    const probe = (file: string, at: string) =>
      run([
        "probe",
        "--input",
        join(root, file),
        "--layer",
        "chart",
        "--at",
        at,
        "--radius",
        "4",
      ]);
    const [plain, mixed] = await Promise.all([
      probe("probe.json", "32,96"),
      probe("probe-mixed.json", "32,96"),
    ]);
    expect(mixed.code, mixed.stderr).toBe(0);
    const plainReport = JSON.parse(plain.stdout),
      mixedReport = JSON.parse(mixed.stdout);
    expect(mixedReport.stages[2].bytes).not.toEqual(
      plainReport.stages[2].bytes,
    );
    expect(mixedReport.gradeKey).toEqual(plainReport.gradeKey);
    expect(mixedReport.gradeKeySampled).toEqual(plainReport.gradeKeySampled);

    // A region the layer does not cover reports its stages and no suggestion.
    const smaller = structuredClone(composition);
    smaller.layers[0]!.size = [100, 100];
    await writeFile(join(root, "probe-small.json"), JSON.stringify(smaller));
    const outside = await probe("probe-small.json", "300,200");
    expect(outside.code, outside.stderr).toBe(0);
    const outsideReport = JSON.parse(outside.stdout);
    expect(outsideReport.stages[0].bytes).toEqual([0, 0, 0]);
    expect(outsideReport.qualifier).toBeNull();
    expect(outsideReport.gradeKey).toBeNull();
    expect(outsideReport.gradeKeySampled).toBeNull();
  });
  it("keeps a group's content when isolating, and drops unrelated layers", async () => {
    const primary = { gainMaster: 1.2 };
    const solid = (id: string, color: string, parent?: string) => ({
      id,
      type: "solid",
      ...(parent ? { parent } : {}),
      size: [64, 64],
      color,
      transform: { anchor: [0, 0], position: [0, 0] },
    });
    const composition = {
      schemaVersion: "composition-1",
      id: "cg3-probe-group",
      width: 64,
      height: 64,
      fps: 24,
      frameCount: 1,
      background: "#000000",
      assets: [],
      layers: [
        solid("under", "#ffffff"),
        {
          id: "cell",
          type: "group",
          size: [64, 64],
          transform: { anchor: [0, 0], position: [0, 0] },
          effects: [
            { id: "primary", effect: "grade.primary", params: primary },
          ],
        },
        {
          id: "inner",
          type: "group",
          parent: "cell",
          size: [64, 64],
          transform: { anchor: [0, 0], position: [0, 0] },
        },
        // Half the frame, inside a nested group: content two levels down.
        { ...solid("paint", "#c08040", "inner"), size: [32, 64] },
        { ...solid("over", "#ffffff"), size: [16, 64] },
      ],
    };
    const input = join(root, "probe-group.json");
    await writeFile(input, JSON.stringify(composition));
    const probe = async (at: string) => {
      const result = await run([
        "probe",
        "--input",
        input,
        "--layer",
        "cell",
        "--at",
        at,
      ]);
      expect(result.code, result.stderr).toBe(0);
      return (
        JSON.parse(result.stdout) as { stages: { bytes: number[] }[] }
      ).stages.map((stage) => stage.bytes);
    };
    const op = floatGradeOp("grade.primary", {
      ...Object.fromEntries(
        Object.entries(
          compositionEffectDefinition("grade.primary")!.properties,
        ).map(([k, p]) => [k, p.default as number]),
      ),
      ...primary,
    })!;
    const paint = [192, 128, 64];
    const graded = floatGradeBytes(
      [op],
      paint.map((v) => v / 255) as [number, number, number],
    );
    // The group's own pixels, though "over" and "under" cover this point.
    expect(await probe("8,32")).toEqual([paint, graded]);
    expect(await probe("24,32")).toEqual([paint, graded]);
    // Outside the paint: the background, not the unrelated white layers.
    expect(await probe("48,32")).toEqual([
      [0, 0, 0],
      [0, 0, 0],
    ]);
  });
  it("averages a whole region, and refuses one over the pixel limit", async () => {
    const composition = (width: number, height: number) => ({
      schemaVersion: "composition-1",
      id: "cg3-probe-region",
      width,
      height,
      fps: 24,
      frameCount: 1,
      background: "#000000",
      assets: [],
      layers: [
        {
          id: "paint",
          type: "solid",
          // The left half of the frame.
          size: [width / 2, height],
          color: "#c08040",
          transform: { anchor: [0, 0], position: [0, 0] },
          effects: [
            { id: "cdl", effect: "grade.cdl", params: { slopeR: 0.5 } },
          ],
        },
      ],
    });
    const small = join(root, "probe-region.json");
    await writeFile(small, JSON.stringify(composition(64, 48)));
    const result = await run([
      "probe",
      "--input",
      small,
      "--layer",
      "paint",
      "--region",
      "0,0,64,48",
    ]);
    expect(result.code, result.stderr).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(report.pixels).toBe(64 * 48);
    // Half paint, half black background: the mean of every pixel.
    expect(report.stages.map((s: { bytes: number[] }) => s.bytes)).toEqual([
      [96, 64, 32],
      [48, 64, 32],
    ]);
    // The suggestion reads the layer's own pixels at the last stage
    // (#608040), not the black background beside them.
    expect(report.qualifier.samples).toBe(32 * 48);
    expect(report.qualifier.luminance.min).toBeGreaterThan(0.4);
    expect(report.qualifier.hue.center).toBeCloseTo(90, 0);

    const large = join(root, "probe-region-large.json");
    await writeFile(large, JSON.stringify(composition(4096, 2304)));
    const refused = await run([
      "probe",
      "--input",
      large,
      "--layer",
      "paint",
      "--region",
      "0,0,4096,2304",
    ]);
    expect(refused.code).toBe(1);
    expect(refused.stderr).toMatch(
      /comp-probe-region.*9437184 pixels; the limit is 8294400/,
    );
  });
});

describe("comp grade diff", () => {
  it("reports zero change for a clip against itself and writes the still and the sheet", async () => {
    const still = join(root, "split.png");
    const sheet = join(root, "sheet.png");
    const result = await run([
      "grade",
      "diff",
      "--before",
      clip,
      "--after",
      clip,
      "--frames",
      "4",
      "--still",
      still,
      "--sheet",
      sheet,
    ]);
    expect(result.code, result.stderr).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(Object.values(report.changes).every((v) => v === 0)).toBe(true);
    const split = decodeCompositionRgbaPng(await readFile(still));
    expect([split.width, split.height]).toEqual([640, 360]);
    const contact = decodeCompositionRgbaPng(await readFile(sheet));
    expect([contact.width, contact.height]).toEqual([
      320 * 2 + 4,
      4 * (180 + 4) - 4,
    ]);
  });
});

describe("comp grade key (CG6)", () => {
  it("reports the key per frame with its flicker and writes a matte view", async () => {
    const chart = join(root, "chart-24.png");
    await copyFile(join(fixtures, "stills/chart-24.png"), chart).catch(
      () => undefined,
    );
    const bytes = await readFile(chart);
    const composition = {
      schemaVersion: "composition-1",
      id: "cg6-key",
      width: 384,
      height: 256,
      fps: 24,
      frameCount: 4,
      background: "#000000",
      assets: [
        {
          id: "chart",
          type: "image",
          path: "chart-24.png",
          sha256: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
          width: 384,
          height: 256,
        },
      ],
      layers: [
        {
          id: "chart",
          type: "image",
          sources: [{ asset: "chart" }],
          size: [384, 256],
          fit: "stretch",
          transform: { anchor: [0, 0], position: [0, 0] },
          effects: [
            {
              id: "key",
              effect: "grade.key",
              params: {
                qualifier: 3,
                luminanceMin: 0.4,
                luminanceSoftness: 0.1,
                window: 1,
                windowSize: [200, 160],
                windowCenter: {
                  keys: [
                    { frame: 0, value: [120, 128], easing: "linear" },
                    { frame: 3, value: [180, 128], easing: "linear" },
                  ],
                },
              },
            },
            { id: "warm", effect: "grade.primary", params: { gainR: 1.3 } },
          ],
        },
      ],
    };
    const input = join(root, "key.json");
    await writeFile(input, JSON.stringify(composition));
    const still = join(root, "key-highlight.png");
    const result = await run([
      "grade",
      "key",
      "--input",
      input,
      "--layer",
      "chart",
      "--effect",
      "key",
      "--frame-range",
      "0:4",
      "--view",
      "highlight",
      "--still",
      still,
    ]);
    expect(result.code, result.stderr).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(report.schema).toBe("still-shift-grade-key-1");
    expect(report.frames.map((f: { frame: number }) => f.frame)).toEqual([
      0, 1, 2, 3,
    ]);
    expect(report.frames[0].flicker).toBeNull();
    // The window moves, so the key changes every frame.
    for (const frame of report.frames.slice(1))
      expect(frame.flicker.meanChange).toBeGreaterThan(0);
    expect(report.frames[0].keyedFraction).toBeGreaterThan(0);
    expect(report.frames[0].keyedFraction).toBeLessThan(1);
    expect(report.stability.meanChange).toBeGreaterThan(0);
    const png = decodeCompositionRgbaPng(await readFile(still));
    expect([png.width, png.height]).toEqual([384, 256]);
    expect(report.frames[0].layerPixels).toBe(384 * 256);

    // The matte, not the composited frame: layer opacity, its blend, effects
    // after the key and the background leave the report unchanged.
    const dressed = structuredClone(composition);
    Object.assign(dressed, { background: "#336699" });
    Object.assign(dressed.layers[0]!, {
      blendMode: "screen",
      transform: { anchor: [0, 0], position: [0, 0], opacity: 0.5 },
    });
    dressed.layers[0]!.effects.push({
      id: "inv",
      effect: "color.invert",
      params: {},
    } as never);
    await writeFile(join(root, "key-dressed.json"), JSON.stringify(dressed));
    const plain = await run([
      "grade",
      "key",
      "--input",
      input,
      "--layer",
      "chart",
      "--effect",
      "key",
    ]);
    const same = await run([
      "grade",
      "key",
      "--input",
      join(root, "key-dressed.json"),
      "--layer",
      "chart",
      "--effect",
      "key",
    ]);
    expect(same.code, same.stderr).toBe(0);
    expect(JSON.parse(same.stdout).frames).toEqual(
      JSON.parse(plain.stdout).frames,
    );

    // Only the layer's pixels are measured: a layer covering part of the
    // frame reports its own area, not the frame's (R19).
    const partial = structuredClone(composition);
    partial.layers[0]!.size = [192, 128];
    await writeFile(join(root, "key-partial.json"), JSON.stringify(partial));
    const part = await run([
      "grade",
      "key",
      "--input",
      join(root, "key-partial.json"),
      "--layer",
      "chart",
      "--effect",
      "key",
    ]);
    expect(part.code, part.stderr).toBe(0);
    expect(JSON.parse(part.stdout).frames[0].layerPixels).toBe(192 * 128);

    // A static key does not flicker; a missing or wrong effect is located.
    const fixed = structuredClone(composition);
    fixed.layers[0]!.effects[0]!.params.windowCenter = [150, 128] as never;
    await writeFile(join(root, "key-fixed.json"), JSON.stringify(fixed));
    const steady = await run([
      "grade",
      "key",
      "--input",
      join(root, "key-fixed.json"),
      "--layer",
      "chart",
      "--effect",
      "key",
      "--frame-range",
      "0:3",
      "--backend",
      "webgl2",
    ]);
    expect(steady.code, steady.stderr).toBe(0);
    expect(JSON.parse(steady.stdout).stability.meanChange).toBe(0);
    const wrong = await run([
      "grade",
      "key",
      "--input",
      input,
      "--layer",
      "chart",
      "--effect",
      "warm",
    ]);
    expect(wrong.code).not.toBe(0);
    expect(failure(wrong.stderr).diagnostics[0]!.code).toBe(
      "comp-grade-key-effect",
    );
  });
});
