import {
  createCanvas2dBackend,
  type Canvas2dBackendOptions,
} from "../../packages/renderer-core/src/composition/render/canvas2d.ts";
import { createWebgl2Backend } from "../../packages/renderer-core/src/composition/render/webgl2.ts";
import type {
  RenderBackend,
  Surface,
} from "../../packages/renderer-core/src/composition/render/backend.ts";
import type {
  Composition,
  CompositionBlendMode,
} from "../../packages/scene-contract/src/index.ts";
import type { Matrix } from "../../packages/renderer-core/src/node-transform.ts";
const I: Matrix = [1, 0, 0, 1, 0, 0];
const WIDTH = 96,
  HEIGHT = 64;
type Paint = <S extends Surface>(backend: RenderBackend<S>, target: S) => void;

function assertFullGpuReadback(
  canvas: HTMLCanvasElement,
  pixels: Uint8ClampedArray,
) {
  const gl = canvas.getContext("webgl2")!;
  const full = new Uint8Array(pixels.length);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.readPixels(
    0,
    0,
    canvas.width,
    canvas.height,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    full,
  );
  for (let y = 0; y < canvas.height; y++)
    for (let x = 0; x < canvas.width * 4; x++) {
      const i = y * canvas.width * 4 + x;
      if (pixels[i] !== full[(canvas.height - 1 - y) * canvas.width * 4 + x])
        throw new Error(`Optimized GPU readback differs at byte ${i}`);
    }
}

export function checkWebglFrames() {
  const asset = document.createElement("canvas");
  asset.width = 32;
  asset.height = 24;
  const actx = asset.getContext("2d")!;
  actx.fillStyle = "#cc4b8baa";
  actx.fillRect(0, 0, 32, 24);
  actx.fillStyle = "#17e466";
  actx.fillRect(4, 7, 21, 12);
  const options: Canvas2dBackendOptions = {
    images: {
      images: new Map([["image", asset]]),
      sizes: new Map([["image", [32, 24]]]),
    },
    drawText: (ctx) => {
      ctx.fillStyle = "#2784cd";
      ctx.fillRect(-3, 4, 31, 17);
    },
    drawProvider: (ctx) => {
      ctx.fillStyle = "#abcd58";
      ctx.beginPath();
      ctx.arc(20, 13, 11, 0, Math.PI * 2);
      ctx.fill();
    },
  };
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const gpu = createWebgl2Backend(canvas, options),
    reference = createCanvas2dBackend(options);
  const referenceCanvas = document.createElement("canvas");
  referenceCanvas.width = WIDTH;
  referenceCanvas.height = HEIGHT;
  const expected = reference.wrap(
    referenceCanvas,
    referenceCanvas.getContext("2d", { alpha: false })!,
  );
  const results: {
    id: string;
    maxDelta: number;
    psnr: number;
    passes: number;
  }[] = [];
  const check = (id: string, paint: Paint) => {
    reference.clear(expected, [0.17, 0.36, 0.62, 1]);
    gpu.clear(gpu.target, [0.17, 0.36, 0.62, 1]);
    paint(reference, expected);
    paint(gpu, gpu.target);
    gpu.present();
    const a = reference.readPixels(expected),
      b = gpu.readPixels(gpu.target);
    assertFullGpuReadback(canvas, b);
    let maxDelta = 0,
      squared = 0;
    for (let i = 0; i < a.length; i++) {
      const d = Math.abs(a[i]! - b[i]!);
      maxDelta = Math.max(maxDelta, d);
      squared += d * d;
    }
    results.push({
      id,
      maxDelta,
      psnr: squared ? 10 * Math.log10((255 * 255 * a.length) / squared) : 999,
      passes: gpu.passes,
    });
  };
  try {
    check("surface/blur-clipped", (backend, dst) => {
      const surface = backend.createSurface(40, 40);
      try {
        backend.fillRect(
          surface,
          I,
          40,
          40,
          [0.9, 0.6, 0.2, 1],
          1,
          "normal",
          [],
        );
        backend.composite(
          surface,
          dst,
          "normal",
          0.8,
          [1, 0, 0, 1, 20, 12],
          [{ matrix: [1, 0, 0, 1, 26, 18], width: 28, height: 25 }],
          undefined,
          4,
        );
      } finally {
        backend.releaseSurface(surface);
      }
    });
    const modes: CompositionBlendMode[] = [
      "normal",
      "multiply",
      "screen",
      "overlay",
      "darken",
      "lighten",
      "color-dodge",
      "color-burn",
      "hard-light",
      "soft-light",
      "difference",
      "exclusion",
      "hue",
      "saturation",
      "color",
      "luminosity",
      "add",
    ];
    for (const mode of modes)
      check(`blend/${mode}`, (backend, dst) => {
        for (let i = 0; i < 9; i++)
          backend.fillRect(
            dst,
            [1, 0, 0, 1, i * 10, 2],
            10,
            55,
            [i / 9, 1 - i / 10, 0.37, 0.2 + i / 12],
            0.87,
            mode,
            [],
          );
      });
    check("layer/overlap", (backend, dst) => {
      for (let i = 0; i < 12; i++)
        backend.fillRect(
          dst,
          [0.97, 0.07, -0.08, 1, 4 + i * 4.2, 3 + i * 2.3],
          30,
          25,
          [0.74, 0.23, 0.41, 0.72],
          0.85,
          "normal",
          [],
        );
    });
    for (const alpha of [0, 0.5, 1])
      check(`surface/clear/${alpha}`, (backend, dst) =>
        backend.clear(dst, [0.7, 0.5, 0.1, alpha]),
      );
    check("surface/exposure-background", (backend, dst) =>
      backend.accumulateExposure(dst, 2, (index) =>
        backend.clear(dst, index ? [0.2, 0.4, 0.6, 1] : [0.8, 0.6, 0.2, 1]),
      ),
    );
    const imageContent = {
      type: "image" as const,
      width: 36,
      height: 32,
      fit: "contain" as const,
      rasterize: "natural-size" as const,
      sources: [
        { asset: "image" },
        {
          asset: "image",
          crop: [3, 4, 20, 16] as [number, number, number, number],
        },
      ],
      state: 0,
    };
    for (const [state, mix, opacity, x] of [
      [0, 1, 1, 10],
      [0, 1, 1, 10],
      [1, 0.4, 0.5, 10],
      [1, 1, 1, 18],
      [0, 1, 1, 10],
    ] as const)
      check(
        `layer/image-cache/${state}/${mix}/${opacity}/${x}`,
        (backend, dst) =>
          backend.drawImage(
            dst,
            { ...imageContent, state, stateFrom: 0, stateMix: mix },
            [1, 0.07, -0.1, 1, x, 10],
            opacity,
            "normal",
            [{ matrix: [1, 0, 0, 1, x + 2, 12], width: 25, height: 27 }],
          ),
      );
    check("layer/image", (backend, dst) =>
      backend.drawImage(
        dst,
        {
          type: "image",
          width: 52,
          height: 40,
          fit: "contain",
          rasterize: "draw",
          sources: [{ asset: "image" }],
          state: 0,
        },
        [1, 0.06, -0.04, 1, 18.25, 11.5],
        0.8,
        "normal",
        [],
      ),
    );
    for (const mode of [
      "alpha",
      "alpha-inverted",
      "luma",
      "luma-inverted",
    ] as const)
      check(`matte/${mode}`, (backend, dst) => {
        const source = backend.createSurface(WIDTH, HEIGHT),
          matte = backend.createSurface(WIDTH, HEIGHT);
        backend.fillRect(
          source,
          I,
          WIDTH,
          HEIGHT,
          [0.9, 0.7, 0.2, 0.7],
          1,
          "normal",
          [],
        );
        backend.fillRect(
          matte,
          [1, 0, 0, 1, 23.4, 16.2],
          52,
          35,
          [0.1, 0.7, 0.5, 0.6],
          1,
          "normal",
          [],
        );
        backend.applyMatte(source, matte, mode);
        backend.composite(source, dst, "normal", 0.8, I, []);
        backend.releaseSurface(source);
        backend.releaseSurface(matte);
      });
    for (const mode of ["add", "subtract", "intersect", "difference"] as const)
      for (const feather of [0, 7])
        check(`mask/${mode}/${feather}`, (backend, dst) => {
          const source = backend.createSurface(WIDTH, HEIGHT);
          backend.fillRect(
            source,
            I,
            WIDTH,
            HEIGHT,
            [0.8, 0.4, 0.2, 0.9],
            1,
            "normal",
            [],
          );
          backend.applyMask(source, [
            {
              id: "mask",
              mode,
              path: {
                vertices: [
                  [12, 8],
                  [74, 13],
                  [65, 52],
                ],
                closed: true,
              },
              inverted: true,
              feather,
              expansion: 2,
              opacity: 0.7,
              matrix: I,
            },
          ]);
          backend.composite(source, dst, "normal", 1, I, []);
          backend.releaseSurface(source);
        });
    check("surface/transform", (backend, dst) => {
      const surface = backend.createSurface(32, 24);
      backend.fillRect(
        surface,
        I,
        25,
        19,
        [0.24, 0.7, 0.3, 0.7],
        1,
        "normal",
        [],
      );
      backend.composite(
        surface,
        dst,
        "normal",
        0.8,
        [1.4, 0.15, -0.1, 1.3, 12.25, 9.75],
        [],
      );
      backend.releaseSurface(surface);
    });
    check("adjustment/coverage", (backend, dst) => {
      const source = backend.createSurface(WIDTH, HEIGHT),
        coverage = backend.createSurface(WIDTH, HEIGHT);
      backend.fillRect(
        source,
        I,
        WIDTH,
        HEIGHT,
        [0.2, 0.7, 0.4, 0.8],
        1,
        "normal",
        [],
      );
      backend.fillRect(
        coverage,
        [1, 0, 0, 1, 20.5, 12.2],
        45,
        35,
        [1, 1, 1, 1],
        0.6,
        "normal",
        [],
      );
      backend.lerp(dst, source, coverage, 0.7);
      backend.releaseSurface(source);
      backend.releaseSurface(coverage);
    });
    for (const count of [2, 8, 32, 64])
      check(`exposure/${count}`, (backend, dst) =>
        backend.accumulateExposure(dst, count, (i) => {
          backend.clear(dst, [0.17, 0.36, 0.62, 1]);
          backend.fillRect(
            dst,
            [1, 0, 0, 1, 5 + (i / count) * 22, 12],
            20,
            30,
            [0.8, 0.3, 0.6, 1],
            1,
            "normal",
            [],
          );
        }),
      );
    for (const radius of [0, 0.5, 1, 1.9, 2, 2.5, 4, 7, 12, 21.2, 21.7, 24])
      check(`effect/gaussian/${radius}`, (backend, dst) => {
        backend.clear(dst, null);
        backend.fillRect(
          dst,
          [1, 0, 0, 1, 21, 16],
          40,
          32,
          [0.9, 0.3, 0.7, 0.8],
          1,
          "normal",
          [],
        );
        backend.applyEffects(dst, [
          {
            id: "blur",
            effect: "blur.gaussian",
            enabled: true,
            params: { radius },
          },
        ]);
        const background = backend.createSurface(WIDTH, HEIGHT);
        backend.clear(background, [0.2, 0.4, 0.7, 1]);
        backend.composite(dst, background, "normal", 1, I, []);
        backend.clear(dst, null);
        backend.composite(background, dst, "normal", 1, I, []);
        backend.releaseSurface(background);
      });
    for (const effect of [
      {
        effect: "blur.directional",
        params: { length: 12, angle: 0, samples: 5 },
      },
      {
        effect: "blur.directional",
        params: { length: 8, angle: 37, samples: 8 },
      },
      {
        effect: "distort.sine",
        params: { amount: 5, wavelength: 24, phase: 0.7 },
      },
      {
        effect: "light.glow",
        params: { radius: 4, intensity: 0.7, threshold: 0.3 },
      },
      {
        effect: "light.radial",
        params: {
          x: 35,
          y: 23,
          radius: 38,
          strength: 0.65,
          color: [1, 0.7, 0.2, 1] as [number, number, number, number],
        },
      },
      {
        effect: "particles.rise",
        params: {
          progress: 0.31,
          count: 18,
          radius: 4,
          opacity: 0.7,
          seed: 812,
          color: [1, 0.7, 0.2, 1] as [number, number, number, number],
        },
      },
      {
        effect: "stylize.grain",
        params: {
          amount: 0.25,
          seed: 938,
          evolution: 4.7,
          size: 1,
          chroma: 0,
          response: 1,
          bandpass: 0,
        },
      },
      {
        effect: "stylize.grain",
        params: {
          amount: 0.7,
          seed: 2147483647,
          evolution: 19.3,
          size: 3,
          chroma: 0.8,
          response: 2,
          bandpass: 0.6,
        },
      },
      {
        effect: "light.sweep",
        params: {
          width: 70,
          height: 42,
          left: 0.1,
          top: 0.2,
          regionWidth: 0.7,
          regionHeight: 0.6,
          band: 0.2,
          progress: 0.44,
          strength: 0.65,
        },
        placement: {
          matrix: [1, 0.1, -0.08, 1, 13, 10] as Matrix,
          transforms: [[1, 0.1, -0.08, 1, 13, 10] as Matrix],
        },
      },
    ])
      check(
        `effect/${effect.effect}/${JSON.stringify(effect.params)}`,
        (backend, dst) => {
          const layer = backend.createSurface(WIDTH, HEIGHT);
          backend.clear(layer, [0.17, 0.36, 0.62, 1]);
          backend.fillRect(
            layer,
            [1, 0, 0, 1, 21.3, 16.4],
            40,
            32,
            [0.9, 0.3, 0.7, 0.8],
            1,
            "normal",
            [],
          );
          backend.applyEffects(layer, [
            { ...effect, id: "effect", enabled: true },
          ]);
          backend.composite(layer, dst, "normal", 1, I, []);
          backend.releaseSurface(layer);
        },
      );
    const allocated = gpu.allocated;
    for (let i = 0; i < 100; i++) {
      const surface = gpu.createSurface(WIDTH, HEIGHT);
      gpu.releaseSurface(surface);
    }
    if (gpu.allocated !== allocated)
      throw new Error("WebGL surface pool grew across repeated acquisitions");
    return results;
  } finally {
    gpu.dispose();
    reference.dispose();
  }
}

export async function checkCompositionBackends(paths: string[]) {
  const { createCompositionPreview, loadCompositionResources } = await import(
    "../../packages/renderer-core/src/composition/render/renderer.ts"
  );
  const { compareFrames } = await import(
    "../../packages/renderer-core/src/frame-tolerance.ts"
  );
  const result: {
    id: string;
    frames: number;
    maxDelta: number;
    psnr: number;
    ssim: number;
    worst: unknown;
  }[] = [];
  for (const path of paths) {
    const composition = await (await fetch(path)).json();
    const resources = await loadCompositionResources(composition, (id) => {
      const asset = composition.assets.find((a: { id: string }) => a.id === id);
      return new URL(asset.path, new URL(path, location.href)).href;
    });
    const canvas = document.createElement("canvas"),
      webgl = document.createElement("canvas");
    const reference = createCompositionPreview(canvas, composition, resources),
      gpu = createCompositionPreview(webgl, composition, resources, {
        backend: "webgl2",
      });
    let maxDelta = 0,
      psnr = 999,
      ssim = 1;
    let worst: unknown = null;
    try {
      for (let frame = 0; frame < composition.frameCount; frame++) {
        reference.renderFrame(frame);
        gpu.renderFrame(frame);
        const expected = reference.readPixels(),
          actual = gpu.readPixels();
        const metrics = compareFrames(
          expected,
          actual,
          composition.width,
          composition.height,
        );
        if (metrics.maxChannelDelta > maxDelta) {
          const offset = expected.findIndex(
            (value, index) =>
              index % 4 !== 3 &&
              Math.abs(value - actual[index]!) === metrics.maxChannelDelta,
          );
          const pixel = offset - (offset % 4);
          worst = {
            frame,
            x: (pixel / 4) % composition.width,
            y: Math.floor(pixel / 4 / composition.width),
            expected: Array.from(expected.slice(pixel, pixel + 4)),
            actual: Array.from(actual.slice(pixel, pixel + 4)),
          };
        }
        maxDelta = Math.max(maxDelta, metrics.maxChannelDelta);
        psnr = Math.min(psnr, metrics.psnr);
        ssim = Math.min(ssim, metrics.ssim);
      }
    } finally {
      reference.dispose();
      gpu.dispose();
    }
    result.push({
      id: path,
      frames: composition.frameCount,
      maxDelta,
      psnr,
      ssim,
      worst,
    });
  }
  return result;
}

export async function checkWebglFrameReuse() {
  const { createCompositionPreview } = await import(
    "../../packages/renderer-core/src/composition/render/renderer.ts"
  );
  const composition: Composition = {
    schemaVersion: "composition-1",
    id: "frame-reuse",
    width: 96,
    height: 64,
    fps: 30,
    frameCount: 6,
    background: "#26313b",
    assets: [],
    motionBlur: {
      enabled: true,
      shutterAngle: 360,
      shutterPhase: 0,
      samples: 4,
      inPoint: 2,
      outPoint: 4,
    },
    layers: [
      {
        id: "box",
        type: "solid" as const,
        size: [20, 20] as [number, number],
        color: "#bfe173",
        motionBlur: true,
        transform: {
          anchor: [0, 0] as [number, number],
          position: {
            x: {
              keys: [10, 10, 20, 30, 40, 40].map((value, frame) => ({
                frame,
                value,
                interpolation: "linear" as const,
              })),
            },
            y: 10,
          },
        },
      },
    ],
  };
  const resources = { images: new Map(), fonts: new Map() };
  const canvas = document.createElement("canvas");
  const gpu = createCompositionPreview(canvas, composition, resources, {
    backend: "webgl2",
  });
  const reference = createCompositionPreview(
    document.createElement("canvas"),
    composition,
    resources,
  );
  const samples: number[] = [];
  try {
    for (const frame of [0, 1, 2, 3, 4, 5, 0, 1]) {
      samples.push(gpu.renderFrame(frame).samples);
      reference.renderFrame(frame);
      const actual = gpu.readPixels(),
        expected = reference.readPixels();
      assertFullGpuReadback(canvas, actual);
      if (actual.some((v, i) => Math.abs(v - expected[i]!) > 2))
        throw new Error(`Cached GPU frame ${frame} differs`);
      const before = actual[0]!;
      actual[0] = before ^ 255;
      if (gpu.readPixels()[0] !== before)
        throw new Error("Caller mutation changed the cached readback");
    }
    if (samples.join(",") !== "1,0,4,4,1,0,1,0")
      throw new Error(`Unexpected cache invalidation: ${samples}`);
    return samples;
  } finally {
    gpu.dispose();
    reference.dispose();
  }
}

export async function checkWebglProviderReuse() {
  const { createCompositionPreview } = await import(
    "../../packages/renderer-core/src/composition/render/renderer.ts"
  );
  const { preparedProvider } = await import(
    "../../packages/renderer-core/src/composition/render/providers.ts"
  );
  const composition: Composition = {
    schemaVersion: "composition-1",
    id: "provider-reuse",
    width: 96,
    height: 64,
    fps: 30,
    frameCount: 6,
    background: "#26313b",
    assets: [],
    layers: [
      {
        id: "mark",
        type: "provider",
        provider: "test.cache@1.0.0",
        params: {},
        effects: [
          { id: "soften", effect: "blur.gaussian", params: { radius: 4 } },
        ],
        transform: {
          opacity: {
            keys: [1, 0.8, 0.6, 1, 1, 1].map((value, frame) => ({
              frame,
              value,
              interpolation: "hold" as const,
            })),
          },
        },
      },
    ],
  };
  const counts = { webgl2: 0, canvas2d: 0 };
  const resources = { images: new Map(), fonts: new Map() };
  const canvas = document.createElement("canvas");
  const make = (backend: "webgl2" | "canvas2d") =>
    createCompositionPreview(
      backend === "webgl2" ? canvas : document.createElement("canvas"),
      composition,
      resources,
      {
        backend,
        providers: [
          {
            id: "test.cache@1.0.0",
            prepare: () =>
              preparedProvider(
                (ctx, time) => {
                  counts[backend]++;
                  ctx.fillStyle = Math.floor(time / 3) ? "#93683d" : "#bfe173";
                  ctx.fillRect(8, 8, 20, 20);
                },
                {
                  visualKey: (time) => String(Math.floor(time / 3)),
                  bounds: { left: 8, top: 8, right: 28, bottom: 28 },
                },
              ),
          },
        ],
      },
    );
  const gpu = make("webgl2"),
    reference = make("canvas2d");
  const draws: number[] = [];
  try {
    for (const frame of [0, 1, 2, 3, 4, 0]) {
      gpu.renderFrame(frame);
      reference.renderFrame(frame);
      const actual = gpu.readPixels(),
        expected = reference.readPixels();
      assertFullGpuReadback(canvas, actual);
      if (actual.some((value, index) => Math.abs(value - expected[index]!) > 2))
        throw new Error(`Provider reuse differs at ${frame}`);
      draws.push(counts.webgl2);
    }
    if (draws.join(",") !== "1,1,1,2,2,3")
      throw new Error(`Unexpected provider draws: ${draws}`);
    return draws;
  } finally {
    gpu.dispose();
    reference.dispose();
  }
}

/** Partial redraws must survive seeks, delayed readback, caller writes and failed draws. */
export async function checkWebglDamageRecovery(
  matte?: "alpha" | "alpha-inverted",
) {
  const { createCompositionPreview } = await import(
    "../../packages/renderer-core/src/composition/render/renderer.ts"
  );
  const { preparedProvider } = await import(
    "../../packages/renderer-core/src/composition/render/providers.ts"
  );
  const composition: Composition = {
    schemaVersion: "composition-1",
    id: "damage-recovery",
    width: 96,
    height: 64,
    fps: 30,
    frameCount: 6,
    background: "#26313b",
    assets: [],
    layers: [
      {
        id: "back",
        type: "solid",
        size: [70, 45],
        color: "#6b7091",
        transform: { anchor: [0, 0], position: [10, 8] },
      },
      {
        id: "moving",
        type: "provider",
        provider: "test.damage@1.0.0",
        params: {},
        transform: {
          anchor: [0, 0],
          position: {
            x: {
              keys: [4, 18, 32, 46, 60, 74].map((value, frame) => ({
                frame,
                value,
                interpolation: "linear" as const,
              })),
            },
            y: 12,
          },
        },
      },
      {
        id: "front",
        type: "solid",
        size: [12, 36],
        color: "#aa754baa",
        transform: { anchor: [0, 0], position: [35, 5] },
      },
    ],
  };
  if (matte) {
    const moving = composition.layers[1]!;
    composition.layers.splice(
      1,
      1,
      { ...moving, parent: "inner" },
      {
        id: "inner",
        type: "group",
        parent: "outer",
        size: [96, 64],
        transform: { anchor: [0, 0], opacity: 0.75 },
        masks: [
          {
            id: "window",
            mode: "add",
            path: {
              closed: true,
              vertices: [
                [2, 4],
                [89, 4],
                [89, 55],
                [2, 55],
              ],
            },
          },
        ],
      },
      {
        id: "outer",
        type: "group",
        size: [96, 64],
        transform: { anchor: [0, 0], opacity: 0.8 },
        trackMatte: { layer: "matte", mode: matte },
      },
      {
        id: "matte",
        type: "solid",
        size: [52, 60],
        color: "#ffffff99",
        transform: {
          anchor: [0, 0],
          position: {
            x: {
              keys: [
                { frame: 0, value: -20 },
                { frame: 5, value: 65 },
              ],
            },
            y: 0,
          },
        },
      },
    );
  }
  let fail = false;
  const resources = { images: new Map(), fonts: new Map() };
  const canvas = document.createElement("canvas");
  const make = (backend: "webgl2" | "canvas2d") =>
    createCompositionPreview(
      backend === "webgl2" ? canvas : document.createElement("canvas"),
      composition,
      resources,
      {
        backend,
        providers: [
          {
            id: "test.damage@1.0.0",
            prepare: () =>
              preparedProvider(
                (ctx, time) => {
                  if (backend === "webgl2" && fail && time === 1)
                    throw new Error("intentional draw failure");
                  ctx.fillStyle = "#bfe173";
                  ctx.fillRect(0, 0, 14, 14);
                },
                {
                  visualKey: (time) => String(time),
                  bounds: { left: 0, top: 0, right: 14, bottom: 14 },
                },
              ),
          },
        ],
      },
    );
  const gpu = make("webgl2"),
    reference = make("canvas2d");
  let checks = 0;
  const check = (frame: number) => {
    reference.renderFrame(frame);
    const actual = gpu.readPixels(),
      expected = reference.readPixels();
    assertFullGpuReadback(canvas, actual);
    if (actual.some((v, i) => Math.abs(v - expected[i]!) > 2))
      throw new Error(`Partial GPU redraw differs at ${frame}`);
    checks++;
    return actual;
  };
  try {
    gpu.renderFrame(0);
    const held = check(0),
      snapshot = held.slice();
    for (const frame of [1, 2, 3]) gpu.renderFrame(frame);
    check(3);
    if (held.some((v, i) => v !== snapshot[i]))
      throw new Error("Later redraw mutated prior readback");
    for (const frame of [5, 2, 4, 0]) {
      gpu.renderFrame(frame);
      check(frame);
    }
    fail = true;
    let failed = false;
    try {
      gpu.renderFrame(1);
    } catch (error) {
      if (
        !(error instanceof Error) ||
        error.message !== "intentional draw failure"
      )
        throw error;
      failed = true;
    }
    if (!failed) throw new Error("Expected failing provider to be drawn");
    gpu.renderFrame(0);
    check(0);
    fail = false;
    gpu.renderFrame(1);
    check(1);
    return checks;
  } finally {
    gpu.dispose();
    reference.dispose();
  }
}

export async function checkWebglPrimitiveRounding() {
  const { createCompositionPreview } = await import(
    "../../packages/renderer-core/src/composition/render/renderer.ts"
  );
  const colors = ["#e5e0d43d", "#46654066", "#ba74392a"];
  const composition: Composition = {
    schemaVersion: "composition-1",
    id: "primitive-rounding",
    width: 96,
    height: 64,
    fps: 30,
    frameCount: 1,
    background: "#f2ede3",
    assets: [],
    layers: Array.from({ length: 12 }, (_, index) => ({
      id: `overlap-${index}`,
      type: "solid" as const,
      size: [56, 36] as [number, number],
      color: colors[index % colors.length]!,
      transform: {
        anchor: [0, 0] as [number, number],
        position: [8, 8] as [number, number],
      },
    })),
  };
  const resources = { images: new Map(), fonts: new Map() };
  const canvas = document.createElement("canvas");
  const gpu = createCompositionPreview(canvas, composition, resources, {
    backend: "webgl2",
  });
  const reference = createCompositionPreview(
    document.createElement("canvas"),
    composition,
    resources,
  );
  try {
    gpu.renderFrame(0);
    reference.renderFrame(0);
    const actual = gpu.readPixels(),
      expected = reference.readPixels();
    assertFullGpuReadback(canvas, actual);
    let maxDelta = 0;
    for (let i = 0; i < actual.length; i++)
      maxDelta = Math.max(maxDelta, Math.abs(actual[i]! - expected[i]!));
    if (maxDelta > 1)
      throw new Error(`Overlapping primitive rounding differs by ${maxDelta}`);
    return maxDelta;
  } finally {
    gpu.dispose();
    reference.dispose();
  }
}

/** Legal layer scale can grow feather kernels beyond texture and shader limits. */
export async function checkWebglScaledFeather() {
  const { createCompositionPreview } = await import(
    "../../packages/renderer-core/src/composition/render/renderer.ts"
  );
  const { validateComposition } = await import(
    "../../packages/scene-contract/src/index.ts"
  );
  const { compareFrames } = await import(
    "../../packages/renderer-core/src/frame-tolerance.ts"
  );
  const results = [];
  for (const scale of [3, 10, 1000])
    for (const mode of ["add", "subtract"] as const) {
      const composition: Composition = {
        schemaVersion: "composition-1",
        id: "scaled-feather",
        width: 128,
        height: 128,
        fps: 30,
        frameCount: 2,
        assets: [],
        layers: [
          {
            id: "box",
            type: "solid",
            size: [16, 16],
            color: "#df573b",
            transform: { scale: [scale, scale] },
            masks: [
              {
                id: "feather",
                mode,
                feather: 1000,
                opacity: 0.7,
                path: {
                  vertices: [
                    [0, 0],
                    [16, 0],
                    [16, 16],
                    [0, 16],
                  ],
                  inTangents: [
                    [0, 0],
                    [0, 0],
                    [0, 0],
                    [0, 0],
                  ],
                  outTangents: [
                    [0, 0],
                    [0, 0],
                    [0, 0],
                    [0, 0],
                  ],
                  closed: true,
                },
              },
            ],
          },
        ],
      };
      if (!validateComposition(composition).ok)
        throw new Error("Invalid feather regression");
      const resources = { images: new Map(), fonts: new Map() };
      const reference = createCompositionPreview(
        document.createElement("canvas"),
        composition,
        resources,
      );
      const gpu = createCompositionPreview(
        document.createElement("canvas"),
        composition,
        resources,
        { backend: "webgl2" },
      );
      try {
        for (const frame of [1, 0, 1]) {
          reference.renderFrame(frame);
          gpu.renderFrame(frame);
          const metrics = compareFrames(
            reference.readPixels(),
            gpu.readPixels(),
            composition.width,
            composition.height,
          );
          results.push({
            id: `mask/scale-${scale}/${mode}/${frame}`,
            maxDelta: metrics.maxChannelDelta,
            psnr: metrics.psnr,
            passes: 1,
          });
        }
      } finally {
        reference.dispose();
        gpu.dispose();
      }
    }
  return results;
}
