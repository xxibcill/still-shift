import type {
  Composition,
  CompositionLayer,
} from "@still-shift/scene-contract";
import {
  applyFilmGrain,
  filmGrainPlan,
} from "../../packages/renderer-core/src/composition/render/film-grain.ts";
import { createCompositionPreview } from "../../packages/renderer-core/src/composition/render/renderer.ts";

/** Independent opaque sample painting and averaging, including moving occlusion. */
export function checkExposureFrames() {
  const canvas = () => {
    const c = document.createElement("canvas");
    c.width = 128;
    c.height = 96;
    return c;
  };
  const moving = (
    id: string,
    color: string,
    reverse = false,
  ): CompositionLayer => ({
    id,
    type: "solid",
    size: [25, 28],
    color,
    motionBlur: true,
    transform: {
      anchor: [0, 0],
      position: {
        x: {
          keys: [
            { frame: 0, value: reverse ? 91 : 5 },
            { frame: 19, value: reverse ? 15 : 81, interpolation: "linear" },
          ],
        },
        y: 30,
      },
      opacity: 0.6,
    },
  });
  const results = [];
  for (const kind of [
    "occlusion",
    "opt-out",
    "stationary",
    "phase",
    "cuts",
    "clipped-group",
    "precomp",
    "collapsed",
    "frozen-clock",
    "echo",
  ]) {
    const comp: Composition = {
      schemaVersion: "composition-1",
      id: "shutter",
      width: 128,
      height: 96,
      fps: 30,
      frameCount: 20,
      background: "#26313b",
      assets: [],
      motionBlur: {
        enabled: true,
        shutterAngle: 360,
        shutterPhase: kind === "phase" ? 180 : 0,
        samples: 8,
      },
      layers: [moving("front", "#e98d67", true), moving("back", "#479fa4")],
    };
    if (kind === "opt-out") comp.layers[0]!.motionBlur = false;
    if (kind === "stationary")
      for (const layer of comp.layers) layer.transform!.position = [40, 30];
    if (kind === "cuts") {
      comp.motionBlur!.cuts = [10];
      comp.layers[0]!.inPoint = 10;
      comp.layers[1]!.outPoint = 10;
    }
    if (kind === "clipped-group") {
      for (const layer of comp.layers) {
        layer.parent = "group";
        delete layer.motionBlur;
      }
      comp.layers.push({
        id: "group",
        type: "group",
        size: [70, 60],
        clip: true,
        motionBlur: true,
        transform: { anchor: [0, 0], position: [10, 5], opacity: 0.8 },
      });
    }
    if (["precomp", "collapsed", "frozen-clock"].includes(kind)) {
      for (const layer of comp.layers) delete layer.motionBlur;
      comp.precomps = [
        {
          id: "nested",
          width: 128,
          height: 96,
          frameCount: 20,
          layers: comp.layers,
        },
      ];
      comp.layers = [
        {
          id: "host",
          type: "precomp",
          comp: "nested",
          motionBlur: true,
          collapseTransforms: kind === "collapsed",
          ...(kind === "frozen-clock" ? { timeRemap: 6 } : {}),
          transform: { anchor: [0, 0], position: [5, 5], opacity: 0.8 },
        },
      ];
    }
    if (kind === "echo")
      comp.layers[0]!.effects = [
        {
          id: "trail",
          effect: "time.echo",
          params: { spacing: 2, count: 3, decay: 0.5 },
        },
      ];
    const actual = canvas(),
      expected = canvas(),
      sample = canvas();
    const preview = createCompositionPreview(actual, comp, {
      images: new Map(),
      fonts: new Map(),
    });
    const out = expected.getContext("2d", { alpha: false })!;
    const ctx = sample.getContext("2d", { alpha: false })!;
    let maxDelta = 0;
    const frames = [0, 1, 5, 9, 10, 19, 6, 10, 0];
    for (const frame of frames) {
      const report = preview.renderFrame(frame);
      if (kind === "stationary" && report.samples !== 1)
        throw new Error("Identical solid exposures must render once");
      const total = new Float32Array(128 * 96 * 4);
      for (let index = 0; index < 8; index++) {
        let t = Math.max(
          0,
          Math.min(
            19,
            frame + (index + 0.5) / 8 - 0.5 + (kind === "phase" ? 0.5 : 0),
          ),
        );
        if (kind === "cuts")
          t = frame < 10 ? Math.min(t, 10 - 1e-7) : Math.max(t, 10);
        ctx.fillStyle = "#26313b";
        ctx.fillRect(0, 0, 128, 96);
        const nested = ["precomp", "frozen-clock"].includes(kind)
          ? canvas()
          : null;
        const paint = nested ? nested.getContext("2d")! : ctx;
        paint.save();
        if (kind === "clipped-group") {
          paint.translate(10, 5);
          paint.beginPath();
          paint.rect(0, 0, 70, 60);
          paint.clip();
        }
        if (kind === "collapsed") paint.translate(5, 5);
        const opacity =
          kind === "clipped-group" || kind === "collapsed" ? 0.6 * 0.8 : 0.6;
        const draw = (front: boolean, time: number, weight = 1) => {
          paint.save();
          paint.globalAlpha = opacity * weight;
          paint.fillStyle = front ? "#e98d67" : "#479fa4";
          const x =
            kind === "stationary" ? 40 : front ? 91 - 4 * time : 5 + 4 * time;
          paint.translate(x, 30);
          paint.fillRect(0, 0, 25, 28);
          paint.restore();
        };
        const time = kind === "frozen-clock" ? 6 : t;
        if (kind !== "cuts" || frame < 10) draw(false, time);
        if (kind !== "cuts" || frame >= 10) {
          if (kind === "echo") {
            // The history stack is isolated before it meets the opaque backdrop.
            const trail = canvas(),
              tc = trail.getContext("2d")!;
            for (let i = 3; i >= 0; i--) {
              tc.globalAlpha = 0.6 * 0.5 ** i;
              tc.fillStyle = "#e98d67";
              tc.save();
              tc.translate(91 - 4 * Math.max(0, time - 2 * i), 30);
              tc.fillRect(0, 0, 25, 28);
              tc.restore();
            }
            paint.drawImage(trail, 0, 0);
          } else draw(true, kind === "opt-out" ? frame : time);
        }
        paint.restore();
        if (nested) {
          ctx.globalAlpha = 0.8;
          ctx.drawImage(nested, 5, 5);
          ctx.globalAlpha = 1;
        }
        const bytes = ctx.getImageData(0, 0, 128, 96).data;
        for (let i = 0; i < bytes.length; i++) total[i] = total[i]! + bytes[i]!;
      }
      const image = out.createImageData(128, 96);
      for (let i = 0; i < total.length; i++)
        image.data[i] = Math.round(total[i]! / 8);
      out.putImageData(image, 0, 0);
      const a = actual.getContext("2d")!.getImageData(0, 0, 128, 96).data;
      for (let i = 0; i < a.length; i++)
        maxDelta = Math.max(maxDelta, Math.abs(a[i]! - image.data[i]!));
    }
    preview.dispose();
    results.push({ id: `exposure/${kind}`, frames: frames.length, maxDelta });
  }
  return results;
}

/**
 * Motion-blurred grain keeps the output frame's pattern for every sub-sample.
 * The solid moves whole pixels between samples, so both backends draw it exactly.
 */
export function checkGrainExposureFrames() {
  const width = 128,
    height = 96,
    samples = 8,
    last = 5;
  const look = {
    amount: 0.6,
    seed: 11,
    size: 1.5,
    chroma: 0.5,
    response: 1,
    bandpass: 0,
  };
  const position = (time: number) => 8 + 16 * time;
  const surface = () => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas.getContext("2d", { willReadFrequently: true })!;
  };
  /** Averages sub-samples whose grain pattern comes from `evolution(time)`. */
  const reference = (
    kind: "adjustment" | "layer",
    frame: number,
    evolution: (time: number) => number,
  ) => {
    const total = new Float32Array(width * height * 4);
    for (let index = 0; index < samples; index++) {
      const time = Math.max(
        0,
        Math.min(last, frame + (index + 0.5) / samples - 0.5),
      );
      const plan = filmGrainPlan({ ...look, evolution: evolution(time) });
      const grain = (ctx: CanvasRenderingContext2D) => {
        const image = ctx.getImageData(0, 0, width, height);
        applyFilmGrain(plan, image.data, width, height);
        ctx.putImageData(image, 0, 0);
      };
      const output = surface(),
        layer = surface();
      output.fillStyle = "#26313b";
      output.fillRect(0, 0, width, height);
      layer.fillStyle = "#b08060";
      layer.fillRect(position(time), 30, 25, 28);
      if (kind === "layer") grain(layer);
      output.drawImage(layer.canvas, 0, 0);
      if (kind === "adjustment") grain(output);
      const bytes = output.getImageData(0, 0, width, height).data;
      for (let i = 0; i < bytes.length; i++) total[i] = total[i]! + bytes[i]!;
    }
    return total.map((value) => Math.round(value / samples));
  };
  const difference = (a: ArrayLike<number>, b: ArrayLike<number>) => {
    let delta = 0;
    for (let i = 0; i < a.length; i++)
      delta = Math.max(delta, Math.abs(a[i]! - b[i]!));
    return delta;
  };
  const results = [];
  for (const backend of ["canvas2d", "webgl2"] as const)
    for (const kind of ["adjustment", "layer"] as const) {
      const linear = (from: number, to: number) => ({
        keys: [
          { frame: 0, value: from },
          { frame: last, value: to, interpolation: "linear" as const },
        ],
      });
      const effects = [
        {
          id: "grain",
          effect: "stylize.grain",
          params: { ...look, evolution: linear(0, last) },
        },
      ];
      const comp: Composition = {
        schemaVersion: "composition-1",
        id: "grain-shutter",
        width,
        height,
        fps: 30,
        frameCount: last + 1,
        background: "#26313b",
        assets: [],
        motionBlur: {
          enabled: true,
          shutterAngle: 360,
          shutterPhase: 0,
          samples,
        },
        // The first layer is on top.
        layers: [
          ...(kind === "adjustment"
            ? [
                {
                  id: "finish",
                  type: "adjustment" as const,
                  size: [width, height] as [number, number],
                  motionBlur: true,
                  transform: { anchor: [0, 0] as [number, number] },
                  effects,
                },
              ]
            : []),
          {
            id: "moving",
            type: "solid",
            size: [25, 28],
            color: "#b08060",
            motionBlur: true,
            transform: {
              anchor: [0, 0],
              position: { x: linear(position(0), position(last)), y: 30 },
            },
            ...(kind === "layer" ? { effects } : {}),
          },
        ],
      };
      const preview = createCompositionPreview(
        document.createElement("canvas"),
        comp,
        { images: new Map(), fonts: new Map() },
        { backend },
      );
      const frames = [0, 2, 3, last, 2];
      let maxDelta = 0;
      try {
        for (const frame of frames) {
          preview.renderFrame(frame);
          const held = reference(kind, frame, () => frame);
          maxDelta = Math.max(maxDelta, difference(preview.readPixels(), held));
          // Guard: a pattern that changed inside the exposure must be visible here.
          if (
            difference(
              held,
              reference(kind, frame, (time) => time),
            ) < 4
          )
            throw new Error(
              "Grain exposure check cannot tell held from moving",
            );
        }
      } finally {
        preview.dispose();
      }
      results.push({
        id: `exposure/grain/${backend}/${kind}`,
        frames: frames.length,
        maxDelta,
      });
    }
  return results;
}

export function checkReversedContentCutFrames() {
  const width = 96,
    height = 64;
  const colors = ["#ff0000", "#00ff00", "#0000ff"];
  const images = new Map(
    colors.map((color, i) => {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, width, height);
      return [`image${i}`, canvas] as const;
    }),
  );
  const results = [];
  for (const backend of ["canvas2d", "webgl2"] as const)
    for (const channel of ["state", "stateFrom"] as const)
      for (const sampleTimes of [undefined, [0, 10, 20]]) {
        const keyed = {
          keys: [
            { frame: 0, value: 0 },
            { frame: sampleTimes ? 1 : 10, value: 2 },
          ],
        };
        const comp: Composition = {
          schemaVersion: "composition-1",
          id: "reversed-cut",
          width,
          height,
          fps: 30,
          frameCount: 30,
          assets: colors.map((_, i) => ({
            id: `image${i}`,
            type: "image",
            width,
            height,
            path: `image${i}.png`,
            sha256: `sha256:${"0".repeat(64)}`,
          })),
          motionBlur: {
            enabled: true,
            shutterAngle: 360,
            shutterPhase: 0,
            samples: 4,
          },
          layers: [
            {
              id: "image",
              type: "image",
              size: [width, height],
              sources: colors.map((_, i) => ({ asset: `image${i}` })),
              transform: { anchor: [0, 0] },
              motionBlur: true,
              startFrame: 20,
              stretch: -1,
              ...(sampleTimes ? { sampleTimes } : {}),
              state: channel === "state" ? keyed : 1,
              ...(channel === "stateFrom"
                ? { stateFrom: keyed, stateMix: 0.5 }
                : {}),
            },
          ],
        };
        const resources = { images, fonts: new Map() };
        const preview = createCompositionPreview(
          document.createElement("canvas"),
          comp,
          resources,
          { backend },
        );
        const reference = createCompositionPreview(
          document.createElement("canvas"),
          { ...comp, motionBlur: { ...comp.motionBlur!, enabled: false } },
          resources,
        );
        const frames = [9, 10, 11, 10, 9];
        let maxDelta = 0;
        try {
          for (const frame of frames) {
            preview.renderFrame(frame);
            reference.renderFrame(frame);
            const actual = preview.readPixels(),
              expected = reference.readPixels();
            for (let i = 0; i < actual.length; i++)
              maxDelta = Math.max(
                maxDelta,
                Math.abs(actual[i]! - expected[i]!),
              );
          }
        } finally {
          preview.dispose();
          reference.dispose();
        }
        results.push({
          id: `exposure/reversed-cut/${backend}/${channel}/${sampleTimes ? "indexed" : "ordinary"}`,
          frames: frames.length,
          maxDelta,
        });
      }
  return results;
}

/** An unreachable temporary state must paint exactly like its constant state. */
export function checkPosterizedStateCutFrames() {
  const images = new Map(
    ["#d87047", "#479fa4"].map((color, index) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 16;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 16, 16);
      return [`image${index}`, canvas] as const;
    }),
  );
  const results = [];
  for (const backend of ["canvas2d", "webgl2"] as const)
    for (const channel of ["state", "stateFrom"] as const)
      for (const reverse of [false, true])
        for (const indexed of [false, true]) {
          const image: Extract<CompositionLayer, { type: "image" }> = {
            id: "image",
            type: "image",
            size: [16, 16],
            sources: [{ asset: "image0" }, { asset: "image1" }],
            transform: { anchor: [0, 0], position: [4, 4] },
            posterizeFps: 15,
            motionBlur: false,
            state: channel === "state" ? 0 : 1,
            ...(channel === "stateFrom" ? { stateFrom: 0, stateMix: 0.5 } : {}),
            ...(reverse ? { startFrame: 4, stretch: -1 } : {}),
            ...(indexed ? { sampleTimes: [0, 1, 2] } : {}),
          };
          image[channel] = {
            keys: [
              { frame: 0, value: 0 },
              { frame: 1, value: 1 },
              { frame: 2, value: 0 },
            ],
          };
          const comp: Composition = {
            schemaVersion: "composition-1",
            id: "posterized-cut",
            width: 160,
            height: 80,
            fps: 30,
            frameCount: 12,
            background: "#26313b",
            assets: [...images.keys()].map((id) => ({
              id,
              type: "image",
              width: 16,
              height: 16,
              path: `${id}.png`,
              sha256: `sha256:${"0".repeat(64)}`,
            })),
            motionBlur: {
              enabled: true,
              shutterAngle: 360,
              shutterPhase: 0,
              samples: 4,
            },
            layers: [
              image,
              {
                id: "moving",
                type: "solid",
                size: [10, 10],
                color: "#ffffff",
                motionBlur: true,
                transform: {
                  anchor: [0, 0],
                  position: {
                    x: {
                      keys: [
                        { frame: 0, value: 10 },
                        { frame: 11, value: 120, interpolation: "linear" },
                      ],
                    },
                    y: 40,
                  },
                },
              },
            ],
          };
          const constant = structuredClone(comp);
          (constant.layers[0] as typeof image)[channel] = 0;
          const resources = { images, fonts: new Map() };
          const previews = [comp, constant].map((doc) =>
            createCompositionPreview(
              document.createElement("canvas"),
              doc,
              resources,
              { backend },
            ),
          );
          const frames = [2, 1, 3, 2, 10, 4, 2];
          let maxDelta = 0;
          try {
            for (const frame of frames) {
              previews.forEach((preview) => preview.renderFrame(frame));
              const [actual, expected] = previews.map((preview) =>
                preview.readPixels(),
              );
              for (let i = 0; i < actual!.length; i++)
                maxDelta = Math.max(
                  maxDelta,
                  Math.abs(actual![i]! - expected![i]!),
                );
            }
          } finally {
            previews.forEach((preview) => preview.dispose());
          }
          results.push({
            id: `exposure/posterized-cut/${backend}/${channel}/${reverse ? "reversed" : "forward"}/${indexed ? "indexed" : "ordinary"}`,
            frames: frames.length,
            maxDelta,
          });
        }
  return results;
}

export function measureExposureFrames() {
  const results = [];
  for (const backend of ["canvas2d", "webgl2"] as const)
    for (const samples of [1, 2, 4, 8, 16, 32, 64]) {
      const comp: Composition = {
        schemaVersion: "composition-1",
        id: "exposure-cost",
        width: 1920,
        height: 1080,
        fps: 30,
        frameCount: 60,
        background: "#26313b",
        assets: [],
        motionBlur: {
          enabled: samples > 1,
          shutterAngle: 360,
          shutterPhase: 0,
          samples: Math.max(2, samples),
        },
        layers: [
          {
            id: "moving",
            type: "solid",
            size: [400, 300],
            color: "#d87047",
            motionBlur: true,
            transform: {
              anchor: [0, 0],
              position: {
                x: {
                  keys: [
                    { frame: 0, value: 100 },
                    { frame: 59, value: 1400, interpolation: "linear" },
                  ],
                },
                y: 300,
              },
              opacity: 0.6,
            },
          },
        ],
      };
      const canvas = document.createElement("canvas");
      const coldStart = performance.now();
      const preview = createCompositionPreview(
        canvas,
        comp,
        {
          images: new Map(),
          fonts: new Map(),
        },
        { backend },
      );
      preview.renderFrame(20);
      preview.readPixels();
      const coldMs = performance.now() - coldStart;
      const timings: number[] = [];
      for (let frame = 21; frame < 29; frame++) {
        const start = performance.now();
        preview.renderFrame(frame);
        preview.readPixels();
        if (frame >= 24) timings.push(performance.now() - start);
      }
      const sorted = [...timings].sort((a, b) => a - b);
      results.push({
        backend,
        samples,
        width: 1920,
        height: 1080,
        fps: 30,
        coldMs,
        warmFrames: 3,
        measuredFrames: 5,
        timingsMs: timings,
        medianMs: sorted[2]!,
        method: "serial render plus complete RGBA readback",
      });
      preview.dispose();
      canvas.width = canvas.height = 0;
    }
  return results;
}

export function checkSampleClockFrames() {
  const results = [];
  for (const stationary of [false, true]) {
    const times = stationary
      ? [0]
      : [
          ...new Set(
            Array.from({ length: 10 }, (_, frame) => [
              Math.max(0, frame - 0.25),
              Math.min(9, frame + 0.25),
            ]).flat(),
          ),
        ].sort((a, b) => a - b);
    const seen: [number, number | undefined][] = [];
    const comp: Composition = {
      schemaVersion: "composition-1",
      id: "indexed",
      width: 128,
      height: 96,
      fps: 30,
      frameCount: 10,
      assets: [],
      background: "#26313b",
      motionBlur: {
        enabled: true,
        shutterAngle: 360,
        shutterPhase: 0,
        samples: 2,
      },
      layers: [
        {
          id: "provider",
          type: "provider",
          provider: "test.clock@1.0.0",
          params: {},
          sampleTimes: times,
          motionBlur: true,
        },
      ],
    };
    const actual = document.createElement("canvas"),
      reference = document.createElement("canvas");
    reference.width = 128;
    reference.height = 96;
    const ctx = reference.getContext("2d", { alpha: false })!;
    const preview = createCompositionPreview(
      actual,
      comp,
      { images: new Map(), fonts: new Map() },
      {
        providers: [
          {
            id: "test.clock@1.0.0",
            prepare: () => (context, index, _state, sourceTime) => {
              seen.push([index, sourceTime]);
              if (sourceTime !== times[index])
                throw new Error(
                  "Provider source clock differs from sample table",
                );
              context.fillStyle = "#e98d67";
              context.fillRect(5 + 4 * sourceTime!, 30, 25, 28);
            },
          },
        ],
      },
    );
    let maxDelta = 0;
    const frames = [0, 5, 9, 2, 5];
    for (const frame of frames) {
      seen.length = 0;
      const report = preview.renderFrame(frame);
      if (stationary && (report.samples !== 1 || seen.length !== 1))
        throw new Error("Identical sampled provider graphs must render once");
      const sum = new Float32Array(128 * 96 * 4);
      for (const time of stationary
        ? [0, 0]
        : [Math.max(0, frame - 0.25), Math.min(9, frame + 0.25)]) {
        ctx.fillStyle = "#26313b";
        ctx.fillRect(0, 0, 128, 96);
        ctx.fillStyle = "#e98d67";
        ctx.fillRect(5 + 4 * time, 30, 25, 28);
        ctx.getImageData(0, 0, 128, 96).data.forEach((value, index) => {
          sum[index] = sum[index]! + value;
        });
      }
      const pixels = actual.getContext("2d")!.getImageData(0, 0, 128, 96).data;
      pixels.forEach((value, index) => {
        maxDelta = Math.max(
          maxDelta,
          Math.abs(value - Math.round(sum[index]! / 2)),
        );
      });
    }
    preview.dispose();
    results.push({
      id: `sample-clock/${stationary ? "stationary" : "moving"}`,
      frames: frames.length,
      maxDelta,
    });
  }
  return results;
}
