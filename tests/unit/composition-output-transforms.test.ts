/**
 * CG8: the composition output transform and gamut compression — contract,
 * where they apply (scene-referred video only) and the source stage's exit.
 * Design: docs/color-grading-cg8-decisions.md § 2.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  GAMUT_COMPRESSIONS,
  OUTPUT_TRANSFORMS,
  sourceTransform,
  workingGamutCompression,
  workingToOutput,
  type Rgb,
  type SourceEncoding,
} from "@still-shift/color-science";
import {
  COMPOSITION_GAMUT_COMPRESSIONS,
  COMPOSITION_OUTPUT_TRANSFORMS,
  compositionSceneSample,
  CompositionSchema,
  validateComposition,
  type Composition,
  type CompositionAsset,
} from "@still-shift/scene-contract";
import { evaluateComp } from "../../packages/renderer-core/src/composition/evaluate/index.ts";
import {
  isSceneReferred,
  quantizeGrade,
  sourceStagePixels,
} from "../../packages/renderer-core/src/composition/render/float-grade.ts";
import {
  buildRenderGraph,
  type RenderOp,
  type SceneStage,
} from "../../packages/renderer-core/src/composition/render/graph.ts";

const fixture = (): Composition =>
  CompositionSchema.parse(
    JSON.parse(
      readFileSync(
        new URL(
          "../../benchmarks/fixtures/composition/ce13/contract.json",
          import.meta.url,
        ),
        "utf8",
      ),
    ),
  );
type Video = Extract<CompositionAsset, { type: "video" }>;
const SLOG3 = {
  primaries: "unspecified",
  transfer: "unspecified",
  matrix: "bt709",
  range: "tv",
  encoding: "sony-slog3-sgamut3",
} as const;

const stages = (doc: Composition): SceneStage[] => {
  const found: SceneStage[] = [];
  const walk = (ops: readonly RenderOp[]) => {
    for (const op of ops) {
      if (op.kind === "isolate") walk(op.ops);
      if (op.kind !== "draw") continue;
      if (op.content.type === "surface") walk(op.content.surface.ops);
      if (op.content.type === "image" && op.content.media?.scene)
        found.push(op.content.media.scene);
    }
  };
  walk(buildRenderGraph(doc, evaluateComp(doc, 0)).root.ops);
  return found;
};

describe("CG8 contract", () => {
  it("lists match @still-shift/color-science", () => {
    expect([...COMPOSITION_OUTPUT_TRANSFORMS]).toEqual([...OUTPUT_TRANSFORMS]);
    expect([...COMPOSITION_GAMUT_COMPRESSIONS]).toEqual([
      ...GAMUT_COMPRESSIONS,
    ]);
  });

  it("accepts the fields on colorManagement and rejects unknown values", () => {
    const doc = fixture();
    doc.colorManagement = {
      outputTransform: "aces-2.0-sdr-100nit-rec709",
      gamutCompression: "aces-rgc-1.3",
    };
    expect(
      validateComposition(doc).diagnostics.filter(
        (d) => d.severity === "error",
      ),
    ).toEqual([]);
    expect(
      CompositionSchema.safeParse({
        ...doc,
        colorManagement: { outputTransform: "filmic" },
      }).success,
    ).toBe(false);
  });
});

describe("where the output transform applies", () => {
  it("is scene-referred: camera encodings, PQ and HLG", () => {
    const display = (transfer: "srgb" | "pq" | "hlg"): SourceEncoding => ({
      kind: "display",
      primaries: "bt2020",
      transfer,
    });
    expect(isSceneReferred({ kind: "camera", id: "sony-slog3-sgamut3" })).toBe(
      true,
    );
    expect(isSceneReferred(display("pq"))).toBe(true);
    expect(isSceneReferred(display("hlg"))).toBe(true);
    expect(isSceneReferred(display("srgb"))).toBe(false);
  });

  it("leaves a CG7 stage unchanged when the fields are absent or default", () => {
    for (const colorManagement of [
      {},
      { outputTransform: "clip" as const, gamutCompression: "none" as const },
    ]) {
      const doc = fixture();
      doc.colorManagement = colorManagement;
      (doc.assets[0] as Video).color = SLOG3;
      const [stage] = stages(doc);
      expect(Object.keys(stage!).sort()).toEqual([
        "effects",
        "encoding",
        "working",
      ]);
    }
  });

  it("is set on a scene-referred video's stage, never on a display-referred one", () => {
    const doc = fixture();
    doc.colorManagement = {
      outputTransform: "aces-2.0-sdr-100nit-rec709",
      gamutCompression: "aces-rgc-1.3",
    };
    const sdr = stages(doc);
    expect(sdr).toHaveLength(1);
    expect(sdr[0]!.output).toBeUndefined();
    expect(sdr[0]!.gamutCompression).toBeUndefined();
    (doc.assets[0] as Video).color = SLOG3;
    const [scene] = stages(doc);
    expect(scene!.output).toBe("aces-2.0-sdr-100nit-rec709");
    expect(scene!.gamutCompression).toBe("aces-rgc-1.3");
  });
});

describe("the source stage exit", () => {
  const encoding: SourceEncoding = { kind: "camera", id: "sony-slog3-sgamut3" };
  // S-Log3 code values (10-bit, full range per CG7): black, 18% grey, 90%
  // white, a highlight, and a saturated red-ish sample.
  const codes: Rgb[] = [
    [95, 95, 95],
    [420, 420, 420],
    [598, 598, 598],
    [700, 700, 700],
    [800, 300, 250],
  ];
  const samples = new Uint16Array(
    codes.flatMap(([r, g, b]) =>
      [r, g, b].map((c) => (c << 6) | (c >> 4)).concat(65535),
    ),
  );
  const run = (stage: Partial<SceneStage>) => {
    const out = new Uint8ClampedArray(codes.length * 4);
    sourceStagePixels(
      samples,
      codes.length,
      1,
      { working: "acescct", encoding, effects: [], ...stage },
      out,
    );
    return [...out];
  };
  const expected = (
    exit: (v: Rgb) => Rgb,
    compress: ((v: Rgb) => Rgb) | null,
  ) => {
    const input = sourceTransform(encoding, "acescct");
    return codes.flatMap((_, i) => {
      const s = (c: number) => compositionSceneSample(samples[i * 4 + c]!);
      let w = input.toWorking([s(0), s(1), s(2)]);
      if (compress) w = compress(w);
      return [...exit(w).map(quantizeGrade), 255];
    });
  };

  it("clips colorimetrically without an output transform (CG7)", () => {
    expect(run({})).toEqual(expected(workingToOutput("acescct", "clip"), null));
  });

  it("tone-maps through ACES 2.0 when the stage carries it", () => {
    const aces = run({ output: "aces-2.0-sdr-100nit-rec709" });
    expect(aces).toEqual(
      expected(workingToOutput("acescct", "aces-2.0-sdr-100nit-rec709"), null),
    );
    const clip = run({});
    // Measured 2026-12-01: 90% white (598) and the highlight (700) clip to
    // 255 in CG7 but roll off to 193 and 235; 18% grey lands at 68, not 96
    // (the tonescale renders grey at c_d = 10 cd/m²). 940 reaches 255 in both.
    expect(clip.slice(8, 15).filter((_, i) => i % 4 !== 3)).toEqual([
      255, 255, 255, 255, 255, 255,
    ]);
    expect(aces.slice(8, 11)).toEqual([193, 193, 193]);
    expect(aces.slice(12, 15)).toEqual([235, 235, 235]);
    expect(aces[4]!).toBeLessThan(clip[4]!);
  });

  it("applies RGC after the input transform", () => {
    const compressed = run({ gamutCompression: "aces-rgc-1.3" });
    expect(compressed).toEqual(
      expected(
        workingToOutput("acescct", "clip"),
        workingGamutCompression("acescct", "aces-rgc-1.3"),
      ),
    );
  });
});

describe("preview view transform", () => {
  const scene = (view?: "clip" | "aces-2.0-sdr-100nit-rec709" | "none") => {
    const doc = fixture();
    doc.colorManagement = { outputTransform: "aces-2.0-sdr-100nit-rec709" };
    (doc.assets[0] as Video).color = SLOG3;
    const found: SceneStage[] = [];
    const walk = (ops: readonly RenderOp[]) => {
      for (const op of ops) {
        if (op.kind === "isolate") walk(op.ops);
        if (op.kind === "draw" && op.content.type === "image")
          if (op.content.media?.scene) found.push(op.content.media.scene);
      }
    };
    walk(
      buildRenderGraph(
        doc,
        evaluateComp(doc, 0),
        view ? { viewTransform: view } : {},
      ).root.ops,
    );
    return found[0]!;
  };

  it("replaces the output transform of a scene-referred source", () => {
    expect(scene().output).toBe("aces-2.0-sdr-100nit-rec709");
    expect(scene("clip").output).toBeUndefined();
    expect(scene("none").output).toBe("none");
    expect(scene("aces-2.0-sdr-100nit-rec709").output).toBe(
      "aces-2.0-sdr-100nit-rec709",
    );
  });

  it("never touches a display-referred source", () => {
    const doc = fixture();
    doc.colorManagement = {};
    const graph = buildRenderGraph(doc, evaluateComp(doc, 0), {
      viewTransform: "none",
    });
    expect(JSON.stringify(graph)).not.toContain('"output"');
  });

  it("none shows working values unconverted, clipped to 0–1", () => {
    const samples = new Uint16Array([
      ...[420, 420, 420].map((c) => (c << 6) | (c >> 4)),
      65535,
    ]);
    const out = new Uint8ClampedArray(4);
    const encoding: SourceEncoding = {
      kind: "camera",
      id: "sony-slog3-sgamut3",
    };
    sourceStagePixels(
      samples,
      1,
      1,
      { working: "acescct", encoding, effects: [], output: "none" },
      out,
    );
    const s = compositionSceneSample(samples[0]!);
    const working = sourceTransform(encoding, "acescct").toWorking([s, s, s]);
    expect([...out]).toEqual([...working.map(quantizeGrade), 255]);
  });
});
