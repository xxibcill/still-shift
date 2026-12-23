/**
 * CGT T3 measurements, float64 and 8-bit, on the CG0 stills:
 *
 * - `sweepDrift`: how far `grade.chroma` moves OKLab lightness and hue on the
 *   hue and saturation sweeps, for pixels the gamut did not limit;
 * - `primaryComparison`: the hue and lightness that `grade.primary` and
 *   `grade.chroma` move on the chart and skin patches for one chroma change;
 * - `gamutEdgeStep`: how far apart one code of green puts neighbouring blues,
 *   where the gamut edge runs along the hue line;
 * - `bakeError`: a baked `.cube` against the operator.
 *
 *   pnpm color:cgt-t3-report
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  encodedToOklab,
  evaluateGradeChroma,
  gradeChromaControls,
  parseCubeLut,
  pixelCoordinates,
  sampleLut,
  type GradeChroma,
  type Rgb,
} from "@still-shift/color-science";
import { compositionEffectDefinition } from "@still-shift/scene-contract";
import { bakeGradeOps } from "../../packages/animation-engine/src/composition-grade-interchange.ts";
import { decodeCompositionRgbaPng } from "../../packages/animation-engine/src/composition-media-color.ts";
import {
  floatGradeOp,
  quantizeGrade,
} from "../../packages/renderer-core/src/composition/render/float-grade.ts";

const STILLS = resolve(
  import.meta.dirname,
  "../../benchmarks/fixtures/color/cg0/stills",
);

/** The still's distinct opaque colors, encoded 0–1. */
function stillColors(id: string): Rgb[] {
  const { rgba } = decodeCompositionRgbaPng(
    readFileSync(join(STILLS, `${id}.png`)),
  );
  const colors = new Map<number, Rgb>();
  for (let i = 0; i < rgba.length; i += 4)
    colors.set((rgba[i]! << 16) | (rgba[i + 1]! << 8) | rgba[i + 2]!, [
      rgba[i]! / 255,
      rgba[i + 1]! / 255,
      rgba[i + 2]! / 255,
    ]);
  return [...colors.values()];
}

const bytesOf = (v: Rgb) =>
  v.map((c) => quantizeGrade(c) / 255) as unknown as Rgb;
const chromaOf = ([, a, b]: Rgb) => Math.hypot(a, b);
const hueOf = ([, a, b]: Rgb) => (Math.atan2(b, a) * 180) / Math.PI;
/** Signed hue change in degrees, −180 to 180. */
const hueTurn = (from: Rgb, to: Rgb) =>
  ((hueOf(to) - hueOf(from) + 540) % 360) - 180;
/** ΔH: the hue change as an OKLab distance, so greys do not swing it. */
const hueDistance = (from: Rgb, to: Rgb) =>
  2 *
  Math.sqrt(chromaOf(from) * chromaOf(to)) *
  Math.abs(Math.sin((hueTurn(from, to) * Math.PI) / 360));

// --- Lightness and hue on the sweeps ----------------------------------------------

export const SWEEP_SETTINGS: readonly GradeChroma[] = [
  { gain: 0.6, boost: 0 },
  { gain: 1.2, boost: 0 },
  { gain: 1.5, boost: 0 },
  { gain: 1, boost: 0.5 },
  { gain: 1, boost: -0.5 },
];

export function sweepDrift() {
  return ["hue-sweep", "saturation-sweep"].flatMap((still) => {
    const colors = stillColors(still);
    return SWEEP_SETTINGS.map((settings) => {
      const controls = gradeChromaControls(settings);
      const row = {
        still,
        ...settings,
        colors: colors.length,
        gamutReduced: 0,
        float: { lightness: 0, hue: 0 },
        rendered: { lightness: 0, hue: 0 },
      };
      for (const color of colors) {
        const { value, reduced } = evaluateGradeChroma(color, controls);
        if (reduced) {
          row.gamutReduced++;
          continue;
        }
        const from = encodedToOklab(color);
        for (const [drift, to] of [
          [row.float, encodedToOklab(value)],
          [row.rendered, encodedToOklab(bytesOf(value))],
        ] as const) {
          drift.lightness = Math.max(
            drift.lightness,
            Math.abs(to[0] - from[0]),
          );
          drift.hue = Math.max(drift.hue, hueDistance(from, to));
        }
      }
      return row;
    });
  });
}

// --- The same chroma change with grade.primary --------------------------------------

export const PRIMARY_CHANGES = [
  { saturation: 1.3 },
  { saturation: 0.7 },
  { colorBoost: 0.5 },
] as const;
/** Below this OKLCh chroma a patch is grey and has no hue to compare. */
const GREY_CHROMA = 0.01;

const primaryOp = (params: Record<string, number>) =>
  floatGradeOp("grade.primary", {
    ...Object.fromEntries(
      Object.entries(
        compositionEffectDefinition("grade.primary")!.properties,
      ).map(([name, property]) => [name, property.default as number]),
    ),
    ...params,
  })!;

type Move = {
  hueDegrees: number;
  hue: number;
  /** The same in CIELAB, a space `grade.chroma` does not hold by design. */
  labHueDegrees: number;
  oklabL: number;
  labL: number;
};
const moveOf = (from: Rgb, to: Rgb): Move => {
  const a = encodedToOklab(from),
    b = encodedToOklab(to);
  const labA = pixelCoordinates(from).lab,
    labB = pixelCoordinates(to).lab;
  return {
    hueDegrees: Math.abs(hueTurn(a, b)),
    hue: hueDistance(a, b),
    labHueDegrees: Math.abs(hueTurn(labA, labB)),
    oklabL: Math.abs(b[0] - a[0]),
    labL: Math.abs(labB[0] - labA[0]),
  };
};
const summary = (moves: readonly Move[]) =>
  Object.fromEntries(
    (["hueDegrees", "hue", "labHueDegrees", "oklabL", "labL"] as const).map(
      (key) => {
        const values = moves.map((move) => move[key]);
        return [
          key,
          {
            mean: values.reduce((sum, v) => sum + v, 0) / values.length,
            max: Math.max(...values),
          },
        ];
      },
    ),
  ) as Record<keyof Move, { mean: number; max: number }>;

/**
 * Each patch is given by `grade.chroma` exactly the OKLCh chroma that
 * `grade.primary` gives it, so what differs is hue and lightness. Unclamped
 * float values; patches either operator would push outside BT.709 are left
 * out and counted.
 */
export function primaryComparison() {
  return ["chart-24", "skin-tones"].flatMap((still) => {
    const colors = stillColors(still).filter(
      (color) => chromaOf(encodedToOklab(color)) >= GREY_CHROMA,
    );
    return PRIMARY_CHANGES.map((change) => {
      const primary = primaryOp(change);
      const moves = { primary: [] as Move[], chroma: [] as Move[] };
      const ratios: number[] = [];
      let outsideGamut = 0;
      for (const color of colors) {
        const graded = primary.apply(color);
        const ratio =
          chromaOf(encodedToOklab(graded)) / chromaOf(encodedToOklab(color));
        const { value, reduced } = evaluateGradeChroma(
          color,
          gradeChromaControls({ gain: ratio, boost: 0 }),
        );
        if (reduced || graded.some((c) => c < 0 || c > 1)) {
          outsideGamut++;
          continue;
        }
        ratios.push(ratio);
        moves.primary.push(moveOf(color, graded));
        moves.chroma.push(moveOf(color, value));
      }
      return {
        still,
        change,
        patches: ratios.length,
        outsideGamut,
        chromaRatio: { min: Math.min(...ratios), max: Math.max(...ratios) },
        primary: summary(moves.primary),
        chroma: summary(moves.chroma),
      };
    });
  });
}

// --- The gamut limit and LUT bakes ------------------------------------------------

const oklabDistance = (a: Rgb, b: Rgb) => {
  const p = encodedToOklab(a),
    q = encodedToOklab(b);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
};
const clip = (v: Rgb) =>
  v.map((c) => Math.min(1, Math.max(0, c))) as unknown as Rgb;

/** The largest OKLab distance one code of green makes, in the input and after. */
export function gamutEdgeStep() {
  return [
    { gain: 1.2, boost: 0 },
    { gain: 1.4, boost: 0.3 },
    { gain: 1.6, boost: 0.5 },
  ].map((settings) => {
    const controls = gradeChromaControls(settings);
    let source = 0,
      graded = 0;
    for (const blue of [60, 99, 130, 160, 191, 225, 255])
      for (const red of [0, 8, 25])
        for (let green = 0; green < Math.min(blue, 140); green += 0.25) {
          const [a, b] = [green, green + 1].map(
            (g) => [red / 255, g / 255, blue / 255] as Rgb,
          ) as [Rgb, Rgb];
          const at = (v: Rgb) => clip(evaluateGradeChroma(v, controls).value);
          source = Math.max(source, oklabDistance(a, b));
          graded = Math.max(graded, oklabDistance(at(a), at(b)));
        }
    return { ...settings, source, graded };
  });
}

/** Worst 8-bit difference of a baked `.cube` from the operator, per still. */
export function bakeError() {
  return [
    { gain: 0.7, boost: 0 },
    { gain: 1.2, boost: 0 },
    { gain: 1.4, boost: 0.3 },
  ].flatMap((settings) =>
    [33, 65].map((size) => {
      const op = floatGradeOp("grade.chroma", settings)!;
      const lut = parseCubeLut(bakeGradeOps([op], size).cube);
      const worst = (still: string) =>
        Math.max(
          ...stillColors(still).map((color) => {
            const want = op.apply(color),
              got = sampleLut(lut, color, "tetrahedral");
            return Math.max(
              ...want.map((c, i) =>
                Math.abs(quantizeGrade(c) - quantizeGrade(got[i]!)),
              ),
            );
          }),
        );
      return {
        ...settings,
        size,
        codes: {
          chart: worst("chart-24"),
          skin: worst("skin-tones"),
          hueSweep: worst("hue-sweep"),
          saturationSweep: worst("saturation-sweep"),
        },
      };
    }),
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  console.log(
    JSON.stringify(
      {
        sweepDrift: sweepDrift(),
        primaryComparison: primaryComparison(),
        gamutEdgeStep: gamutEdgeStep(),
        bakeError: bakeError(),
      },
      (_, value: unknown) =>
        typeof value === "number" && !Number.isInteger(value)
          ? Number(value.toPrecision(4))
          : value,
      2,
    ),
  );
