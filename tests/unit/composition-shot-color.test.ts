// CG10a skin and shot colour lint: policy, pure rules over measured shots and
// the per-frame reduction (docs/color-grading-engine-plan.md, CG10a).
import { describe, expect, it } from "vitest";
import {
  validateComposition,
  type Composition,
} from "@still-shift/scene-contract";
import { analyzeCompositionQuality } from "../../packages/renderer-core/src/story-quality.ts";
import {
  SHOT_COLOR_MINIMUM_SKIN_PIXELS,
  type ShotColorReport,
} from "../../packages/renderer-core/src/composition/shot-color.ts";
import type {
  CompositionShotColor,
  ShotColorShotEvidence,
  ShotColorSide,
} from "../../packages/renderer-core/src/composition/shot-color-policy.ts";
import type { CompositionQualityPolicy } from "../../packages/renderer-core/src/composition/quality-policy.ts";
import {
  coveredPixels,
  matteGray,
  matteTiming,
  SHOT_COLOR_FRAME_BYTES,
  SHOT_COLOR_SAMPLES,
  shotColorBatchFrames,
  shotSideAccumulator,
  skinMatteComposition,
  ungradedComposition,
} from "../../packages/animation-engine/src/composition-shot-color.ts";
import { SKIN_MATCH_LIMITS } from "../../packages/animation-engine/src/composition-color-skin.ts";

type Layer = Composition["layers"][number];
const plate = (id: string, extra: Partial<Layer> = {}) =>
  ({
    id,
    type: "solid",
    size: [320, 320],
    color: "#808080",
    ...extra,
  }) as Layer;
const composition = (layers: Layer[] = [], frameCount = 40): Composition =>
  ({
    schemaVersion: "composition-1",
    id: "shots",
    width: 320,
    height: 320,
    fps: 24,
    frameCount,
    assets: [],
    layers: [plate("clip"), plate("matte", { enabled: false }), ...layers],
  }) as Composition;

const shots = ["A", "B", "C", "D"].map((id, i) => ({
  id,
  start: i * 10,
  end: i * 10 + 10,
}));
const side = (
  skin: [number, number, number] | null,
  tone: Partial<NonNullable<ShotColorSide["tone"]>> = {},
): ShotColorSide => ({
  skin,
  tone: { luma: 0.4, neutral: [1, 1], saturation: 0.3, ...tone },
});
const measured = (
  graded: ShotColorSide,
  source: ShotColorSide = graded,
  extra: Partial<ShotColorShotEvidence> = {},
): ShotColorShotEvidence => ({
  sampledFrames: [1, 3, 5, 7, 9],
  coveredFrames: 5,
  skinPixels: 5000,
  coveredPixels: [512000, 512000],
  source,
  graded,
  ...extra,
});
const everyShot = { A: "clip", B: "clip", C: "clip", D: "clip" };
const lint = (
  shotColor: Partial<CompositionShotColor>,
  evidence?: Record<string, ShotColorShotEvidence>,
  options: {
    layers?: Layer[];
    policy?: Partial<CompositionQualityPolicy>;
    comp?: Composition;
  } = {},
) => {
  const report = analyzeCompositionQuality(
    options.comp ?? composition(options.layers),
    {
      shots,
      // The fixture is a still picture; only the colour rules are tested here.
      maxFrozenFrames: 100,
      ...options.policy,
      shotColor: { footage: everyShot, ...shotColor },
      ...(evidence ? { shotColorEvidence: { shots: evidence } } : {}),
    },
  );
  return {
    report,
    color: report.shotColor as ShotColorReport,
    found: report.diagnostics.filter((d) => d.shotColor),
  };
};
const skin = { matte: "matte" };
const neutralSkin = side([60, 14, 20]);

describe("shotColor policy", () => {
  it("leaves lint and its report unchanged when it is not declared", () => {
    const base = analyzeCompositionQuality(composition(), {
      shots,
      maxFrozenFrames: 100,
    });
    expect(base).not.toHaveProperty("shotColor");
    const { shotColor, ...rest } = lint({}).report;
    expect(shotColor).toBeDefined();
    // The block is the only addition; the other rules keep their bytes.
    expect(JSON.stringify(rest)).toBe(JSON.stringify(base));
  });

  it("can be saved in the composition's reading policy", () => {
    const comp = composition();
    comp.metadata = {
      readingPolicy: { shots, shotColor: { footage: { A: "clip" } } },
    };
    expect(analyzeCompositionQuality(comp).shotColor?.shots).toHaveLength(1);
  });

  it.each([
    ["an unknown shot", { footage: { Z: "clip" } }, "shotColor.footage.Z"],
    ["an unknown layer", { footage: { A: "gone" } }, "shotColor.footage.A"],
    ["an unknown matte", { skin: { matte: "gone" } }, "shotColor.skin.matte"],
    [
      "a layer without a picture",
      { footage: { A: "grade" } },
      "shotColor.footage.A",
    ],
    [
      "a waiver of a skipped shot",
      {
        footage: { A: "clip" },
        waivers: [
          { shot: "B", rules: ["skin-target" as const], reason: "studio" },
        ],
      },
      "shotColor.waivers.0.shot",
    ],
    [
      "a target tolerance without a target",
      { skin, tolerance: { skinTarget: 1 } },
      "shotColor.tolerance.skinTarget",
    ],
    [
      "a skin tolerance without a matte",
      { tolerance: { skinCut: 1 } },
      "shotColor.tolerance.skinCut",
    ],
  ])("refuses %s", (_, shotColor, path) => {
    const layers = [{ id: "grade", type: "adjustment" } as Layer];
    try {
      lint(shotColor as Partial<CompositionShotColor>, undefined, { layers });
    } catch (error) {
      expect(
        (error as { diagnostics: { code: string; path: string }[] })
          .diagnostics[0],
      ).toMatchObject({ code: "comp-lint-shot-color", path });
      return;
    }
    throw Error("Expected a policy error");
  });

  it.each([
    [{ footage: {} }],
    [{ waivers: [{ shot: "A", rules: ["skin-target"], reason: "" }] }],
    [{ waivers: [{ shot: "A", rules: [], reason: "studio" }] }],
    [{ tolerance: { tone: { saturation: [1.1, 1.2] } } }],
    [{ tolerance: { skinCuts: 2 } }],
  ])("refuses the malformed block %j", (shotColor) => {
    expect(() =>
      lint(shotColor as unknown as Partial<CompositionShotColor>),
    ).toThrow();
  });
});

describe("skin-target", () => {
  const target: [number, number, number] = [50, 14, 20];
  const evidence = {
    A: measured(side([60, 14, 20])),
    // 3-4-5: exactly 5 Δab from the target, 10 before the grade.
    B: measured(side([45, 17, 24]), side([45, 20, 28])),
    C: measured(side([60, 14, 21])),
    D: measured(side([60, 14, 20])),
  };
  it("judges a*b* only, against the declared tolerance", () => {
    const { color, found } = lint(
      { skin: { matte: "matte", target }, tolerance: { skinTarget: 4.9 } },
      evidence,
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      code: "skin-target",
      severity: "warning",
      frames: [10, 19],
      node: "clip",
      path: "layers.0",
      shot: "B",
      measured: 5,
      shotColor: {
        shots: ["B"],
        tolerance: 4.9,
        before: 10,
        deltaL: -5,
        cause: "footage",
      },
    });
    // A is 10 L* away and still within.
    expect(color.shots.map((shot) => shot.skinTarget)).toMatchObject([
      { status: "within", distance: 0, deltaL: 10 },
      { status: "exceeded", distance: 5 },
      { status: "within", distance: 1 },
      { status: "within", distance: 0 },
    ]);
  });
  it("passes at the tolerance and blames the grade when only it exceeds", () => {
    const judge = (bound: number, source: ShotColorSide) =>
      lint(
        { skin: { matte: "matte", target }, tolerance: { skinTarget: bound } },
        { ...evidence, B: measured(side([45, 17, 24]), source) },
      ).found;
    expect(judge(5, side([45, 14, 20]))).toEqual([]);
    expect(judge(4, side([45, 14, 20]))[0]!.shotColor!.cause).toBe("grade");
  });
  it("reports and does not judge without a tolerance", () => {
    const { color, found, report } = lint(
      { skin: { matte: "matte", target } },
      evidence,
    );
    expect(found).toEqual([]);
    expect(report.status).toBe("passed");
    expect(color.shots.map((shot) => shot.skinTarget!.status)).toEqual(
      Array(4).fill("no-tolerance"),
    );
    expect(color.skinCuts!.map((cut) => cut.status)).toEqual(
      Array(3).fill("no-tolerance"),
    );
    expect(
      color.toneCuts.flatMap((cut) => [
        cut.luma.status,
        cut.neutral.status,
        cut.saturation.status,
      ]),
    ).toEqual(Array(9).fill("no-tolerance"));
  });
});

describe("skin-shot-mismatch", () => {
  const step = side([60, 17, 24]);
  const evidence = {
    A: measured(neutralSkin),
    B: measured(step, neutralSkin),
    C: measured(step),
    D: measured(step),
  };
  it("flags the cut, says which side caused it, and can be raised to an error", () => {
    const { found, color } = lint(
      { skin, tolerance: { skinCut: 2 } },
      evidence,
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      code: "skin-shot-mismatch",
      severity: "warning",
      frames: [9, 10],
      measured: 5,
      shot: "B",
      shotColor: { shots: ["A", "B"], before: 0, cause: "grade" },
    });
    expect(color.skinCuts!.map((cut) => cut.status)).toEqual([
      "exceeded",
      "within",
      "within",
    ]);
    const { report } = lint({ skin, tolerance: { skinCut: 2 } }, evidence);
    expect(report.status).toBe("passed");
    const raised = lint({ skin, tolerance: { skinCut: 2 } }, evidence, {
      policy: { severities: { "skin-shot-mismatch": "error" } },
    });
    expect(raised.report.status).toBe("failed");
  });
  it("compares the nearest shots that have skin and says who has none", () => {
    const few = (graded: ShotColorSide) =>
      measured(graded, graded, {
        skinPixels: SHOT_COLOR_MINIMUM_SKIN_PIXELS - 1,
      });
    const { color, found } = lint(
      {
        skin: { matte: "matte", target: [60, 14, 20] },
        tolerance: { skinCut: 2, skinTarget: 2 },
      },
      { ...evidence, B: few(side([60, 90, 90])), C: few(side(null)) },
    );
    expect(color.skinCuts).toMatchObject([
      { from: "A", to: "D", status: "exceeded", distance: 5 },
    ]);
    expect(found[0]!.frames).toEqual([9, 30]);
    expect(color.shots[1]).toMatchObject({
      before: { skin: null },
      after: { skin: null },
      skinTarget: { status: "unmeasured" },
    });
    expect(color.limitations).toHaveLength(1);
    expect(color.limitations[0]).toContain('"B", "C"');
  });
  it("measures the same skin floor as T4", () => {
    expect(SHOT_COLOR_MINIMUM_SKIN_PIXELS).toBe(SKIN_MATCH_LIMITS.corePixels);
  });
});

describe("tone-shot-mismatch", () => {
  const tolerance = {
    tone: {
      luma: 0.03,
      neutral: 0.04,
      saturation: [0.8, 1.25] as [number, number],
    },
  };
  it("gives one finding per measure that exceeds", () => {
    const { found, color } = lint(
      { tolerance },
      {
        A: measured(side(null)),
        B: measured(
          side(null, { luma: 0.35, neutral: [1.05, 0.98], saturation: 0.15 }),
          side(null, { luma: 0.35 }),
        ),
        C: measured(
          side(null, { luma: 0.36, neutral: [1.04, 0.98], saturation: 0.16 }),
        ),
        D: measured(
          side(null, { luma: 0.38, neutral: [1.04, 0.99], saturation: 0.17 }),
        ),
      },
    );
    expect(
      found.map((d) => [
        d.shotColor!.dimension,
        d.measured,
        d.shotColor!.cause,
      ]),
    ).toEqual([
      ["luma", 0.05, "footage"],
      ["neutral", 0.05, "grade"],
      ["saturation", 0.5, "grade"],
    ]);
    expect(new Set(found.map((d) => d.code))).toEqual(
      new Set(["tone-shot-mismatch"]),
    );
    expect(color.toneCuts[0]!.luma.change).toBe(-0.05);
    expect(color.toneCuts[1]).toMatchObject({
      luma: { status: "within" },
      neutral: { status: "within" },
      saturation: { status: "within" },
    });
    expect(color).not.toHaveProperty("skinCuts");
  });
  it("lists a cut without enough neutral pixels and judges its other measures", () => {
    const { color, found } = lint(
      { tolerance },
      {
        A: measured(side(null)),
        B: measured(side(null, { neutral: null, luma: 0.6 })),
        C: measured(side(null)),
        D: measured(side(null)),
      },
    );
    expect(color.toneCuts.map((cut) => cut.neutral.status)).toEqual([
      "unmeasured",
      "unmeasured",
      "within",
    ]);
    expect(color.limitations[0]).toContain('"A" → "B", "B" → "C"');
    expect(found.map((d) => d.shotColor!.dimension)).toEqual(["luma", "luma"]);
  });
  it("sees a gray shot beside a coloured one, and two gray shots as equal", () => {
    const { color } = lint(
      { tolerance },
      {
        A: measured(side(null, { saturation: 0 })),
        B: measured(side(null)),
        C: measured(side(null, { saturation: 0 })),
        D: measured(side(null, { saturation: 0 })),
      },
    );
    expect(color.toneCuts.map((cut) => cut.saturation.status)).toEqual([
      "exceeded",
      "exceeded",
      "within",
    ]);
  });
});

describe("waivers", () => {
  const off = side([60, 24, 20], { luma: 0.8 });
  const evidence = {
    A: measured(neutralSkin),
    B: measured(off),
    C: measured(side([60, 14, 20], { luma: 0.5 })),
    D: measured(side([60, 14, 20], { luma: 0.5 })),
  };
  const waivers = [
    { shot: "B", rules: ["tone-shot-mismatch" as const], reason: "studio" },
  ];
  it("reports a waived shot, compares its neighbours and still judges its skin", () => {
    const { color, found } = lint(
      { skin, waivers, tolerance: { skinCut: 5, tone: { luma: 0.05 } } },
      evidence,
    );
    expect(
      color.toneCuts.map((cut) => [cut.from, cut.to, cut.luma.status]),
    ).toEqual([
      ["A", "B", "waived"],
      ["A", "C", "exceeded"],
      ["B", "C", "waived"],
      ["C", "D", "within"],
    ]);
    // The waived cut keeps its measured value.
    expect(color.toneCuts[0]!.luma.change).toBe(0.4);
    expect(color.waivers).toEqual(waivers);
    expect(found.map((d) => [d.code, d.shotColor!.shots.join("-")])).toEqual([
      ["skin-shot-mismatch", "A-B"],
      ["tone-shot-mismatch", "A-C"],
      ["skin-shot-mismatch", "B-C"],
    ]);
  });
  it("waives the target of one shot", () => {
    const { color, found } = lint(
      {
        skin: { matte: "matte", target: [60, 14, 20] },
        tolerance: { skinTarget: 2 },
        waivers: [{ shot: "B", rules: ["skin-target"], reason: "sunset" }],
      },
      evidence,
    );
    expect(found).toEqual([]);
    expect(color.shots[1]!.skinTarget).toMatchObject({
      status: "waived",
      distance: 10,
    });
  });
});

describe("what was not measured", () => {
  it("says lint without pixels measured nothing", () => {
    const { color, found } = lint({
      skin,
      tolerance: { skinCut: 1, tone: { luma: 0.01 } },
    });
    expect(found).toEqual([]);
    expect(color).toMatchObject({
      measured: false,
      skinCuts: [],
      toneCuts: [],
    });
    expect(color.limitations).toEqual([
      expect.stringContaining("--pixels true"),
    ]);
  });
  it("gives the runner's reason when it could not measure", () => {
    const report = analyzeCompositionQuality(composition(), {
      shots,
      shotColor: { footage: everyShot, tolerance: { tone: { luma: 0 } } },
      shotColorEvidence: { shots: {}, unmeasured: "the frame is too large." },
    });
    expect(report.shotColor).toMatchObject({
      measured: false,
      toneCuts: [],
      limitations: [
        "Skin and shot colour were not measured: the frame is too large.",
      ],
    });
  });
  it("names skipped shots, and compares the footage on either side", () => {
    const { color } = lint(
      { footage: { A: "clip", C: "clip" } },
      { A: measured(neutralSkin), C: measured(neutralSkin) },
    );
    expect(color.skippedShots).toEqual(["B", "D"]);
    expect(color.toneCuts.map((cut) => [cut.from, cut.to])).toEqual([
      ["A", "C"],
    ]);
  });
  it("names shots whose footage draws nothing or only in part", () => {
    const empty = { skin: null, tone: null };
    const { color } = lint(
      { skin },
      {
        A: measured(neutralSkin, neutralSkin, { coveredFrames: 3 }),
        B: measured(empty, empty, { coveredFrames: 0, skinPixels: 0 }),
        C: measured(neutralSkin, neutralSkin, { coveredPixels: [900, 800] }),
        D: measured(neutralSkin),
      },
    );
    expect(color.toneCuts.map((cut) => [cut.from, cut.to])).toEqual([
      ["A", "C"],
      ["C", "D"],
    ]);
    expect(color.limitations).toEqual([
      expect.stringMatching(/draws nothing .*"B"/),
      expect.stringMatching(/"A" draws on only 3 of 5/),
      expect.stringMatching(/change which pixels it covers in "C"/),
    ]);
  });

  const all = Object.fromEntries(
    shots.map(({ id }) => [id, measured(neutralSkin)]),
  );
  const grade = (extra: Partial<Layer> = {}) =>
    ({
      id: "finish",
      type: "adjustment",
      effects: [{ id: "look", effect: "grade.cdl" }],
      ...extra,
    }) as Layer;
  it.each([
    ["above the footage", grade(), ["A", "B", "C", "D"]],
    ["above two shots", grade({ inPoint: 15, outPoint: 25 }), ["B", "C"]],
    ["that only blends", grade({ effects: [], blendMode: "multiply" }), ["A"]],
  ])("names an adjustment layer %s", (_, layer, over) => {
    const comp = composition([layer]);
    expect(validateComposition(comp)).toBeTruthy();
    const [limitation, ...rest] = lint({}, all, { comp }).color.limitations;
    expect(rest).toEqual([]);
    expect(limitation).toContain('"finish"');
    for (const id of over) expect(limitation).toContain(`"${id}"`);
    if (over.length === 2) expect(limitation).not.toContain('"A"');
  });
  it.each([
    ["hidden", [grade({ enabled: false })]],
    ["empty", [grade({ effects: [] })]],
    [
      "switched off",
      [grade({ effects: [{ id: "x", effect: "grade.cdl", enabled: false }] })],
    ],
    [
      "in a hidden group",
      [
        {
          id: "group",
          type: "group",
          size: [320, 320],
          enabled: false,
        } as Layer,
        grade({ parent: "group" }),
      ],
    ],
  ])("does not name an adjustment layer that is %s", (_, layers) => {
    expect(lint({}, all, { layers }).color.limitations).toEqual([]);
  });
  it("does not name one below the footage, also when the footage is grouped", () => {
    const comp = composition();
    comp.layers = [
      grade(),
      { id: "group", type: "group", size: [320, 320] } as Layer,
      plate("clip", { parent: "group" }),
    ];
    expect(lint({}, all, { comp }).color.limitations).toEqual([]);
    // The group draws the clip where the group sits: now below the grade.
    comp.layers = [
      { id: "group", type: "group", size: [320, 320] } as Layer,
      grade(),
      plate("clip", { parent: "group" }),
    ];
    expect(lint({}, all, { comp }).color.limitations).toHaveLength(1);
  });
  it("names effects that are not colour effects, and a matte placed elsewhere", () => {
    const comp = composition();
    comp.layers[0] = plate("clip", {
      transform: { position: [10, 0], opacity: 0.5 },
      effects: [{ id: "soft", effect: "blur.gaussian" }],
    });
    const { limitations } = lint({ skin }, all, { comp }).color;
    expect(limitations).toEqual([
      expect.stringContaining('Skin matte "matte" is not placed like "clip"'),
      expect.stringContaining('"clip" (blur.gaussian)'),
    ]);
  });
});

describe("matte timing", () => {
  const source = (id: string, frameCount = 60) => ({
    id,
    type: "video",
    path: `${id}.mp4`,
    sha256: `sha256:${"a".repeat(64)}`,
    width: 320,
    height: 320,
    frameCount,
    frameRate: { numerator: 24, denominator: 1 },
    color: {
      primaries: "bt709",
      transfer: "bt709",
      matrix: "bt709",
      range: "tv",
    },
  });
  const video = (id: string, asset: string, extra: object = {}) =>
    ({ id, type: "video", asset, size: [320, 320], ...extra }) as Layer;
  const timing = (matte: object, matteFrames = 60, footage: object = {}) => {
    const comp = composition();
    comp.assets = [source("v"), source("m", matteFrames)] as never;
    comp.layers = [
      video("clip", "v", footage),
      video("matte", "m", { enabled: false, ...matte }),
    ];
    return matteTiming(
      comp,
      "clip",
      skinMatteComposition(comp, "matte"),
      [1, 3, 5],
    );
  };
  it("passes a matte that runs with the footage, also when the grade reads it", () => {
    expect(timing({})).toBeUndefined();
    expect(
      timing({}, 60, {
        effects: [
          {
            id: "key",
            effect: "grade.key",
            params: { matteMode: 1 },
            inputs: { matte: "matte" },
          },
        ],
      }),
    ).toBeUndefined();
  });
  it("sees a matte that starts late", () => {
    expect(timing({ startFrame: 2 })).toBe("differs");
  });
  it("does not guess when the sources have different lengths", () => {
    expect(timing({}, 40)).toBe("unknown");
  });
  it("has nothing to compare for a still", () => {
    const comp = composition();
    expect(
      matteTiming(comp, "clip", skinMatteComposition(comp, "matte"), [1]),
    ).toBeUndefined();
  });
  it("is listed per shot, and never judged", () => {
    const late = measured(neutralSkin, neutralSkin, { matteTiming: "differs" }),
      unpaired = measured(neutralSkin, neutralSkin, {
        matteTiming: "unknown",
      }),
      same = measured(neutralSkin);
    const { color, found } = lint(
      { skin },
      { A: same, B: late, C: late, D: unpaired },
    );
    expect(found).toEqual([]);
    expect(color.limitations).toEqual([
      expect.stringContaining(
        'shows other source frames than the footage in "B", "C"',
      ),
      expect.stringContaining('was not checked in "D"'),
    ]);
  });
});

describe("before the grade", () => {
  const look = { effects: [{ id: "look", effect: "grade.primary" }] };
  const off = (layers: readonly Layer[]) =>
    layers
      .filter((layer) => layer.effects?.every((e) => e.enabled === false))
      .map((layer) => layer.id);
  const group = (id: string, extra: Partial<Layer> = {}) =>
    ({ id, type: "group", size: [320, 320], ...look, ...extra }) as Layer;

  it("switches off the grade of the layer, its parents and its content", () => {
    const comp = composition([
      group("outer"),
      group("inner", { parent: "outer" }),
      plate("shot", { parent: "inner", ...look }),
      plate("other", { parent: "outer", ...look }),
      { ...plate("reel", look), type: "precomp", comp: "cut" } as Layer,
    ]);
    comp.precomps = [
      { id: "cut", layers: [{ ...plate("nested", look) }] },
      { id: "elsewhere", layers: [{ ...plate("nested", look) }] },
    ] as never;
    expect(off(ungradedComposition(comp, "shot").layers)).toEqual([
      "outer",
      "inner",
      "shot",
    ]);
    expect(off(ungradedComposition(comp, "outer").layers)).toEqual([
      "outer",
      "inner",
      "shot",
      "other",
    ]);
    const reel = ungradedComposition(comp, "reel");
    expect(off(reel.layers)).toEqual(["reel"]);
    expect(reel.precomps!.map(({ layers }) => off(layers))).toEqual([
      ["nested"],
      [],
    ]);
  });
  it("stays valid when an expression drives the grade", () => {
    const comp = composition();
    comp.layers[0] = plate("clip", look);
    comp.expressions = { "clip.effects[look].gainR": { source: "1.1" } };
    expect(validateComposition(comp).ok).toBe(true);
    expect(validateComposition(ungradedComposition(comp, "clip")).ok).toBe(
      true,
    );
  });
  it("names an effect on a parent that is not a colour effect", () => {
    const comp = composition();
    comp.layers = [
      group("group", { effects: [{ id: "soft", effect: "blur.gaussian" }] }),
      plate("clip", { parent: "group" }),
    ];
    const same = measured(neutralSkin);
    const all = { A: same, B: same, C: same, D: same };
    expect(lint({}, all, { comp }).color.limitations).toEqual([
      expect.stringContaining('"clip" (blur.gaussian)'),
    ]);
  });
});

describe("reducing frames", () => {
  it("holds at most 128 MiB of frame data, whatever the frame size", () => {
    expect(SHOT_COLOR_FRAME_BYTES).toBe(128 * 1024 * 1024);
    for (const [width, height, frames] of [
      [96, 160, SHOT_COLOR_SAMPLES],
      [1080, 1920, SHOT_COLOR_SAMPLES],
      [2160, 3840, 1],
      [4096, 2160, 1],
      [8192, 8192, 0],
    ] as const) {
      const batch = shotColorBatchFrames(width, height);
      expect(batch, `${width}x${height}`).toBe(frames);
      if (batch)
        expect(
          width * height * (batch * 4 * (1 + 4 / 3) + SHOT_COLOR_SAMPLES),
        ).toBeLessThanOrEqual(SHOT_COLOR_FRAME_BYTES);
    }
  });
  it("measures only the pixels the footage covers", () => {
    // Two covered gray pixels, one half-covered red, one empty.
    const rgba = Uint8Array.from([
      ...[100, 100, 100, 255],
      ...[255, 0, 0, 128],
      ...[100, 100, 100, 255],
      ...[0, 0, 0, 0],
    ]);
    expect([...coveredPixels(rgba)]).toEqual([
      100, 100, 100, 255, 100, 100, 100, 255,
    ]);
    const opaque = rgba.slice(0, 4);
    expect(coveredPixels(opaque)).toBe(opaque);
    const sums = shotSideAccumulator();
    sums.add(rgba, Uint8Array.from([1, 1, 0, 1]), 0);
    sums.add(new Uint8Array(16), Uint8Array.from([1, 1, 1, 1]), 1);
    const { side, ...counts } = sums.finish();
    expect(counts).toEqual({ skinPixels: 1, covered: 2, coveredFrames: 1 });
    expect(side.tone!.luma).toBeCloseTo(100 / 255, 3);
    expect(side.tone!.saturation).toBe(0);
    expect(Math.hypot(side.skin![1], side.skin![2])).toBeLessThan(0.01);
  });
  it("reads a matte's luma, and allows what lossy video does to gray", () => {
    const gray = (...rgb: number[]) =>
      matteGray(Uint8Array.from([...rgb, 255]), "matte", 7)[0];
    for (const value of [0, 127, 128, 255])
      expect(gray(value, value, value)).toBe(value);
    expect(gray(129, 127, 131)).toBe(128);
    expect(gray(128, 120, 124)).toBe(122);
    expect(() => gray(129, 120, 124)).toThrow(
      'Skin matte "matte" is not gray on frame 7',
    );
  });
  it("reports nothing for a side that draws nothing", () => {
    const sums = shotSideAccumulator();
    sums.add(new Uint8Array(16), undefined, 0);
    expect(sums.finish().side).toEqual({ skin: null, tone: null });
  });
  it("draws a hidden matte over black, with its parents and effects", () => {
    const comp = composition([
      { id: "group", type: "group", size: [320, 320], enabled: false } as Layer,
      plate("nested", {
        parent: "group",
        enabled: false,
        transform: { opacity: 0 },
        effects: [{ id: "invert", effect: "color.invert" }],
      }),
    ]);
    comp.layers[0]!.solo = true;
    const drawn = skinMatteComposition(comp, "nested");
    expect(drawn.background).toBe("#000000");
    expect(drawn.layers.some((layer) => layer.solo)).toBe(false);
    const on = drawn.layers.filter((layer) => layer.enabled !== false);
    expect(on.map((layer) => layer.id)).toEqual(["group", "nested"]);
    expect(on[1]).toMatchObject({
      transform: { opacity: 1 },
      effects: [{ id: "invert" }],
    });
  });
});
