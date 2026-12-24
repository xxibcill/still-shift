/**
 * CG8: the direct high-bit output path — eligibility from the render graph
 * and the source stage's 16-bit output. Design:
 * docs/color-grading-cg8-decisions.md § 4.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CompositionSchema,
  compositionEffectDefinition,
  type Composition,
  type CompositionAsset,
} from "@still-shift/scene-contract";
import { directOutputEligibility } from "../../packages/renderer-core/src/composition/render/direct-output.ts";
import {
  compositionOutputProfile,
  createCompositionOutputConversion,
} from "../../packages/execution-runtime/src/composition-output.ts";
import { outputPrecision } from "../../packages/animation-engine/src/composition-render.ts";
import { compositionPixelFormatHasAlpha } from "../../packages/animation-engine/src/composition-media-probe.ts";
import {
  floatGradeBytes,
  floatGradeOp,
  sourceStagePixels,
} from "../../packages/renderer-core/src/composition/render/float-grade.ts";
import type { RenderEffect } from "../../packages/renderer-core/src/composition/render/graph.ts";

type Video = Extract<CompositionAsset, { type: "video" }>;
// Fixture JSON edited freely before CompositionSchema validates it.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Doc = Record<string, any>;
/** One 160×80 clip at identity in a 160×80 composition, no frame blending. */
const clip = (edit: (doc: Doc) => void = () => {}) => {
  const doc = JSON.parse(
    readFileSync(
      new URL(
        "../../benchmarks/fixtures/composition/ce13/contract.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  doc.layers = doc.layers.filter(
    (l: { type: string }) => l.type === "video" || l.type === "audio",
  );
  const video = doc.layers.find((l: { type: string }) => l.type === "video");
  delete video.size;
  video.transform = { position: [80, 40] };
  video.frameBlending = "hold";
  edit(doc);
  return CompositionSchema.parse(doc) as Composition;
};
const primary = {
  id: "g",
  effect: "grade.primary",
  params: { gainMaster: 1.2 },
};

describe("direct output eligibility", () => {
  it("accepts one full-frame clip with a pointwise grade (legacy)", () => {
    const doc = clip((d) => {
      d.layers.find((l: { type: string }) => l.type === "video").effects = [
        primary,
      ];
    });
    const result = directOutputEligibility(doc);
    expect(result.eligible).toBe(true);
    if (!result.eligible) return;
    expect(result.frames).toHaveLength(doc.frameCount);
    expect(result.frames[0]!.stage.working).toBe("legacy-srgb");
    expect(result.frames[0]!.stage.effects.map((e) => e.effect)).toEqual([
      "grade.primary",
    ]);
  });

  it("carries a color-managed clip's source stage and output transform", () => {
    const doc = clip((d) => {
      d.colorManagement = { outputTransform: "aces-2.0-sdr-100nit-rec709" };
      (d.assets[0] as Video).color = {
        primaries: "unspecified",
        transfer: "unspecified",
        matrix: "bt709",
        range: "tv",
        encoding: "sony-slog3-sgamut3",
      };
      d.layers.find((l: { type: string }) => l.type === "video").effects = [
        primary,
      ];
    });
    const result = directOutputEligibility(doc);
    expect(result.eligible).toBe(true);
    if (!result.eligible) return;
    const { stage } = result.frames[0]!;
    expect(stage.working).toBe("acescct");
    expect(stage.output).toBe("aces-2.0-sdr-100nit-rec709");
    expect(stage.effects).toHaveLength(1);
  });

  const refused: [string, (doc: Doc) => void, RegExp][] = [
    [
      "a second visual layer",
      (d) =>
        d.layers.push({
          id: "title",
          type: "solid",
          color: "#ffffff",
          size: [10, 10],
        }),
      /2 visual layers/,
    ],
    [
      "a scaled clip",
      (d) => {
        d.layers[0].transform = { position: [80, 40], scale: [101, 100] };
      },
      /moved, scaled or rotated/,
    ],
    [
      "a moved clip",
      (d) => {
        d.layers[0].transform = { position: [81, 40] };
      },
      /moved, scaled or rotated/,
    ],
    [
      "partial opacity",
      (d) => {
        d.layers[0].transform = { position: [80, 40], opacity: 0.5 };
      },
      /not fully opaque/,
    ],
    [
      "a neighbourhood effect",
      (d) => {
        d.layers[0].effects = [
          primary,
          { id: "b", effect: "blur.gaussian", params: { radius: 4 } },
        ];
      },
      /blur\.gaussian.*not a pointwise grade/,
    ],
    [
      "a grade operator that reads neighbours (CG13), even at amount 0",
      (d) => {
        d.layers[0].effects = [
          primary,
          { id: "d", effect: "grade.midtone-detail", params: { amount: 0 } },
        ];
      },
      /grade\.midtone-detail.*not a pointwise grade/,
    ],
    [
      "frame blending between source frames",
      (d) => {
        d.layers[0].frameBlending = "linear";
        delete d.layers[0].timeRemap;
        d.layers[0].stretch = 1.5;
      },
      /blends two source frames/,
    ],
    [
      "a blend mode",
      (d) => {
        d.layers[0].blendMode = "multiply";
      },
      /blends multiply/,
    ],
    [
      "a mask",
      (d) => {
        d.layers[0].masks = [
          {
            id: "m",
            mode: "add",
            path: {
              vertices: [
                [0, 0],
                [160, 0],
                [160, 40],
              ],
              closed: true,
            },
          },
        ];
      },
      /has masks/,
    ],
    [
      "a track matte (its matte is a second layer)",
      (d) => {
        d.layers.push({
          id: "matte",
          type: "solid",
          color: "#ffffff",
          size: [160, 80],
        });
        d.layers[0].trackMatte = { layer: "matte", mode: "alpha" };
      },
      /2 visual layers/,
    ],
    [
      "a source that is not the composition size",
      (d) => {
        const video = d.assets.find(
          (a: { type: string }) => a.type === "video",
        );
        video.width = 320;
        video.height = 160;
        d.layers[0].size = [160, 80];
        d.layers[0].fit = "stretch";
      },
      /source "video" is 320×160, not the composition size/,
    ],
    [
      "a neighbourhood effect after a color-managed source stage",
      (d) => {
        d.colorManagement = {};
        d.layers[0].effects = [
          primary,
          { id: "b", effect: "blur.gaussian", params: { radius: 4 } },
          { ...primary, id: "g2" },
        ];
      },
      /blur\.gaussian.*not a pointwise grade/,
    ],
  ];
  for (const [name, edit, reason] of refused)
    it(`refuses ${name}`, () => {
      const result = directOutputEligibility(
        clip((d) => {
          d.layers = d.layers.filter(
            (l: { type: string }) => l.type === "video",
          );
          edit(d);
        }),
      );
      expect(result.eligible).toBe(false);
      if (result.eligible) return;
      expect(result.reason).toMatch(reason);
    });

  // The per-frame graph walk, not a static check, must find these: every
  // frame before the change is eligible on its own.
  const late: [string, Doc, RegExp, number][] = [
    [
      "a fade that starts on a later frame",
      {
        position: [80, 40],
        opacity: {
          keys: [
            { frame: 0, value: 1 },
            { frame: 39, value: 1 },
            { frame: 40, value: 0.5 },
          ],
        },
      },
      /not fully opaque/,
      40,
    ],
    [
      "a move that starts on a later frame",
      {
        position: {
          keys: [
            { frame: 0, value: [80, 40] },
            { frame: 24, value: [80, 40] },
            { frame: 25, value: [81, 40] },
          ],
        },
      },
      /moved, scaled or rotated/,
      25,
    ],
  ];
  for (const [name, transform, reason, frame] of late)
    it(`refuses ${name} and names that frame`, () => {
      const result = directOutputEligibility(
        clip((d) => {
          d.layers = d.layers.filter(
            (l: { type: string }) => l.type === "video",
          );
          d.layers[0].transform = transform;
        }),
      );
      expect(result.eligible).toBe(false);
      if (result.eligible) return;
      expect(result.reason).toMatch(reason);
      expect(result.frame).toBe(frame);
    });

  it("lets a frame the renderer cannot draw throw, not warn", () => {
    const doc = clip((d) => {
      d.layers = d.layers.filter((l: { type: string }) => l.type === "video");
    });
    // Corrupted after validation: the graph cannot be built for any frame.
    (doc.layers[0] as { asset: string }).asset = "missing";
    expect(() => directOutputEligibility(doc)).toThrow(/no asset "missing"/);
  });

  it("refuses a legacy source that carries alpha, but not a scene source", () => {
    const legacy = clip();
    const id = legacy.assets.find((a) => a.type === "video")!.id;
    const refused = directOutputEligibility(legacy, {}, new Set([id]));
    expect(refused.eligible).toBe(false);
    if (refused.eligible) return;
    expect(refused.reason).toBe(`source "${id}" carries alpha`);
    expect(refused.frame).toBe(0);
    // A color-managed clip decodes opaque planes on both paths.
    const managed = clip((d) => {
      d.colorManagement = {};
    });
    expect(directOutputEligibility(managed, {}, new Set([id])).eligible).toBe(
      true,
    );
  });

  it("knows which FFmpeg pixel formats carry alpha", () => {
    for (const format of [
      "yuva444p10le",
      "yuva420p",
      "gbrap12le",
      "rgba",
      "rgba64le",
      "bgra",
      "argb",
      "ya8",
      "ayuv64le",
      "pal8",
    ])
      expect(compositionPixelFormatHasAlpha(format), format).toBe(true);
    for (const format of [
      "yuv420p",
      "yuv422p10le",
      "yuv444p12le",
      "gbrp10le",
      "rgb24",
      "rgb48le",
      "gray",
    ])
      expect(compositionPixelFormatHasAlpha(format), format).toBe(false);
  });
});

describe("16-bit source stage output", () => {
  const effect = (params: Record<string, number>): RenderEffect =>
    ({
      id: "g",
      effect: "grade.primary",
      enabled: true,
      params: {
        ...Object.fromEntries(
          Object.entries(
            compositionEffectDefinition("grade.primary")!.properties,
          ).map(([k, p]) => [k, p.default]),
        ),
        ...params,
      },
    }) as RenderEffect;
  const grade = { gainMaster: 1.17, liftMaster: -0.03, saturation: 1.3 };

  it("legacy: 8-bit output equals the float run's CPU reference", () => {
    const bytes: number[] = [];
    for (let i = 0; i < 256; i++) bytes.push(i, (i * 7) % 256, 255 - i, 255);
    const samples = new Uint16Array(bytes.map((b) => b * 257));
    const out = new Uint8ClampedArray(bytes.length);
    const stage = {
      working: "legacy-srgb" as const,
      encoding: {
        kind: "display" as const,
        primaries: "bt709" as const,
        transfer: "srgb" as const,
      },
      effects: [effect(grade)],
    };
    sourceStagePixels(samples, 256, 1, stage, out);
    const op = floatGradeOp("grade.primary", effect(grade).params, {})!;
    for (let i = 0; i < 256; i++) {
      const v = [bytes[i * 4]!, bytes[i * 4 + 1]!, bytes[i * 4 + 2]!].map(
        (b) => b / 255,
      ) as [number, number, number];
      expect([...out.subarray(i * 4, i * 4 + 4)]).toEqual([
        ...floatGradeBytes([op], v),
        255,
      ]);
    }
    // No effects: the bytes come back unchanged.
    sourceStagePixels(samples, 256, 1, { ...stage, effects: [] }, out);
    expect([...out]).toEqual(bytes);
  });

  it("16-bit output rounds once and stays within the 8-bit result's bound", () => {
    const width = 64;
    const samples = new Uint16Array(width * 4);
    for (let i = 0; i < width; i++) {
      // A 10-bit ramp (widened as FFmpeg does) through S-Log3.
      const code = 300 + i * 9;
      samples.set([code << 6, (code << 6) | 7, code << 6, 65535], i * 4);
    }
    const stage = {
      working: "acescct" as const,
      encoding: { kind: "camera" as const, id: "sony-slog3-sgamut3" },
      effects: [effect(grade)],
      output: "aces-2.0-sdr-100nit-rec709" as const,
    };
    const narrow = new Uint8ClampedArray(width * 4);
    const wide = new Uint16Array(width * 4);
    sourceStagePixels(samples, width, 1, stage, narrow);
    sourceStagePixels(samples, width, 1, stage, wide);
    const bound = 0.5 / 255 + 0.5 / 65535;
    for (let i = 0; i < width * 4; i++) {
      if (i % 4 === 3) {
        expect(wide[i]).toBe(65535);
        continue;
      }
      expect(Math.abs(wide[i]! / 65535 - narrow[i]! / 255)).toBeLessThanOrEqual(
        bound,
      );
    }
    // The ramp keeps more distinct levels at 16 bits than at 8.
    const levels = (a: ArrayLike<number>) =>
      new Set(Array.from(a).filter((_, i) => i % 4 === 1)).size;
    expect(levels(wide)).toBeGreaterThan(levels(narrow));
  });
});

describe("comp-output-precision", () => {
  const eligible = clip((d) => {
    d.layers.find((l: { type: string }) => l.type === "video").effects = [
      primary,
    ];
  });
  it("is silent for 8-bit profiles and legacy MP4", () => {
    for (const format of [undefined, "h264", "png8"] as const)
      expect(outputPrecision(eligible, format, undefined)).toEqual({
        directOutput: false,
      });
  });
  it("takes the direct path for an eligible clip on every high-bit profile", () => {
    for (const format of [
      "hevc10",
      "prores422hq",
      "prores4444",
      "png16",
    ] as const) {
      expect(outputPrecision(eligible, format, undefined)).toEqual({
        directOutput: true,
      });
      expect(outputPrecision(eligible, format, "raw_rgba")).toEqual({
        directOutput: true,
      });
    }
  });
  it("warns with the reason otherwise", () => {
    const png = outputPrecision(eligible, "hevc10", "png_pipe");
    expect(png.directOutput).toBe(false);
    expect(png.warning!.code).toBe("comp-output-precision");
    expect(png.warning!.message).toMatch(
      /carries 8-bit precision.*--transport png_pipe/,
    );
    const scaled = clip((d) => {
      d.layers = d.layers.filter((l: { type: string }) => l.type === "video");
      d.layers[0].transform = { position: [80, 40], scale: [50, 50] };
    });
    expect(
      outputPrecision(scaled, "png16", undefined).warning!.message,
    ).toMatch(
      /does not apply: layer "clip" is moved, scaled or rotated \(frame 0\)/,
    );
    const id = eligible.assets.find((a) => a.type === "video")!.id;
    const alpha = outputPrecision(eligible, "prores4444", undefined, [id]);
    expect(alpha.directOutput).toBe(false);
    expect(alpha.warning!.message).toMatch(
      new RegExp(`does not apply: source "${id}" carries alpha \\(frame 0\\)`),
    );
  });
});

describe("direct frames into the encoder", () => {
  it("pass rgba64le through unchanged on high-bit profiles only", () => {
    const frame = new Uint8Array([1, 2, 3, 4, 250, 251, 252, 253]);
    const direct = createCompositionOutputConversion(
      compositionOutputProfile("hevc10"),
      true,
    );
    expect(direct.pixelFormat).toBe("rgba64le");
    expect([...direct.convert(frame)]).toEqual([...frame]);
    // The 8-bit capture path still widens each byte × 257.
    const widened = createCompositionOutputConversion(
      compositionOutputProfile("hevc10"),
    ).convert(new Uint8Array([1, 2, 3, 4]));
    expect([...widened]).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
    expect(() =>
      createCompositionOutputConversion(compositionOutputProfile("h264"), true),
    ).toThrow(/high-bit composition profile/);
  });
});
