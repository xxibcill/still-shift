/**
 * CG13a: `grade.midtone-detail` as a composition effect: its contract, its
 * place in a grade run, and every pointwise-only consumer refusing it (or
 * leaving it to the ordinary run) instead of dropping it.
 */
import { describe, expect, it } from "vitest";
import {
  compositionEffectDefinition,
  isFloatGradeEffect,
  isPointwiseGradeEffect,
  isSpatialGradeEffect,
} from "@still-shift/scene-contract";
import { applyColorEffects } from "../../packages/animation-engine/src/composition-color-solve.ts";
import { applyGradeRun } from "../../packages/animation-engine/src/composition-color-engine.ts";
import {
  effectStages,
  floatGradeKernel,
  floatGradeOp,
  floatGradeSegments,
  GAMUT_VIEW,
  pointwiseOps,
  sourceStagePixels,
  takeSourceStage,
} from "../../packages/renderer-core/src/composition/render/float-grade.ts";
import type { EffectRunPlugin } from "../../packages/renderer-core/src/composition/render/effect-plugins.ts";
import { EFFECT_SCRATCH_FRAMES } from "../../packages/renderer-core/src/composition/render/effect-shared.ts";
import type { RenderEffect } from "../../packages/renderer-core/src/composition/render/graph.ts";

const ID = "grade.midtone-detail";
const effect = (
  id: string,
  kind: string,
  params: Record<string, number> = {},
): RenderEffect =>
  ({
    id,
    effect: kind,
    enabled: true,
    params: {
      ...Object.fromEntries(
        Object.entries(compositionEffectDefinition(kind)!.properties).map(
          ([key, property]) => [key, property.default as number],
        ),
      ),
      ...params,
    },
  }) as RenderEffect;
const detail = (id = "detail", amount = 1) => effect(id, ID, { amount });
const gain = (id: string) => effect(id, "grade.primary", { gainMaster: 1.2 });

/**
 * Every GPU pass of a run on a `size`-pixel frame, and its peak full-size
 * surfaces as the scratch budget counts them: with the stage's own copies of
 * the input and of each layer input.
 */
function gpuPasses(
  plugin: Readonly<EffectRunPlugin>,
  size = 8,
  params: Record<string, number> = {},
) {
  const passes: { fragment: string; inputs: number }[] = [];
  const live = new Set<object>();
  // Bound inputs only: a run names them "<effect id>/<slot>".
  const bound = (plugin.definition.optionalLayers ?? []).filter((slot) =>
    slot.includes("/"),
  );
  const layers = new Map(
    bound.map((slot) => [slot, { width: size, height: size }]),
  );
  const copies = 1 + layers.size;
  let peak = copies;
  const context = {
    layers,
    createSurface(width: number, height: number) {
      const surface = { width, height };
      live.add(surface);
      const full = [...live].filter(
        (s) => (s as { height: number }).height === size,
      );
      peak = Math.max(peak, copies + full.length);
      return surface;
    },
    releaseSurface(surface: object) {
      if (!live.delete(surface)) throw Error("released twice");
    },
    uploadBytes: () => undefined,
    pass(fragment: string, output: object, inputs: object[]) {
      if (inputs.includes(output)) throw Error("feedback");
      passes.push({ fragment, inputs: inputs.length });
    },
  };
  const output = plugin.renderGpu!(
    context as never,
    { width: size, height: size } as never,
    { ...detail().params, ...params } as never,
  );
  return { passes, peak, left: [...live], output };
}
const runOf = (...stack: RenderEffect[]) => {
  const stages = [...effectStages(stack)];
  expect(stages).toHaveLength(1);
  return stages[0]!.run!;
};

describe("grade.midtone-detail contract", () => {
  const definition = compositionEffectDefinition(ID)!;
  it("accepts its bounds and refuses values past them", () => {
    for (const ok of [{}, { amount: -1, size: 1 }, { amount: 2, size: 32 }])
      expect(definition.params.safeParse(ok).success).toBe(true);
    for (const bad of [
      { amount: 2.1 },
      { size: 0 },
      { size: 33 },
      { edge: 0 },
      { shadowEnd: 0 },
      { highlightStart: 1 },
      { radius: 3 },
    ])
      expect(definition.params.safeParse(bad).success).toBe(false);
  });
  it("is a grade operator that is spatial, not pointwise", () => {
    expect(isFloatGradeEffect(ID)).toBe(true);
    expect(isSpatialGradeEffect(ID)).toBe(true);
    expect(isPointwiseGradeEffect(ID)).toBe(false);
    expect(isPointwiseGradeEffect("grade.key")).toBe(false);
    expect(isPointwiseGradeEffect("grade.primary")).toBe(true);
    expect(isPointwiseGradeEffect("color.levels")).toBe(false);
  });
  it("keeps coverage and bounds", () => {
    expect(definition.preservesOpaque).toBe(true);
    expect(definition.expandBounds).toBeUndefined();
  });
});

describe("grade.midtone-detail in a grade run", () => {
  it("joins the run and is dropped when neutral", () => {
    expect(floatGradeSegments([gain("a"), detail()] as never)).toMatchObject([
      { key: null, ops: [{ id: "grade.primary" }, { id: ID }] },
    ]);
    expect(floatGradeSegments([detail("d", 0)] as never)).toEqual([]);
  });

  it("adds eleven passes and needs three frames beside its input", () => {
    const { passes, peak, left, output } = gpuPasses(
      runOf(gain("a"), detail(), gain("b")),
    );
    // Luma, eight blur axes, the slope, then the fused run.
    expect(passes).toHaveLength(11);
    expect(peak).toBe(4);
    expect(left).toEqual([output]);
    const fused = passes.at(-1)!.fragment;
    expect(fused.match(/v=g(Primary|Detail)\(/g)).toEqual([
      "v=gPrimary(",
      "v=gDetail(",
      "v=gPrimary(",
    ]);
    // The luma pass runs only what comes before the operator.
    expect(passes[0]!.fragment.match(/v=g(Primary|Detail)\(/g)).toEqual([
      "v=gPrimary(",
    ]);
  });

  it("fits its scratch budget at any size, with the copies counted", () => {
    const key = (params: Record<string, number>, matte = false) =>
      ({
        ...effect("k", "grade.key", params),
        ...(matte ? { inputs: { matte: "m" } } : {}),
      }) as RenderEffect;
    const refined = { qualifier: 3, denoise: 1, blur: 2 };
    const fits = (peak: number, ...stack: RenderEffect[]) => {
      const run = runOf(...stack);
      expect(run.scratchFrames).toBe(8);
      expect(gpuPasses(run).peak).toBe(peak);
      // One frame stays free for curve tables and LUTs.
      expect(peak).toBeLessThan(run.scratchFrames!);
    };
    fits(4, gain("a"), detail());
    fits(5, key(refined), detail());
    fits(5, key({}, true), detail());
    fits(7, key({ ...refined, window: 1 }, true), detail());
    fits(6, detail("d1"), detail("d2"));
    fits(7, key(refined), detail("d1"), detail("d2"));
    fits(7, detail(), key(refined), gain("a"));
  });

  it("raises the budget of its own runs only", () => {
    // Alone it runs as the lone kernel, which fits any effect's budget.
    expect([...effectStages([detail()])][0]!.run).toBeUndefined();
    expect(gpuPasses(floatGradeKernel(ID)!, 8, { amount: 1 }).peak).toBe(
      EFFECT_SCRATCH_FRAMES,
    );
    expect(runOf(gain("a"), gain("b")).scratchFrames).toBeUndefined();
    // The budget does not move while an animated amount passes 0.
    expect(runOf(gain("a"), detail("d", 0)).scratchFrames).toBe(8);
  });

  it("leaves the shaders of runs without it unchanged", () => {
    const plain = gpuPasses(runOf(gain("a"), gain("b"))).passes;
    expect(plain).toHaveLength(1);
    expect(plain[0]!.fragment).not.toContain("gDetail");
    const keyed = gpuPasses(
      runOf(effect("k", "grade.key", { qualifier: 3 }), gain("b")),
    ).passes;
    expect(keyed).toHaveLength(1);
    expect(keyed[0]!.fragment).not.toContain("gDetail");
  });

  it("shares the run's texture budget with keys", () => {
    const six = Array.from({ length: 6 }, (_, i) => detail(`d${i}`));
    expect(gpuPasses(runOf(...six)).passes.at(-1)!.inputs).toBe(15);
    expect(() => gpuPasses(runOf(...six, detail("d6")))).toThrow(
      /comp-grade-key-budget/,
    );
  });
});

describe("grade.midtone-detail beside grade.chroma (CGT T3)", () => {
  const chroma = (view = 0) =>
    effect("c", "grade.chroma", { gain: 1.4, [GAMUT_VIEW]: view });

  it("shares one fused run", () => {
    const { passes } = gpuPasses(runOf(detail(), chroma()));
    expect(passes).toHaveLength(11);
    expect(passes.at(-1)!.fragment).toMatch(
      /v=gDetail\([\s\S]*changed=gChroma\(/,
    );
  });

  it("still runs before the gamut view that ends the run", () => {
    expect(
      floatGradeSegments([detail(), chroma(1), gain("b")] as never),
    ).toMatchObject([
      {
        key: null,
        gamutView: true,
        ops: [{ id: ID }, { id: "grade.chroma" }],
      },
    ]);
  });
});

describe("pointwise-only consumers", () => {
  it("have no per-color operator to call", () => {
    expect(() => floatGradeOp(ID, detail().params as never)).toThrow(
      /comp-grade-not-pointwise/,
    );
    const [segment] = floatGradeSegments([detail()] as never);
    expect(() => pointwiseOps(segment!.ops)).toThrow(
      /comp-grade-not-pointwise/,
    );
  });
  it("the auto-color prediction refuses it", () => {
    const pixels = new Uint8Array([120, 120, 120, 255]);
    expect(() => applyGradeRun([detail()] as never, pixels)).toThrow(
      /comp-grade-not-pointwise/,
    );
    expect(() => applyColorEffects([detail()] as never, pixels)).toThrow(
      /no measurement reference/,
    );
  });
  it("the source stage stops before it, whatever its amount", () => {
    for (const amount of [0, 1]) {
      const before = gain("a"),
        after = gain("b"),
        middle = detail("d", amount);
      const stack = [before, middle, after];
      expect(takeSourceStage(stack)).toEqual([before]);
      expect(stack).toEqual([middle, after]);
    }
    expect(() =>
      sourceStagePixels(
        new Uint16Array(4),
        1,
        1,
        {
          working: "legacy-srgb",
          encoding: { kind: "display", primaries: "bt709", transfer: "srgb" },
          effects: [detail()],
        },
        new Uint16Array(4),
      ),
    ).toThrow(/comp-grade-not-pointwise/);
  });
});
