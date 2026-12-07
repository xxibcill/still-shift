/**
 * CGT T1: `comp product-color` on the CG0 fixtures
 * (docs/color-grading-engine-plan.md, CGT T1).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "../../tools/still-shift-cli/src/cli.ts";
import { compositionEffectDefinition } from "@still-shift/scene-contract";
import { ProductColorReportSchema } from "../../packages/animation-engine/src/composition-product-color.ts";
import { decodeCompositionRgbaPng } from "../../packages/animation-engine/src/composition-media-color.ts";
import { probeCompositionVideo } from "../../packages/animation-engine/src/composition-media-probe.ts";
import {
  floatGradeBytes,
  floatGradeOp,
} from "../../packages/renderer-core/src/composition/render/float-grade.ts";
import { labOfBytes } from "../../packages/color-science/src/index.ts";

const fixtures = join(
  import.meta.dirname,
  "../../benchmarks/fixtures/color/cg0",
);
let root: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "cgt-product-color-"));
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
    diagnostics: { code: string; path?: string }[];
  };
const defaults = (id: string) =>
  Object.fromEntries(
    Object.entries(compositionEffectDefinition(id)!.properties).map(
      ([k, p]) => [k, p.default as number],
    ),
  );

describe("comp product-color", () => {
  const primary = { gainR: 1.08, gainB: 0.94, saturation: 1.2 };
  // Patch 7 of the 64-pixel chart grid (row 1, column 0), inside its border.
  const patch = { x: 12, y: 76, width: 40, height: 40 };

  async function chartComposition() {
    const chart = join(root, "chart-24.png");
    await copyFile(join(fixtures, "stills/chart-24.png"), chart);
    const bytes = await readFile(chart);
    const composition = {
      schemaVersion: "composition-1",
      id: "cgt-product-chart",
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
          effects: [{ id: "look", effect: "grade.primary", params: primary }],
        },
      ],
    };
    const input = join(root, "chart.json");
    await writeFile(input, JSON.stringify(composition));
    return { input, bytes };
  }

  it("measures source and grade on a chart patch, matching the float64 reference", async () => {
    const { input, bytes } = await chartComposition();
    const spec = {
      schema: "still-shift-product-color-spec-1",
      layer: "chart",
      // The reference is the patch itself, read from the image file.
      reference: { image: "chart-24.png", region: patch },
      shots: [{ id: "S1", frames: [0, 1], region: patch }],
      tolerance: {
        sourceDistance: { pass: 0.5, fail: 1 },
        gradeShift: { pass: 0.5, fail: 50 },
      },
    };
    const specPath = join(root, "chart-spec.json");
    await writeFile(specPath, JSON.stringify(spec));
    const result = await run([
      "product-color",
      "--input",
      input,
      "--spec",
      specPath,
    ]);
    expect(result.code, result.stderr).toBe(0);
    const report = ProductColorReportSchema.parse(JSON.parse(result.stdout));
    expect(report.tolerance).toEqual(spec.tolerance);
    // The report's tolerance is checked as strictly as the spec's.
    expect(
      ProductColorReportSchema.safeParse({
        ...report,
        tolerance: { ...spec.tolerance, colour: 3 },
      }).success,
    ).toBe(false);
    const { rgba } = decodeCompositionRgbaPng(bytes);
    const at = (96 * 384 + 32) * 4;
    const source = [rgba[at]!, rgba[at + 1]!, rgba[at + 2]!];
    const graded = floatGradeBytes(
      [
        floatGradeOp("grade.primary", {
          ...defaults("grade.primary"),
          ...primary,
        })!,
      ],
      source.map((v) => v / 255) as [number, number, number],
    );
    const sourceLab = labOfBytes(source[0]!, source[1]!, source[2]!);
    const gradedLab = labOfBytes(graded[0]!, graded[1]!, graded[2]!);
    const shot = report.shots[0]!;
    expect(shot.pixels).toBe(patch.width * patch.height);
    expect(shot.sampledFrames).toEqual([0]);
    expect(report.reference.image?.pixels).toBe(patch.width * patch.height);
    expect(report.reference.image?.spread).toEqual({ a: 0, b: 0 });
    // One sampled frame (a one-frame composition): no spread.
    expect(shot.spread).toBeNull();
    for (let c = 0; c < 3; c++) {
      expect(report.reference.lab[c]).toBeCloseTo(sourceLab[c]!, 3);
      expect(shot.source.lab[c]).toBeCloseTo(sourceLab[c]!, 3);
      expect(shot.graded.lab[c]).toBeCloseTo(gradedLab[c]!, 3);
    }
    expect(shot.source.distance).toBeLessThan(0.001);
    expect(shot.grade.distance).toBeGreaterThan(1);
    expect(shot.verdicts).toEqual({
      sourceDistance: "pass",
      gradeShift: "review",
      totalDistance: null,
      gradedA: null,
    });
    // Source plus grade is the total, to the report's rounding.
    for (let c = 0; c < 2; c++)
      expect(
        Math.abs(
          shot.graded.offset[c]! -
            shot.source.offset[c]! -
            shot.grade.shift[c]!,
        ),
      ).toBeLessThan(2e-6);
  });

  it("measures the same pixels when a rendered grade pushes them out of the gate", async () => {
    const { input } = await chartComposition();
    // A region across a coloured patch (row 2) and a grey one (row 3); the
    // gate keeps the grey. The grade warms grey far past the gate, so a
    // selection made on the graded render would lose it.
    const region = { x: 12, y: 150, width: 40, height: 80 };
    const warm = JSON.parse(await readFile(input, "utf8"));
    warm.layers[0].effects = [
      {
        id: "warm",
        effect: "grade.primary",
        params: { gainR: 1.6, gainB: 0.6 },
      },
    ];
    const none = structuredClone(warm);
    none.layers[0].effects = [];
    const spec = {
      schema: "still-shift-product-color-spec-1",
      layer: "chart",
      reference: { lab: [50, 0, 0] },
      shots: [{ id: "S1", frames: [0, 1], region }],
      gate: { chromaMax: 8 },
    };
    const specPath = join(root, "gate-spec.json");
    await writeFile(specPath, JSON.stringify(spec));
    const measure = async (name: string, composition: unknown) => {
      const path = join(root, name);
      await writeFile(path, JSON.stringify(composition));
      const result = await run([
        "product-color",
        "--input",
        path,
        "--spec",
        specPath,
      ]);
      expect(result.code, result.stderr).toBe(0);
      return ProductColorReportSchema.parse(JSON.parse(result.stdout))
        .shots[0]!;
    };
    const [graded, ungraded] = [
      await measure("gate-warm.json", warm),
      await measure("gate-none.json", none),
    ];
    expect(ungraded.pixels).toBeGreaterThan(0);
    expect(ungraded.pixels).toBeLessThan(region.width * region.height);
    expect(graded.pixels).toBe(ungraded.pixels);
    expect(graded.source.lab).toEqual(ungraded.source.lab);
    expect(ungraded.grade.distance).toBe(0);
    expect(graded.graded.chroma).toBeGreaterThan(8);
  });

  it("samples a video shot inside its cuts and reports no verdict without a tolerance", async () => {
    const clip = join(fixtures, "media/moving-disc.mp4");
    const media = await probeCompositionVideo(clip);
    const composition = {
      schemaVersion: "composition-1",
      id: "cgt-product-video",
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
          effects: [{ id: "look", effect: "grade.primary", params: primary }],
        },
      ],
    };
    const input = join(root, "video.json");
    await writeFile(input, JSON.stringify(composition));
    const region = { x: 0, y: 0, width: 64, height: 64 };
    const spec = {
      schema: "still-shift-product-color-spec-1",
      layer: "clip",
      reference: { lab: [50, 0, 0] },
      shots: [
        { id: "A", frames: [0, 24], region },
        { id: "B", frames: [24, 48], region },
      ],
    };
    const specPath = join(root, "video-spec.json");
    await writeFile(specPath, JSON.stringify(spec));
    const result = await run([
      "product-color",
      "--input",
      input,
      "--spec",
      specPath,
    ]);
    expect(result.code, result.stderr).toBe(0);
    const report = ProductColorReportSchema.parse(JSON.parse(result.stdout));
    expect(report.effects).toEqual(["look"]);
    expect(report.settings).toEqual({
      samples: 3,
      gate: {},
      hueMinChroma: 6,
    });
    expect(report.tolerance).toBeNull();
    expect(report.shots.map((s) => s.sampledFrames)).toEqual([
      [4, 12, 20],
      [28, 36, 48 - 4],
    ]);
    for (const shot of report.shots) {
      expect(shot.pixels).toBe(64 * 64);
      expect(shot.spread).not.toBeNull();
      expect(Object.values(shot.verdicts)).toEqual([null, null, null, null]);
      expect(shot.grade.distance).toBeGreaterThan(0);
    }
  });

  it("refuses a bad spec, a shot outside the frame and an empty selection", async () => {
    const { input } = await chartComposition();
    const write = async (name: string, spec: unknown) => {
      const path = join(root, name);
      await writeFile(path, JSON.stringify(spec));
      return run(["product-color", "--input", input, "--spec", path]);
    };
    const base = {
      schema: "still-shift-product-color-spec-1",
      layer: "chart",
      reference: { lab: [50, 0, 0] },
      shots: [{ id: "S1", frames: [0, 1], region: patch }],
    };
    const bad = await write("bad.json", { ...base, samples: 0 });
    expect(bad.code).not.toBe(0);
    expect(failure(bad.stderr).diagnostics[0]!.code).toBe(
      "comp-product-color-spec",
    );
    const outside = await write("outside.json", {
      ...base,
      shots: [{ id: "S1", frames: [0, 2], region: patch }],
    });
    expect(failure(outside.stderr).diagnostics[0]!.code).toBe(
      "comp-product-color-frames",
    );
    const empty = await write("empty.json", {
      ...base,
      gate: { lightness: [99, 100] },
    });
    expect(failure(empty.stderr).diagnostics[0]!.code).toBe(
      "comp-product-color-empty",
    );
    // A blur is not a grade: it would measure different content.
    const blurred = JSON.parse(await readFile(input, "utf8"));
    blurred.layers[0].effects.push({
      id: "soft",
      effect: "blur.primitive",
      params: { radius: 2 },
    });
    const blurredInput = join(root, "chart-blurred.json");
    await writeFile(blurredInput, JSON.stringify(blurred));
    const basePath = join(root, "base.json");
    await writeFile(basePath, JSON.stringify(base));
    const notColour = await run([
      "product-color",
      "--input",
      blurredInput,
      "--spec",
      basePath,
    ]);
    expect(failure(notColour.stderr).diagnostics[0]).toMatchObject({
      code: "comp-product-color-effects",
      path: "layers.chart.effects.1",
    });
    // A reversed gate is the spec's fault, not an empty region's.
    const reversed = await write("reversed.json", {
      ...base,
      gate: { lightness: [80, 20] },
    });
    expect(failure(reversed.stderr).diagnostics[0]).toMatchObject({
      code: "comp-product-color-spec",
      path: "gate.lightness",
    });
    const layer = await write("layer.json", { ...base, layer: "missing" });
    expect(failure(layer.stderr).diagnostics[0]!.code).toBe(
      "comp-product-color-layer",
    );
  });
});
