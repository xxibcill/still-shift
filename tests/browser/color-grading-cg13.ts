/**
 * CG13a: `grade.midtone-detail`, the first grade operator that reads
 * neighbouring pixels, on both backends.
 *
 * - alone, at both ends of its `size` range, inside a run, twice in a run,
 *   under soft and refined keys and in a color-managed composition: Canvas
 *   equals the float64 reference on opaque pixels, WebGL2 is within one 8-bit
 *   code value, repeats are byte-identical;
 * - neutral settings change nothing; alpha keeps its bytes over a transparent
 *   background, alone and under a key;
 * - pixels outside a key stay byte-identical;
 * - a strong edge gets no halo, measured on rendered pixels;
 * - a transparent area counts as nothing, not as black, for its neighbours;
 * - at 4K, where the scratch budget is counted in frames, the operator renders
 *   under a refined key and under a matte key, and twice in a run;
 * - a 1080×1920 frame is timed with and without the operator, on WebGL2 and
 *   on Canvas, the CLI's default (recorded, not a bound).
 *
 *   pnpm test:browser:color-grading-cg13 [--json <file>]
 */
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import type * as Render from "../../packages/renderer-core/src/index.ts";
import type * as FloatGrade from "../../packages/renderer-core/src/composition/render/float-grade.ts";
import type * as Keys from "../../packages/renderer-core/src/composition/render/float-grade-keys.ts";
import type * as Science from "../../packages/color-science/src/index.ts";
import type * as Contract from "../../packages/scene-contract/src/index.ts";
import type { Composition } from "@still-shift/scene-contract";
import {
  loadCg0Stills,
  openColorGradingPage,
} from "../helpers/color-grading-browser.ts";

const stills = await loadCg0Stills([
  "chart-24",
  "skin-tones",
  "noisy-gradient",
  "alpha-patches",
]);

const { page, close } = await openColorGradingPage();
try {
  const result = await page.evaluate(
    async ({ stills }) => {
      const load = (path: string) => import(String(path));
      const m = (await load(
        "/packages/renderer-core/src/index.ts",
      )) as typeof Render;
      const fg = (await load(
        "/packages/renderer-core/src/composition/render/float-grade.ts",
      )) as typeof FloatGrade;
      const keys = (await load(
        "/packages/renderer-core/src/composition/render/float-grade-keys.ts",
      )) as typeof Keys;
      const cs = (await load(
        "/packages/color-science/src/index.ts",
      )) as typeof Science;
      const contract = (await load(
        "/packages/scene-contract/src/index.ts",
      )) as typeof Contract;
      type Still = (typeof stills)[number];
      type Effect = {
        effect: string;
        params?: Record<string, unknown>;
        inputs?: Record<string, string>;
      };
      type Backend = "canvas2d" | "webgl2";
      const DETAIL = "grade.midtone-detail";
      const withDefaults = (e: Effect) =>
        ({
          ...Object.fromEntries(
            Object.entries(
              contract.compositionEffectDefinition(e.effect)!.properties,
            ).map(([k, p]) => [k, p.default]),
          ),
          ...e.params,
        }) as Record<string, number>;
      const canvasOf = (still: Still) => {
        const canvas = document.createElement("canvas");
        canvas.width = still.width;
        canvas.height = still.height;
        const context = canvas.getContext("2d")!;
        const data = context.createImageData(still.width, still.height);
        data.data.set(still.rgba);
        context.putImageData(data, 0, 0);
        return canvas;
      };
      const open = (
        still: Still,
        effects: Effect[],
        backend: Backend,
        extra: object = {},
        source = canvasOf(still),
      ) =>
        m.createCompositionPreview(
          document.createElement("canvas"),
          {
            schemaVersion: "composition-1",
            id: "cg13",
            width: still.width,
            height: still.height,
            fps: 24,
            frameCount: 4,
            background: "#000000",
            assets: [
              {
                id: "still",
                type: "image",
                path: "still.png",
                sha256: `sha256:${"0".repeat(64)}`,
                width: still.width,
                height: still.height,
              },
            ],
            layers: [
              // A key's matte, hidden behind the image.
              ...(effects.some((e) => e.inputs)
                ? [
                    {
                      id: "under",
                      type: "solid",
                      color: "#ffffff",
                      size: [still.width, still.height],
                      transform: { anchor: [0, 0], position: [0, 0] },
                    },
                  ]
                : []),
              {
                id: "image",
                type: "image",
                sources: [{ asset: "still" }],
                size: [still.width, still.height],
                fit: "stretch",
                transform: { anchor: [0, 0], position: [0, 0] },
                effects: effects.map((e, i) => ({
                  id: `g${i}`,
                  effect: e.effect,
                  params: e.params ?? {},
                  ...(e.inputs ? { inputs: e.inputs } : {}),
                })),
              },
            ],
            ...extra,
          } as unknown as Composition,
          {
            images: new Map<string, CanvasImageSource>([["still", source]]),
            fonts: new Map(),
          },
          { backend, preserveAlpha: "background" in extra },
        );
      const render = (...args: Parameters<typeof open>) => {
        const preview = open(...args);
        try {
          preview.renderFrame(0);
          return new Uint8ClampedArray(preview.readPixels());
        } finally {
          preview.dispose();
        }
      };

      /**
       * The run in float64 from the color-science package, over black: its
       * pixels, and the last key's value per pixel. In a working space the run
       * is entered from encoded sRGB and left again.
       */
      const reference = (
        still: Still,
        effects: Effect[],
        space?: "acescct" | "acescg",
      ) => {
        const { width, height, rgba } = still;
        const n = width * height;
        const alpha = Uint8Array.from(
          { length: n },
          (_, i) => rgba[i * 4 + 3]!,
        );
        let value = new Float64Array(n * 3);
        for (let i = 0; i < n; i++)
          for (let c = 0; c < 3; c++)
            value[i * 3 + c] = alpha[i]
              ? Math.round((rgba[i * 4 + c]! * alpha[i]!) / 255) / alpha[i]!
              : 0;
        const each = (
          f: (v: [number, number, number], i: number) => readonly number[],
        ) => {
          const next = new Float64Array(value);
          for (let i = 0; i < n; i++)
            if (alpha[i])
              next.set(
                f([value[i * 3]!, value[i * 3 + 1]!, value[i * 3 + 2]!], i),
                i * 3,
              );
          value = next;
        };
        const convert = (from: string, to: string) => {
          const op = fg.conversionOp(from, to)!;
          each((v) => op.apply(v));
        };
        if (space) convert("srgb", cs.workingEncoding(space));
        let key: Float64Array | undefined,
          before = value;
        /** Mix what the key scopes over the values that entered it. */
        const closeKey = () => {
          if (!key) return;
          const [k, from] = [key, before];
          each((v, i) =>
            cs.mixKeyed(
              [from[i * 3]!, from[i * 3 + 1]!, from[i * 3 + 2]!],
              v,
              k[i]!,
            ),
          );
        };
        for (const [at, e] of effects.entries()) {
          const p = withDefaults(e);
          if (e.effect === "grade.key") {
            closeKey();
            before = value;
            key = keys.evaluateKey(
              keys.keySpec({
                id: `g${at}`,
                effect: e.effect,
                params: p,
              } as never),
              width,
              height,
              value,
              alpha,
              new Map(),
            );
            continue;
          }
          if (e.effect !== DETAIL) {
            const op = fg.floatGradeOp(e.effect as never, p as never);
            if (op) each((v) => op.apply(v));
            continue;
          }
          const settings = p as unknown as Science.MidtoneDetail;
          if (!settings.amount) continue;
          const base = cs.midtoneDetailBase(
            value,
            alpha,
            width,
            height,
            settings,
            keys.matteKernel(settings.size),
          );
          each((v, i) =>
            cs.applyMidtoneDetail(
              v,
              base.slope[i]!,
              base.intercept[i]!,
              settings,
            ),
          );
        }
        closeKey();
        if (space) convert(cs.workingEncoding(space), "srgb");
        const pixels = new Uint8ClampedArray(n * 4);
        for (let i = 0; i < n; i++) {
          for (let c = 0; c < 3; c++)
            pixels[i * 4 + c] = Math.round(
              (fg.quantizeGrade(value[i * 3 + c]!) * alpha[i]!) / 255,
            );
          pixels[i * 4 + 3] = 255;
        }
        return { pixels, key };
      };
      const compare = (
        a: ArrayLike<number>,
        b: ArrayLike<number>,
        include: (pixel: number) => boolean = () => true,
      ) => {
        let max = 0,
          differing = 0;
        for (let i = 0; i < a.length; i++) {
          if (!include(i >> 2)) continue;
          const d = Math.abs(a[i]! - b[i]!);
          max = Math.max(max, d);
          if (d) differing++;
        }
        return { max, differing };
      };

      const detail = (params: Record<string, unknown>): Effect => ({
        effect: DETAIL,
        params,
      });
      const primary = (params: Record<string, unknown>): Effect => ({
        effect: "grade.primary",
        params,
      });
      const cases: Record<string, Effect[]> = {
        default: [detail({ amount: 1 })],
        strongest: [detail({ amount: 2, size: 12, edge: 0.2 })],
        smooth: [detail({ amount: -1, size: 3, edge: 0.1 })],
        smallest: [detail({ amount: 1.5, size: 1, edge: 0.01 })],
        largest: [detail({ amount: 2, size: 32, edge: 0.2 })],
        run: [
          primary({ gainMaster: 1.6, contrast: 1.2 }),
          detail({ amount: 1.2, size: 4 }),
          primary({ gainMaster: 0.7, saturation: 1.3 }),
        ],
        twice: [
          detail({ amount: 0.8, size: 2 }),
          detail({ amount: 0.6, size: 9, edge: 0.12 }),
        ],
      };
      /** Both backends against the reference, on one still. */
      const parityCell = (
        still: Still,
        effects: Effect[],
        space?: "acescct" | "acescg",
      ) => {
        const extra = space
          ? { colorManagement: { workingSpace: space } }
          : undefined;
        const { pixels: want, key } = reference(still, effects, space);
        const canvas = render(still, effects, "canvas2d", extra),
          gpu = render(still, effects, "webgl2", extra),
          again = render(still, effects, "webgl2", extra),
          plain = render(still, [], "webgl2", extra);
        const opaque = (i: number) => still.rgba[i * 4 + 3] === 255;
        return {
          canvas: compare(canvas, want, opaque),
          canvasAll: compare(canvas, want).max,
          webgl: compare(gpu, want),
          repeat: compare(gpu, again).max,
          changed: compare(gpu, plain).differing,
          // Channels changed where the last key selects only partly.
          partlyKeyed: key
            ? compare(gpu, plain, (i) => key[i]! > 0 && key[i]! < 1).differing
            : 0,
        };
      };
      const parity: Record<string, object> = {};
      for (const [name, effects] of Object.entries(cases))
        for (const still of stills)
          parity[`${name}/${still.id}`] = parityCell(still, effects);

      // Under keys that select partly: the documented key that holds skin, and
      // a soft luma key after another operator. Both refine their matte, so the
      // run binds it beside the operator's planes.
      const skinHeld: Effect = {
        effect: "grade.key",
        params: {
          qualifier: 1,
          hueCenter: 25,
          hueWidth: 10,
          hueSoftness: 12,
          saturationMin: 0.18,
          saturationSoftness: 0.08,
          blur: 3,
          invert: 1,
        },
      };
      const softLuma: Effect = {
        effect: "grade.key",
        params: {
          qualifier: 3,
          luminanceMin: 0.4,
          luminanceSoftness: 0.3,
          blur: 2,
        },
      };
      const still = (id: string) => stills.find((s) => s.id === id)!;
      const lumaRun = [
        primary({ contrast: 1.1 }),
        softLuma,
        detail({ amount: 2, edge: 0.2 }),
        primary({ gainMaster: 0.95 }),
      ];
      const softKeys = {
        "skin held/skin-tones": parityCell(still("skin-tones"), [
          skinHeld,
          detail({ amount: 2, edge: 0.2 }),
        ]),
        "soft luma/skin-tones": parityCell(still("skin-tones"), lumaRun),
        "soft luma/noisy-gradient": parityCell(
          still("noisy-gradient"),
          lumaRun,
        ),
      };

      // Neutral settings are the identity, on both backends.
      const neutral = Object.fromEntries(
        (["canvas2d", "webgl2"] as const).map((backend) => [
          backend,
          Math.max(
            ...stills.map(
              (still) =>
                compare(
                  render(still, [detail({ size: 20, edge: 0.3 })], backend),
                  render(still, [], backend),
                ).max,
            ),
          ),
        ]),
      );

      // Coverage: over a transparent background the frame keeps the source's
      // alpha, byte for byte, alone and under a key.
      const patches = stills.find((s) => s.id === "alpha-patches")!;
      const coverage = Object.fromEntries(
        (["canvas2d", "webgl2"] as const).map((backend) => [
          backend,
          [
            [detail({ amount: 2 })],
            [
              { effect: "grade.key", params: { qualifier: 3, blur: 2 } },
              detail({ amount: 2 }),
            ],
          ].map((effects) => {
            const pixels = render(patches, effects, backend, {
              background: "#00000000",
            });
            let differing = 0;
            for (let at = 3; at < pixels.length; at += 4)
              if (pixels[at] !== patches.rgba[at]) differing++;
            return differing;
          }),
        ]),
      );
      const partial = patches.rgba.filter(
        (a, at) => at % 4 === 3 && a > 0 && a < 255,
      ).length;

      // Color-managed: the detail is measured in the working space.
      const managed = Object.fromEntries(
        (["acescct", "acescg"] as const).flatMap((space) =>
          Object.entries({
            alone: [detail({ amount: 1 })],
            "skin held": [skinHeld, detail({ amount: 1 })],
          }).map(([name, effects]) => [
            `${space}/${name}`,
            parityCell(stills[1]!, effects, space),
          ]),
        ),
      );

      // Under a key: pixels it does not select keep their bytes; where it
      // selects fully, the result is the unkeyed one (the neighbourhood is
      // read from the whole input).
      const noisy = stills.find((s) => s.id === "noisy-gradient")!;
      const luma = (pixels: ArrayLike<number>, i: number) =>
        cs.detailLuma([
          pixels[i * 4]! / 255,
          pixels[i * 4 + 1]! / 255,
          pixels[i * 4 + 2]! / 255,
        ]);
      const lumas = Array.from({ length: noisy.width * noisy.height }, (_, i) =>
        luma(noisy.rgba, i),
      ).sort((a, b) => a - b);
      const middle = lumas[lumas.length >> 1]!;
      const half: Effect = {
        effect: "grade.key",
        params: { qualifier: 3, luminanceMin: middle },
      };
      const keyed = Object.fromEntries(
        (["canvas2d", "webgl2"] as const).map((backend) => {
          const source = render(noisy, [], backend),
            full = render(noisy, [detail({ amount: 1 })], backend),
            scoped = render(noisy, [half, detail({ amount: 1 })], backend);
          // Pixels at the threshold itself are left to the parity checks.
          const inside = (i: number) => luma(source, i) > middle + 1e-4,
            outside = (i: number) => luma(source, i) < middle - 1e-4;
          let selected = 0;
          for (let i = 0; i < source.length / 4; i++) if (inside(i)) selected++;
          return [
            backend,
            {
              outside: compare(scoped, source, outside).max,
              inside: compare(scoped, full, inside).max,
              selected: selected / (source.length / 4),
            },
          ];
        }),
      );

      // A 0.25/0.75 step, rendered: the largest change is the halo.
      const synthetic = (
        id: string,
        width: number,
        height: number,
        pixel: (x: number, y: number) => number[],
      ): Still => ({
        id,
        width,
        height,
        rgba: Array.from({ length: width * height }, (_, i) =>
          pixel(i % width, Math.floor(i / width)),
        ).flat(),
      });
      const step = synthetic("step", 160, 32, (x) =>
        x < 80 ? [64, 64, 64, 255] : [191, 191, 191, 255],
      );
      const halo = compare(
        render(step, [detail({ amount: 1 })], "webgl2"),
        render(step, [], "webgl2"),
      ).max;

      // Texture beside a hole, against the reference, which skips transparent
      // pixels. (Two hidden colors cannot be compared here: a canvas source is
      // premultiplied, so it holds none. The unit tests do that.)
      const holed = synthetic("holed", 96, 48, (x, y) =>
        x > 40 && x < 60
          ? [0, 0, 0, 0]
          : [...new Array<number>(3).fill(130 + ((x * 7 + y * 5) % 23)), 255],
      );
      const throughHole = [detail({ amount: 2, edge: 0.2 })];
      const holes = Object.fromEntries(
        (["canvas2d", "webgl2"] as const).map((backend) => [
          backend,
          compare(
            render(holed, throughHole, backend),
            reference(holed, throughHole).pixels,
          ).max,
        ]),
      );

      // Cost of one 1080×1920 frame (median of three, after a warm-up). A
      // setting is animated, so no frame is served from the last one.
      const moving = (from: number, to: number) => ({
        keys: [
          { frame: 0, value: from, easing: "linear" },
          { frame: 3, value: to, easing: "linear" },
        ],
      });
      const portrait = synthetic("portrait", 1080, 1920, (x, y) => [
        120 + ((x * 13 + y * 7) % 50),
        130 + ((x * 5 + y * 11) % 40),
        110 + ((x * 3 + y * 17) % 30),
        255,
      ]);
      const plainRun = [primary({ contrast: moving(1.1, 1.2) })],
        defaultSize = [detail({ amount: moving(1, 1.1) })];
      const median = (
        effects: Effect[],
        backend: Backend,
        frames: readonly number[],
      ) => {
        const preview = open(portrait, effects, backend);
        try {
          const times = frames.map((frame) => {
            const start = performance.now();
            preview.renderFrame(frame);
            preview.readPixels();
            return performance.now() - start;
          });
          const warm = times.slice(1).sort((a, b) => a - b);
          return Math.round(warm[warm.length >> 1]!);
        } finally {
          preview.dispose();
        }
      };
      const timing = {
        ...Object.fromEntries(
          Object.entries({
            primary: plainRun,
            "size 3": [detail({ amount: moving(1, 1.1), size: 3 })],
            "size 6": defaultSize,
            "size 12": [detail({ amount: moving(1, 1.1), size: 12 })],
          }).map(([name, effects]) => [
            name,
            median(effects, "webgl2", [0, 1, 2, 3]),
          ]),
        ),
        // Seconds per frame, so one warm frame only.
        "canvas primary": median(plainRun, "canvas2d", [0, 1]),
        "canvas size 6": median(defaultSize, "canvas2d", [0, 1]),
      };

      // 4K: past 32 megapixels the scratch budget is a number of frames, and
      // DCI 4K leaves nothing over for a curve table. Only that it renders is
      // checked here; the pixels are the parity cells' business.
      const skin: Effect = {
        effect: "grade.key",
        params: { qualifier: 1, hueCenter: 25, hueWidth: 10, blur: 3 },
      };
      const curves: Effect = {
        effect: "grade.curves",
        params: {
          master: [
            [0, 0],
            [0.5, 0.55],
            [1, 1],
          ],
        },
      };
      const matte: Effect = {
        effect: "grade.key",
        params: { matteMode: 1 },
        inputs: { matte: "under" },
      };
      const large = document.createElement("canvas");
      large.width = 4096;
      large.height = 2160;
      const paint = large.getContext("2d")!;
      paint.fillStyle = "#909090";
      paint.fillRect(0, 0, large.width, large.height);
      paint.fillStyle = "#a08070";
      for (let x = 0; x < large.width; x += 8)
        paint.fillRect(x, 0, 4, large.height);
      const at4k = Object.fromEntries(
        Object.entries({
          "refined key": [skin, detail({ amount: 0.5, size: 1 })],
          "matte key": [matte, detail({ amount: 0.5, size: 1 })],
          "curves, two details": [
            curves,
            detail({ amount: 0.5, size: 1 }),
            detail({ amount: 0.5, size: 2 }),
          ],
        }).map(([name, effects]) => {
          const preview = open(
            { id: "large", width: 4096, height: 2160, rgba: [] },
            effects,
            "webgl2",
            {},
            large,
          );
          try {
            preview.renderFrame(0);
            return [name, "ok"];
          } catch (error) {
            return [name, String(error)];
          } finally {
            preview.dispose();
          }
        }),
      );
      return {
        parity,
        softKeys,
        neutral,
        coverage,
        partial,
        managed,
        keyed,
        halo,
        holes,
        at4k,
        timing,
      };
    },
    { stills },
  );

  const at = process.argv.indexOf("--json");
  if (at > 0)
    await writeFile(
      process.argv[at + 1]!,
      `${JSON.stringify(result, null, 2)}\n`,
    );
  else console.log(JSON.stringify(result, null, 1));

  type Cell = {
    canvas: { max: number };
    canvasAll: number;
    webgl: { max: number };
    repeat: number;
    changed: number;
    partlyKeyed: number;
  };
  const softKeys = result.softKeys as Record<string, Cell>,
    managed = result.managed as Record<string, Cell>;
  for (const [name, cell] of Object.entries({
    ...(result.parity as Record<string, Cell>),
    ...softKeys,
    ...managed,
  })) {
    assert.equal(cell.canvas.max, 0, `${name}: Canvas is the reference`);
    assert.ok(cell.canvasAll <= 1, `${name}: Canvas, translucent pixels`);
    assert.ok(cell.webgl.max <= 1, `${name}: WebGL2 within one code`);
    assert.equal(cell.repeat, 0, `${name}: WebGL2 repeats`);
    assert.ok(cell.changed > 0, `${name}: the operator does something`);
  }
  for (const [name, cell] of Object.entries(softKeys))
    assert.ok(cell.partlyKeyed > 0, `${name}: changes partly keyed pixels`);
  assert.deepEqual(result.neutral, { canvas2d: 0, webgl2: 0 });
  assert.ok(result.partial > 0, "the still has translucent pixels");
  assert.deepEqual(result.coverage, { canvas2d: [0, 0], webgl2: [0, 0] });
  for (const [backend, cell] of Object.entries(
    result.keyed as Record<
      string,
      { outside: number; inside: number; selected: number }
    >,
  )) {
    assert.equal(cell.outside, 0, `${backend}: outside the key`);
    assert.equal(cell.inside, 0, `${backend}: inside the key`);
    assert.ok(cell.selected > 0.1 && cell.selected < 0.9, `${backend}: split`);
  }
  assert.ok(result.halo > 0 && result.halo <= 8, `halo ${result.halo} codes`);
  assert.deepEqual(result.at4k, {
    "refined key": "ok",
    "matte key": "ok",
    "curves, two details": "ok",
  });
  assert.equal(result.holes.canvas2d, 0, "Canvas beside a hole");
  assert.ok(result.holes.webgl2! <= 1, "WebGL2 beside a hole");
  console.log("color-grading-cg13: ok");
} finally {
  await close();
}
