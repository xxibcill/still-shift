import { describe, expect, it } from "vitest";
import {
  COMPOSITION_EFFECTS,
  validateComposition,
  type Composition,
  type CompositionLayer,
} from "@still-shift/scene-contract";
import {
  compositionExposureFrames,
  evaluateCompositionExposure,
} from "../../packages/renderer-core/src/composition/evaluate/exposure.ts";
import { evaluateComp } from "../../packages/renderer-core/src/composition/evaluate/index.ts";
import type { EvaluatedLayer } from "../../packages/renderer-core/src/composition/evaluate/types.ts";

const linear = (from: number, to: number) => ({
  keys: [
    { frame: 0, value: from },
    { frame: 29, value: to, interpolation: "linear" as const },
  ],
});

/** A moving solid whose grain and blur are both animated across the clip. */
const layer = (): CompositionLayer => ({
  id: "moving",
  type: "solid",
  size: [10, 10],
  color: "#808080",
  motionBlur: true,
  transform: {
    anchor: [0, 0],
    position: { x: linear(0, 116), y: 10 },
  },
  effects: [
    {
      id: "grain",
      effect: "stylize.grain",
      params: {
        amount: linear(0.1, 0.4),
        seed: linear(10, 300),
        evolution: linear(0, 29),
      },
    },
    { id: "soft", effect: "blur.gaussian", params: { radius: linear(0, 29) } },
  ],
});
const fixture = (): Composition => ({
  schemaVersion: "composition-1",
  id: "exposure-hold",
  width: 160,
  height: 100,
  fps: 30,
  frameCount: 30,
  assets: [],
  motionBlur: { enabled: true, shutterAngle: 360, shutterPhase: 0, samples: 4 },
  layers: [layer()],
});
const params = (state: EvaluatedLayer, id: string) =>
  state.effects.find((effect) => effect.id === id)!.params;

describe("exposure hold", () => {
  it("marks only the grain pattern parameters as held", () => {
    const held = Object.entries(COMPOSITION_EFFECTS).flatMap(
      ([id, definition]) =>
        Object.entries(definition.properties)
          .filter(([, p]) => p.type === "scalar" && p.exposureHold)
          .map(([name]) => `${id}.${name}`),
    );
    expect(held).toEqual(["stylize.grain.seed", "stylize.grain.evolution"]);
  });

  it("keeps one grain pattern for every shutter sub-sample of a frame", () => {
    const comp = fixture();
    expect(validateComposition(comp).ok).toBe(true);
    const frame = 10;
    const atFrame = evaluateComp(comp, frame).layers[0]!;
    expect(compositionExposureFrames(comp, frame)).toEqual([
      9.625, 9.875, 10.125, 10.375,
    ]);
    const trees = [...evaluateCompositionExposure(comp, frame)];
    for (const tree of trees) {
      const grain = params(tree.layers[0]!, "grain");
      expect(grain.evolution).toBe(params(atFrame, "grain").evolution);
      expect(grain.seed).toBe(params(atFrame, "grain").seed);
    }
    // Everything else still follows the sub-sample clock.
    const amounts = trees.map((t) => params(t.layers[0]!, "grain").amount);
    const radii = trees.map((t) => params(t.layers[0]!, "soft").radius);
    expect(new Set(amounts).size).toBe(4);
    expect(radii).toEqual([9.625, 9.875, 10.125, 10.375]);
    const x = trees.map((t) => t.layers[0]!.screenMatrix[4]);
    expect(new Set(x).size).toBe(4);
  });

  it("holds grain inside precomps and leaves still layers untouched", () => {
    const comp = fixture(),
      child = comp.layers[0]!;
    delete child.motionBlur;
    comp.precomps = [
      {
        id: "nested",
        width: 160,
        height: 100,
        frameCount: 30,
        layers: [child],
      },
    ];
    comp.layers = [
      {
        id: "host",
        type: "precomp",
        comp: "nested",
        motionBlur: true,
        transform: { anchor: [0, 0] },
      },
      { ...layer(), id: "still", motionBlur: false },
    ];
    expect(validateComposition(comp).ok).toBe(true);
    const atFrame = evaluateComp(comp, 10);
    const trees = [...evaluateCompositionExposure(comp, 10)];
    const nestedAtFrame = atFrame.layers[0]!.precomp!.layers[0]!;
    for (const tree of trees) {
      const nested = tree.layers[0]!.precomp!.layers[0]!;
      expect(params(nested, "grain").evolution).toBe(
        params(nestedAtFrame, "grain").evolution,
      );
      // A layer without motion blur keeps its frame evaluation as before.
      expect(params(tree.layers[1]!, "soft").radius).toBe(10);
      expect(params(tree.layers[1]!, "grain").evolution).toBe(10);
    }
    expect(
      new Set(
        trees.map(
          (t) => params(t.layers[0]!.precomp!.layers[0]!, "soft").radius,
        ),
      ).size,
    ).toBe(4);
  });

  it("returns the sample's own effects when nothing is held", () => {
    const comp = fixture();
    comp.layers[0]!.effects = [comp.layers[0]!.effects![1]!];
    const trees = [...evaluateCompositionExposure(comp, 10)];
    expect(trees.map((t) => params(t.layers[0]!, "soft").radius)).toEqual([
      9.625, 9.875, 10.125, 10.375,
    ]);
  });
});
