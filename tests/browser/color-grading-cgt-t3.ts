/**
 * CGT T3: `grade.chroma` on Canvas and WebGL2 against the float64 reference.
 *
 * Checks (docs/color-grading-engine-plan.md, T3):
 * - Canvas equals the reference; WebGL2 is within one 8-bit code value (owner
 *   decision 3); repeated WebGL2 renders are byte-identical; a neutral effect
 *   leaves pixels unchanged. On the CG0 stills and a field of 65,536 seeded
 *   colors (a third on the gamut's faces, where chroma is held back), in the
 *   legacy and every color-managed working space, alone, in a run and keyed;
 * - rendered hue and saturation sweeps keep OKLab lightness within 0.004 and
 *   hue (as a distance) within 0.006 where the gamut held nothing back;
 * - layer kinds, animated controls and seeks keep backend parity within 1.
 *
 *   pnpm test:browser:color-grading-cgt-t3
 */
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createServer } from "vite";
import { launchRenderBrowser } from "@still-shift/execution-runtime";
import { encodedToOklab } from "@still-shift/color-science";
import type { Composition } from "@still-shift/scene-contract";
import { decodeCompositionRgbaPng } from "../../packages/animation-engine/src/composition-media-color.ts";
import { floatGradeOp } from "../../packages/renderer-core/src/composition/render/float-grade.ts";
import type * as Contract from "../../packages/scene-contract/src/index.ts";
import type * as FloatGrade from "../../packages/renderer-core/src/composition/render/float-grade.ts";
import type * as Render from "../../packages/renderer-core/src/index.ts";
import type * as ColorReference from "../helpers/composition-color-effect-reference.ts";

const root = resolve(import.meta.dirname, "../..");
type Still = { id: string; width: number; height: number; rgba: number[] };
type Effect = { effect: string; params: Record<string, number> };

/** 65,536 seeded opaque colors; every third has a channel at 0 or 255. */
function colorField(): Still {
  let seed = 20261224;
  const next = (n: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  const rgba: number[] = [];
  for (let i = 0; i < 65536; i++) {
    const color = [next(256), next(256), next(256)];
    if (i % 3 === 0) color[next(3)] = next(2) * 255;
    rgba.push(...color, 255);
  }
  return { id: "color-field", width: 256, height: 256, rgba };
}
const stills: Still[] = [
  ...(await Promise.all(
    [
      "gray-ramp-256",
      "chart-24",
      "hue-sweep",
      "saturation-sweep",
      "skin-tones",
      "noisy-gradient",
      "alpha-patches",
    ].map(async (id) => {
      const { width, height, rgba } = decodeCompositionRgbaPng(
        await readFile(
          join(root, `benchmarks/fixtures/color/cg0/stills/${id}.png`),
        ),
      );
      return { id, width, height, rgba: [...rgba] };
    }),
  )),
  colorField(),
];

const chroma = (gain: number, boost = 0): Effect => ({
  effect: "grade.chroma",
  params: { gain, boost },
});
const SWEEP = chroma(1.2);
const CASES: Record<string, Effect[]> = {
  "gain-up": [SWEEP],
  "gain-down": [chroma(0.6)],
  grey: [chroma(0)],
  "boost-up": [chroma(1, 0.5)],
  "boost-down": [chroma(1, -0.7)],
  "contract-bound": [chroma(4, 1)],
  run: [
    { effect: "grade.primary", params: { gainMaster: 1.6, contrast: 1.2 } },
    chroma(1.3, 0.2),
    { effect: "grade.cdl", params: { slopeR: 0.8, slopeG: 0.8, slopeB: 0.8 } },
  ],
  keyed: [
    {
      effect: "grade.key",
      params: { qualifier: 1, hueCenter: 25, hueWidth: 60, hueSoftness: 30 },
    },
    chroma(1.4, 0.3),
  ],
  neutral: [chroma(1)],
};
const SPACES = ["legacy-srgb", "acescct", "acescg", "linear-bt709"] as const;

const server = await createServer({
  root,
  configFile: false,
  logLevel: "error",
  server: { host: "127.0.0.1", port: 0 },
});
await server.listen();
const browser = await launchRenderBrowser();
try {
  const openPage = async () => {
    // Its own context, so its own renderer process.
    const page = await (await browser.newContext()).newPage();
    await page.addInitScript("window.__name = (fn) => fn;");
    await page.goto(server.resolvedUrls!.local[0]!);
    return page;
  };
  const measureSpace = async (space: (typeof SPACES)[number]) =>
    (await openPage()).evaluate(
      async ({ stills, cases, space }) => {
        const m = (await import(
          String("/packages/renderer-core/src/index.ts")
        )) as typeof Render;
        const fg = (await import(
          String(
            "/packages/renderer-core/src/composition/render/float-grade.ts",
          )
        )) as typeof FloatGrade;
        const contract = (await import(
          String("/packages/scene-contract/src/index.ts")
        )) as typeof Contract;
        // The effect is pointwise, so one frame holds every still, stacked.
        const sheet = document.createElement("canvas");
        sheet.width = Math.max(...stills.map((still) => still.width));
        sheet.height = stills.reduce((sum, still) => sum + still.height, 0);
        const tops = new Map<string, number>();
        let top = 0;
        for (const still of stills) {
          const data = new ImageData(still.width, still.height);
          data.data.set(still.rgba);
          sheet.getContext("2d")!.putImageData(data, 0, top);
          tops.set(still.id, top);
          top += still.height;
        }
        const render = (
          effects: (typeof cases)[string],
          backend: "canvas2d" | "webgl2",
        ) => {
          const composition: Composition = {
            schemaVersion: "composition-1",
            id: "cgt-t3",
            width: sheet.width,
            height: sheet.height,
            fps: 24,
            frameCount: 1,
            background: "#000000",
            ...(space === "legacy-srgb"
              ? {}
              : { colorManagement: { workingSpace: space } }),
            assets: [
              {
                id: "still",
                type: "image",
                path: "still.png",
                sha256: `sha256:${"0".repeat(64)}`,
                width: sheet.width,
                height: sheet.height,
              },
            ],
            layers: [
              {
                id: "image",
                type: "image",
                sources: [{ asset: "still" }],
                size: [sheet.width, sheet.height],
                fit: "stretch",
                transform: { anchor: [0, 0] },
                effects: effects.map((e, i) => ({
                  id: `g${i}`,
                  effect: e.effect,
                  params: e.params,
                })),
              },
            ],
          };
          const preview = m.createCompositionPreview(
            document.createElement("canvas"),
            composition,
            {
              images: new Map<string, CanvasImageSource>([["still", sheet]]),
              fonts: new Map(),
            },
            { backend },
          );
          try {
            preview.renderFrame(0);
            return new Uint8ClampedArray(preview.readPixels());
          } finally {
            preview.dispose();
          }
        };
        /** One still's pixels, cut from a rendered sheet. */
        const cut = (
          pixels: Uint8ClampedArray,
          still: (typeof stills)[number],
        ) => {
          const out = new Uint8ClampedArray(still.width * still.height * 4);
          for (let y = 0; y < still.height; y++) {
            const from = (tops.get(still.id)! + y) * sheet.width * 4;
            out.set(
              pixels.subarray(from, from + still.width * 4),
              y * still.width * 4,
            );
          }
          return out;
        };
        const difference = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
          let max = 0,
            channels = 0;
          a.forEach((v, i) => {
            const d = Math.abs(v - b[i]!);
            if (d) channels++;
            max = Math.max(max, d);
          });
          return { max, channels };
        };
        const members = (effects: (typeof cases)[string]) =>
          effects.map((e, i) => ({
            id: `g${i}`,
            effect: e.effect,
            params: {
              ...Object.fromEntries(
                Object.entries(
                  contract.compositionEffectDefinition(e.effect)!.properties,
                ).map(([name, property]) => [name, property.default as number]),
              ),
              ...e.params,
            },
            ...(space === "legacy-srgb" ? {} : { workingSpace: space }),
          }));

        const parity = [];
        const sweeps: Record<string, number[]> = {};
        for (const [label, effects] of Object.entries(cases)) {
          const sheets = {
            canvas: render(effects, "canvas2d"),
            webgl: render(effects, "webgl2"),
            again: render(effects, "webgl2"),
          };
          const plain =
            label === "neutral"
              ? { canvas: render([], "canvas2d"), webgl: render([], "webgl2") }
              : undefined;
          for (const still of stills) {
            const canvas = cut(sheets.canvas, still);
            const webgl = cut(sheets.webgl, still);
            const again = cut(sheets.again, still);
            const row: Record<string, unknown> = {
              space,
              case: label,
              still: still.id,
              backends: difference(canvas, webgl),
              repeatIdentical: difference(webgl, again).max === 0,
            };
            if (plain)
              row.identity =
                difference(canvas, cut(plain.canvas, still)).max === 0 &&
                difference(webgl, cut(plain.webgl, still)).max === 0;
            const segments = fg.floatGradeSegments(members(effects));
            // The keyed case is held to the other backend; the rest to the
            // float64 reference, on opaque pixels.
            if (segments.length && !segments.some((s) => s.key)) {
              const ops = segments.flatMap((s) => fg.pointwiseOps(s.ops));
              const want = canvas.slice();
              for (let at = 0; at < want.length; at += 4)
                if (still.rgba[at + 3] === 255)
                  want.set(
                    fg.floatGradeBytes(ops, [
                      still.rgba[at]! / 255,
                      still.rgba[at + 1]! / 255,
                      still.rgba[at + 2]! / 255,
                    ]),
                    at,
                  );
              row.canvas = difference(canvas, want).max;
              // Semi-transparent pixels carry Canvas's bytes in `want`.
              row.webgl = difference(webgl, want);
            }
            parity.push(row);
            if (
              space === "legacy-srgb" &&
              label === "gain-up" &&
              still.id.endsWith("-sweep")
            )
              sweeps[still.id] = [...webgl];
          }
        }
        return { parity, sweeps };
      },
      { stills, cases: CASES, space },
    );
  const measureKinds = async () =>
    (await openPage()).evaluate(async () => {
      const reference = (await import(
        String("/tests/helpers/composition-color-effect-reference.ts")
      )) as typeof ColorReference;
      const { cases, frames, rows } =
        await reference.checkNativeEffectRendering({
          "grade.chroma": [
            {},
            { gain: 1.4, boost: 0.4 },
            {
              gain: {
                keys: [
                  { frame: 0, value: 0.3 },
                  { frame: 11, value: 2 },
                ],
              },
              boost: -0.2,
            },
          ],
        });
      return {
        cases,
        frames,
        maxDelta: Math.max(...rows.map((r) => r.maxDelta)),
      };
    });
  // One page per working space, side by side; every page renders its own rows.
  const [kinds, ...bySpace] = await Promise.all([
    measureKinds(),
    ...SPACES.map(measureSpace),
  ]);
  const result = {
    parity: bySpace.flatMap((r) => r.parity),
    sweeps: Object.assign({}, ...bySpace.map((r) => r.sweeps)) as Record<
      string,
      number[]
    >,
    kinds,
  };

  type Row = {
    space: string;
    case: string;
    still: string;
    backends: { max: number; channels: number };
    repeatIdentical: boolean;
    identity?: boolean;
    canvas?: number;
    webgl?: { max: number; channels: number };
  };
  const rows = result.parity as unknown as Row[];
  const failing = (test: (row: Row) => boolean) =>
    rows
      .filter(test)
      .map((r) => `${r.space}/${r.case}/${r.still} ${JSON.stringify(r)}`);

  const op = floatGradeOp("grade.chroma", SWEEP.params)!;
  const sweeps = Object.entries(result.sweeps).map(([id, pixels]) => {
    const { rgba } = stills.find((still) => still.id === id)!;
    const drift = { still: id, pixels: 0, reduced: 0, lightness: 0, hue: 0 };
    for (let at = 0; at < rgba.length; at += 4) {
      const unit = (bytes: readonly number[]) =>
        [bytes[at]! / 255, bytes[at + 1]! / 255, bytes[at + 2]! / 255] as const;
      if (op.gamutReduced!(unit(rgba))) {
        drift.reduced++;
        continue;
      }
      drift.pixels++;
      const [l0, a0, b0] = encodedToOklab(unit(rgba)),
        [l1, a1, b1] = encodedToOklab(unit(pixels));
      const product = Math.hypot(a0, b0) * Math.hypot(a1, b1);
      drift.lightness = Math.max(drift.lightness, Math.abs(l1 - l0));
      // ΔH² = 2 (C₀C₁ − a·b)
      drift.hue = Math.max(
        drift.hue,
        Math.sqrt(Math.max(0, 2 * (product - a0 * a1 - b0 * b1))),
      );
    }
    return drift;
  });

  const proof = join(root, "benchmarks/results/color-grading-cgt-t3");
  await mkdir(proof, { recursive: true });
  await writeFile(
    join(proof, "grade-chroma.json"),
    JSON.stringify({ parity: rows, sweeps, kinds: result.kinds }, null, 2) +
      "\n",
  );
  const measured = rows.filter((r) => r.webgl);
  console.log(
    "CGT T3 grade.chroma:",
    JSON.stringify({
      rows: rows.length,
      againstReference: measured.length,
      canvasMax: Math.max(...measured.map((r) => r.canvas!)),
      webglMax: Math.max(...measured.map((r) => r.webgl!.max)),
      webglChannelsAtOne: measured.reduce((n, r) => n + r.webgl!.channels, 0),
      keyedBackendMax: Math.max(
        ...rows.filter((r) => r.case === "keyed").map((r) => r.backends.max),
      ),
      sweeps,
      kinds: result.kinds,
    }),
  );

  assert.deepEqual(
    failing((r) => (r.canvas ?? 0) !== 0),
    [],
    "Canvas equals the float64 reference",
  );
  assert.deepEqual(
    failing((r) => (r.webgl?.max ?? 0) > 1 || r.backends.max > 1),
    [],
    "WebGL2 within one code value",
  );
  assert.deepEqual(
    failing((r) => !r.repeatIdentical),
    [],
    "repeated WebGL2 renders are byte-identical",
  );
  assert.deepEqual(
    failing((r) => r.case === "neutral" && !r.identity),
    [],
    "a neutral grade.chroma leaves pixels unchanged",
  );
  assert.equal(sweeps.length, 2);
  for (const sweep of sweeps) {
    assert.ok(sweep.pixels > 0 && sweep.reduced > 0, sweep.still);
    assert.ok(sweep.lightness <= 0.004, `${sweep.still} lightness`);
    assert.ok(sweep.hue <= 0.006, `${sweep.still} hue`);
  }
  assert.ok(
    result.kinds.maxDelta <= 1,
    `layer kinds and seeks: ${result.kinds.maxDelta}`,
  );
} finally {
  await browser.close();
  await server.close();
}
