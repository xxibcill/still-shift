import { describe, expect, it } from "vitest";
import {
  COMPOSITION_EFFECTS,
  defineCompositionEffect,
  registerCompositionEffectDefinition,
  validateComposition,
  type Composition,
  type CompositionLayer,
} from "@still-shift/scene-contract";
import {
  compositionExposureFrames,
  evaluateCompositionExposure,
} from "../../packages/renderer-core/src/composition/evaluate/exposure.ts";
import { evaluateComp } from "../../packages/renderer-core/src/composition/evaluate/index.ts";
import { buildRenderGraph } from "../../packages/renderer-core/src/composition/render/graph.ts";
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

/** Every grain `evolution` the renderer would draw for this frame, by sample. */
const drawnEvolutions = (comp: Composition, frame: number) => {
  const found = (value: unknown, out: number[], seen: Set<unknown>) => {
    if (!value || typeof value !== "object" || seen.has(value)) return out;
    seen.add(value);
    const effect = value as { effect?: string; params?: { evolution: number } };
    if (effect.effect === "stylize.grain" && effect.params)
      out.push(effect.params.evolution);
    for (const child of Object.values(value)) found(child, out, seen);
    return out;
  };
  const drawn = (tree: ReturnType<typeof evaluateComp>) =>
    found(buildRenderGraph(comp, tree).root, [], new Set());
  return {
    still: drawn(evaluateComp(comp, frame)),
    samples: [...evaluateCompositionExposure(comp, frame)].map(drawn),
  };
};
const echo = (spacing: number) => ({
  id: "echo",
  effect: "time.echo",
  params: { spacing, count: 2, decay: 0.5 },
});
const nested = (id: string, layers: CompositionLayer[]) => ({
  id,
  width: 160,
  height: 100,
  frameCount: 30,
  layers,
});
const host = (
  id: string,
  comp: string,
  extra: Partial<CompositionLayer> = {},
) =>
  ({
    id,
    type: "precomp",
    comp,
    transform: { anchor: [0, 0] },
    ...extra,
  }) as CompositionLayer;
const still = (id: string) => {
  const value = { ...layer(), id };
  delete value.motionBlur;
  return value;
};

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

  it.each<[string, () => Partial<Composition>, number[]]>([
    [
      "an effect's input layer",
      () => ({
        layers: [
          {
            ...layer(),
            id: "warped",
            effects: [
              {
                id: "map",
                effect: "distort.displacement-map",
                inputs: { map: "source" },
                params: { amount: [10, 10] },
              },
            ],
          },
          { ...layer(), id: "source" },
        ],
      }),
      [10],
    ],
    [
      "a layer's echoes",
      () => ({
        layers: [
          host("host", "inner", { motionBlur: true, effects: [echo(2)] }),
        ],
        precomps: [nested("inner", [still("child")])],
      }),
      [6, 8, 10],
    ],
    [
      "echoes inside a precomp",
      () => ({
        layers: [host("outer", "middle", { motionBlur: true })],
        precomps: [
          nested("middle", [host("host", "inner", { effects: [echo(3)] })]),
          nested("inner", [still("child")]),
        ],
      }),
      [4, 7, 10],
    ],
    [
      "an adjustment's echoes",
      () => ({
        layers: [
          {
            id: "finish",
            type: "adjustment",
            size: [160, 100],
            motionBlur: true,
            transform: { anchor: [0, 0] },
            effects: [echo(2)],
          },
          layer(),
        ],
      }),
      [6, 8, 10],
    ],
  ])("holds grain in %s", (_, scene, expected) => {
    const comp = { ...fixture(), ...scene() };
    const valid = validateComposition(comp);
    expect(valid.ok, JSON.stringify(valid)).toBe(true);
    const { still, samples } = drawnEvolutions(comp, 10);
    const patterns = (values: number[]) =>
      [...new Set(values)].sort((a, b) => a - b);
    expect(patterns(still)).toEqual(expected);
    expect(samples).toHaveLength(4);
    for (const sample of samples) expect(patterns(sample)).toEqual(expected);
  });

  it("holds grain in an echo of a precomp that ends inside the exposure", () => {
    const echoed = (ended: CompositionLayer): Composition => ({
      ...fixture(),
      precomps: [
        nested("inner", [still("child")]),
        nested("outer", [host("middle", "inner")]),
      ],
      layers: [
        {
          id: "finish",
          type: "adjustment",
          size: [160, 100],
          motionBlur: true,
          transform: { anchor: [0, 0] },
          effects: [
            {
              id: "echo",
              effect: "time.echo",
              params: { spacing: 2, count: 1, decay: 0.5 },
            },
          ],
        },
        ended,
      ],
    });
    // The frame's echo is frame 8, where the layer has just ended. Two of the four
    // samples echo a time before that and still see it.
    const end = { motionBlur: true, outPoint: 8 };
    for (const ended of [
      { ...layer(), ...end },
      host("ended", "inner", end),
      host("ended", "outer", end),
    ]) {
      const comp = echoed(ended);
      expect(validateComposition(comp).ok).toBe(true);
      const { still, samples } = drawnEvolutions(comp, 10);
      expect(still).toEqual([]);
      expect(samples).toEqual([[8], [8], [], []]);
    }
  });

  it("follows a re-registered effect definition", () => {
    const comp = fixture();
    comp.layers[0]!.effects = [
      { id: "probe", effect: "test.held", params: { phase: linear(0, 29) } },
    ];
    const phases = (exposureHold: boolean) => {
      const unregister = registerCompositionEffectDefinition(
        "test.held",
        defineCompositionEffect({
          version: "1.0.0",
          properties: {
            phase: {
              type: "scalar",
              default: 0,
              min: 0,
              max: 100,
              exposureHold,
            },
          },
        }),
      );
      try {
        return [...evaluateCompositionExposure(comp, 10)].map(
          (tree) => params(tree.layers[0]!, "probe").phase,
        );
      } finally {
        unregister();
      }
    };
    const moving = [9.625, 9.875, 10.125, 10.375];
    expect(phases(false)).toEqual(moving);
    expect(phases(true)).toEqual([10, 10, 10, 10]);
    expect(phases(false)).toEqual(moving);
  });
});
