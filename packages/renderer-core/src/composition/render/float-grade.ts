import {
  BT709_CB_SCALE,
  BT709_CR_SCALE,
  applyCdl,
  applyGradeCurves,
  applyGradeHueCurves,
  applyGradeTonal,
  CURVE_TABLE_SIZE,
  gradeCurvesControls,
  gradeHueCurvesControls,
  HUE_CURVE_CHROMA_FADE,
  HUE_CURVE_KEYS,
  HUE_CURVE_LUMA_AMOUNT,
  HUE_CURVE_SATURATION_SCALE,
  NEUTRAL_GRADE_TONAL,
  type CurvePoints,
  type GradeTonal,
  applyGradePrimary,
  applyLinearMatrixEncoded,
  applyRgbMixer,
  CHROMA_BOOST_RANGE,
  CHROMA_GAMUT_MARGIN,
  CHROMA_LIMIT_STEPS,
  evaluateGradeChroma,
  gradeChromaControls,
  gradePrimaryControls,
  GRADE_LIMIT,
  HIGHLIGHT_RANGE,
  LOG2_GRADE_LIMIT,
  IDENTITY,
  limitGrade,
  LINEAR_TO_OKLAB_LMS,
  lumaCoefficients,
  NEUTRAL_CDL,
  NEUTRAL_GRADE_CHROMA,
  NEUTRAL_GRADE_PRIMARY,
  OKLAB_LAB_TO_LMS,
  OKLAB_LMS_TO_LAB,
  perChannel,
  rgbMixer,
  sampleLut,
  SHADOW_RANGE,
  TONAL_AMOUNT,
  whiteBalanceMatrix,
  type Cdl,
  type GradePrimary,
  type Mat3,
  keyView,
  mixKeyed,
  sourceTransform,
  spaceConversion,
  workingEncoding,
  workingGamutCompression,
  workingToOutput,
  type SourceEncoding,
  COLOR_SPACE_TRANSFORM_SPACES,
  type Rgb,
  type WorkingSpace,
} from "@still-shift/color-science";
import {
  COLOR_MATRIX_COEFFICIENTS,
  COLOR_MATRIX_OFFSETS,
  compositionEffectDefinition,
  compositionSceneSample,
  GRADE_KEY_MATTE_SLOT,
  type CompositionMediaColor,
  isFloatGradeEffect,
  isSpatialGradeEffect,
  type FloatGradeEffectId,
  type PointwiseGradeEffectId,
  type SpatialGradeEffectId,
} from "@still-shift/scene-contract";
import { readRenderImageData } from "../../managed-memory-context.ts";
import type {
  CompositionEffectPlugin,
  EffectRunPlugin,
} from "./effect-plugins.ts";
import { assertEffectVersion, COPY_SHADER } from "./effect-shared.ts";
import type { RenderEffect, SceneStage } from "./graph.ts";
import type { Matrix } from "../../node-transform.ts";
import {
  applyDetailFrame,
  DETAIL_GLSL,
  DETAIL_RUN_SCRATCH_FRAMES,
  detailPlanesGpu,
  midtoneDetailOp,
  UNCOVERED_GLSL,
  type DetailTextures,
  type SpatialGradeOp,
} from "./float-grade-detail.ts";
import {
  evaluateKey,
  GRADE_KEY,
  GRADE_KEY_WINDOW_SLOT,
  KEY_GLSL,
  keyLayerSlot,
  keyGlsl,
  keyIsNeutral,
  keySlots,
  keySpec,
  MAX_RUN_KEY_TEXTURES,
  refineMaskGpu,
  type KeyPlanes,
  type KeySpec,
  type KeyTextures,
} from "./float-grade-keys.ts";
import {
  EFFECT_LUTS,
  LUT_TEXTURE_WIDTH,
  lutTextureBytes,
  type PreparedLut,
} from "./luts.ts";

/**
 * CG2 float grade stage. A run of consecutive `grade.*` effects is evaluated
 * on straight color, unclamped within ±GRADE_LIMIT (every operator saturates
 * there, so nothing overflows to Infinity or NaN on either backend), in
 * float — one fused fragment shader (float32)
 * on WebGL, the @still-shift/color-science float64 references on Canvas — and
 * quantized once (round half up) on exit. Neutral operators are dropped, so a
 * neutral run is an exact identity on both backends. Parity rule (owner
 * decision 3): WebGL within one 8-bit code value of the float64 reference.
 */
type Params = Readonly<
  Record<string, number | readonly number[] | readonly (readonly number[])[]>
>;
const n = (p: Params, key: string) => p[key] as number;
const CHANNELS = ["R", "G", "B"] as const;
const rgb = (p: Params, name: string): Rgb =>
  perChannel((c) => n(p, `${name}${CHANNELS[c]}`));

type Uniforms = Record<string, number | number[]>;
type OpGlsl = { declare: string; call: string; uniforms: Uniforms };
/**
 * Where the run put an op's resources: `rows[i]` is the texture row of
 * `tables[i]` (CG4), `lutBase` the float offset of `lutFloats` in the run's
 * LUT texture (CG5). A new resource kind is a new field here.
 */
type OpResources = {
  readonly rows: readonly number[];
  readonly lutBase: number;
};

/** One operator of a run: its float64 reference and its fused-shader GLSL. */
export type FloatGradeOp = {
  readonly id: OperatorId;
  /** Only a `SpatialGradeOp` has this: it tells the two apart. */
  readonly spatial?: undefined;
  /** The float64 reference (the Canvas path and tests). */
  apply(v: Rgb): Rgb;
  /** CGT T3: whether the gamut limited what the operator asked of `v`. */
  gamutReduced?(v: Rgb): boolean;
  /** CGT T3: `gamutReduced` as an op: white where it is true, else black. */
  readonly gamutView?: FloatGradeOp;
  /**
   * CG4: baked curve tables (CURVE_TABLE_SIZE float32 entries each) the
   * kernel samples; the run uploads them as rows of one texture.
   */
  readonly tables?: readonly Float32Array[];
  /**
   * CG5: LUT floats (PreparedLut.floats) the kernel reads; the run packs
   * every op's into one texture.
   */
  readonly lutFloats?: Float32Array;
  /**
   * Uniform declarations, the call and uniform values; `uniform` names them
   * and `resources` locates the op's tables and LUT in the run's textures.
   */
  glsl(uniform: (name: string) => string, resources: OpResources): OpGlsl;
};

/**
 * CG13: a run member's op. A spatial one reads its neighbours, so it has no
 * `apply`: only the frame-wide paths can run it.
 */
export type GradeRunOp = FloatGradeOp | SpatialGradeOp;

/** `ops` for a per-color consumer; a spatial op there is an error, not a skip. */
export function pointwiseOps(ops: readonly GradeRunOp[]): FloatGradeOp[] {
  return ops.map((op) => {
    if (op.spatial)
      throw Error(
        `comp-grade-not-pointwise: ${op.id} reads neighbouring pixels; it cannot be evaluated per color`,
      );
    return op;
  });
}

/** The effect a run member came from (its prepared LUTs ride under a symbol). */
type OpSource = {
  [EFFECT_LUTS]?: Readonly<Record<string, PreparedLut>>;
  /** CG7: the composition's working space (absent: legacy-srgb). */
  workingSpace?: WorkingSpace | undefined;
  /** CG7: declared spaces of LUT assets by slot (absent: legacy-srgb). */
  lutSpaces?: Readonly<Record<string, { input: string; output: string }>>;
};

/** A LUT or working space as a conversion space (`legacy-srgb` is sRGB). */
const conversionSpace = (space: string) =>
  space === "legacy-srgb" ? "srgb" : space;

/**
 * CG7: the largest ACEScct value a conversion decodes (linear ≈ 4.2e7, far
 * above GRADE_LIMIT); larger inputs decode as this. Without it, values up to
 * GRADE_LIMIT overflow to Infinity and the next 3×3 can compute Inf − Inf.
 * The CPU op and `gCctDec` share it, so both backends agree.
 */
export const ACESCCT_DECODE_CEILING = 2;
/** The largest value a curve decodes (see `ACESCCT_DECODE_CEILING`). */
const decodeCeiling = (curve: string | null) =>
  curve === "acescct" ? ACESCCT_DECODE_CEILING : Infinity;
/** The gamut view of a `grade.chroma` that does not run: nothing held back. */
const NOTHING_REDUCED: FloatGradeOp = {
  id: "grade.chroma",
  apply: () => [0, 0, 0],
  glsl: () => ({ declare: "", call: "v=vec3(0.0);", uniforms: {} }),
};
/** The GLSL function of a conversion curve ("" when linear). */
const curveGlsl = (curve: string | null, end: "Dec" | "Enc") =>
  curve === null ? "" : curve === "srgb" ? `gSrgb${end}` : `gCct${end}`;

/**
 * CG7: one conversion between spaces as an op (decode `from`'s curve, one
 * 3×3, encode `to`'s curve, limited to ±GRADE_LIMIT), or null for the same
 * space. Run entry/exit conversions, `grade.color-space-transform` and LUT
 * spaces all use it.
 */
export function conversionOp(from: string, to: string): FloatGradeOp | null {
  const c = spaceConversion(conversionSpace(from), conversionSpace(to));
  if (c.identity) return null;
  const ceiling = decodeCeiling(c.decode);
  return {
    id: "grade.color-space-transform",
    apply(v) {
      const o = c.apply(perChannel((i) => Math.min(v[i], ceiling)));
      return perChannel((i) => limitGrade(o[i]));
    },
    glsl: (u) => ({
      declare: `uniform mat3 ${u("Space")};`,
      call: `v=gLimit3(${curveGlsl(c.encode, "Enc")}(${u("Space")}*${curveGlsl(c.decode, "Dec")}(v)));`,
      uniforms: { [u("Space")]: columns(c.matrix) },
    }),
  };
}

/**
 * The baked tables of the curves that are present (null: identity or flat),
 * and, given the run's texture rows for those tables, every curve's row (−1
 * when absent) in the order the kernel reads them.
 */
function curveTables(present: readonly (Float32Array | null)[]) {
  return {
    tables: present.filter((t): t is Float32Array => t !== null),
    rowsOf(rows: readonly number[]) {
      let next = 0;
      return present.map((t) => (t ? rows[next++]! : -1));
    },
  };
}

/** Every control of `value` equals `neutral`'s, except those in `ignore`. */
function isNeutral<T extends object>(
  value: T,
  neutral: T,
  ignore: readonly (keyof T)[] = [],
) {
  return (Object.keys(neutral) as (keyof T)[]).every((key) => {
    if (ignore.includes(key)) return true;
    const a = value[key] as number | Rgb,
      b = neutral[key] as number | Rgb;
    return typeof a === "number"
      ? a === b
      : a.every((v, c) => v === (b as Rgb)[c]);
  });
}

/**
 * A float offset in the run's LUT texture as its texel [row, column]. The
 * offset itself can pass 2^24 (a float32 uniform holds every integer only up
 * to there); the row and the column never do.
 */
export const lutTexel = (offset: number): [number, number] => [
  Math.floor(offset / LUT_TEXTURE_WIDTH),
  offset % LUT_TEXTURE_WIDTH,
];

/** A GLSL `mat3` constant from a row-major matrix. */
const mat3Glsl = (m: Mat3) => `mat3(${columns(m).join(",")})`;
const isIdentity = (m: Mat3) => m.every((v, i) => v === (i % 4 === 0 ? 1 : 0));

/** Column-major (GLSL) from row-major. */
const columns = (m: Mat3) =>
  [0, 1, 2].flatMap((c) => [m[c]!, m[3 + c]!, m[6 + c]!]);

/**
 * Each operator in one place: its sampled parameters → an op (float64
 * reference and GLSL), or null when the settings are neutral.
 */
type OperatorId = PointwiseGradeEffectId;
const OPERATORS: Readonly<
  Record<OperatorId, (p: Params, source?: OpSource) => FloatGradeOp | null>
> = {
  "grade.primary": (p) => {
    const master = (name: string) => n(p, `${name}Master`);
    const channel = (name: string, combine: (v: number) => number) => {
      const values = rgb(p, name);
      return perChannel((c) => combine(values[c]));
    };
    const lift = channel("lift", (v) => v + master("lift"));
    const gamma = channel("gamma", (v) => v * master("gamma"));
    const gain = channel("gain", (v) => v * master("gain"));
    const offset = channel("offset", (v) => v + master("offset"));
    const settings: GradePrimary = {
      lift,
      gamma,
      gain,
      offset,
      contrast: n(p, "contrast"),
      pivot: n(p, "pivot"),
      saturation: n(p, "saturation"),
      hue: n(p, "hue"),
      colorBoost: n(p, "colorBoost"),
      shadows: n(p, "shadows"),
      highlights: n(p, "highlights"),
    };
    // The pivot only matters when the contrast is not neutral.
    if (isNeutral(settings, NEUTRAL_GRADE_PRIMARY, ["pivot"])) return null;
    const controls = gradePrimaryControls(settings);
    return {
      id: "grade.primary",
      apply: (v) => applyGradePrimary(v, controls),
      glsl: (u) => ({
        declare: `uniform vec3 ${u("Lift")};uniform vec3 ${u("Gamma")};uniform vec3 ${u("Gain")};uniform vec3 ${u("Offset")};uniform vec4 ${u("Tone")};uniform vec2 ${u("Tonal")};uniform float ${u("HueOn")};uniform mat3 ${u("Hue")};`,
        call: `v=gPrimary(v,${u("Lift")},${u("Gamma")},${u("Gain")},${u("Offset")},${u("Tone")},${u("Tonal")},${u("HueOn")},${u("Hue")});`,
        uniforms: {
          [u("Lift")]: [...controls.lift],
          [u("Gamma")]: controls.gamma.map((g) => 1 / g),
          [u("Gain")]: [...controls.gain],
          [u("Offset")]: [...controls.offset],
          [u("Tone")]: [
            controls.contrast,
            controls.pivot,
            controls.saturation,
            controls.colorBoost,
          ],
          [u("Tonal")]: [controls.shadows, controls.highlights],
          [u("HueOn")]: controls.hueMatrix ? 1 : 0,
          [u("Hue")]: columns(controls.hueMatrix ?? IDENTITY),
        },
      }),
    };
  },
  "grade.white-balance": (p) => {
    const matrix = whiteBalanceMatrix(n(p, "temperature"), n(p, "tint"));
    if (!matrix) return null;
    return {
      id: "grade.white-balance",
      apply: (v) => applyLinearMatrixEncoded(v, matrix),
      glsl: (u) => ({
        declare: `uniform mat3 ${u("White")};`,
        call: `v=gWhite(v,${u("White")});`,
        uniforms: { [u("White")]: columns(matrix) },
      }),
    };
  },
  "grade.cdl": (p) => {
    const cdl: Cdl = {
      slope: rgb(p, "slope"),
      offset: rgb(p, "offset"),
      power: rgb(p, "power"),
      saturation: n(p, "saturation"),
    };
    const clamp = n(p, "clamp") >= 0.5;
    // The Release 1.2 clamp is never neutral: it clips values outside 0–1.
    if (!clamp && isNeutral(cdl, NEUTRAL_CDL)) return null;
    return {
      id: "grade.cdl",
      apply: (v) => applyCdl(v, cdl, clamp ? "asc" : "no-clamp"),
      glsl: (u) => ({
        declare: `uniform vec3 ${u("Slope")};uniform vec3 ${u("CdlOffset")};uniform vec3 ${u("Power")};uniform vec2 ${u("Sat")};`,
        call: `v=gCdl(v,${u("Slope")},${u("CdlOffset")},${u("Power")},${u("Sat")});`,
        uniforms: {
          [u("Slope")]: [...cdl.slope],
          [u("CdlOffset")]: [...cdl.offset],
          [u("Power")]: [...cdl.power],
          [u("Sat")]: [cdl.saturation, clamp ? 1 : 0],
        },
      }),
    };
  },
  "grade.rgb-mixer": (p) => {
    const mixer = rgbMixer(
      COLOR_MATRIX_COEFFICIENTS.flat().map((name) => n(p, name)),
      perChannel((c) => n(p, COLOR_MATRIX_OFFSETS[c]!)),
      n(p, "strength"),
    );
    if (isIdentity(mixer.matrix) && mixer.offset.every((v) => v === 0))
      return null;
    return {
      id: "grade.rgb-mixer",
      apply: (v) => applyRgbMixer(v, mixer),
      glsl: (u) => ({
        declare: `uniform mat3 ${u("Mix")};uniform vec3 ${u("MixOffset")};`,
        call: `v=gLimit3(${u("Mix")}*v+${u("MixOffset")});`,
        uniforms: {
          [u("Mix")]: columns(mixer.matrix),
          [u("MixOffset")]: [...mixer.offset],
        },
      }),
    };
  },
  "grade.curves": (p) => {
    const points = (name: string) => p[name] as unknown as CurvePoints;
    const controls = gradeCurvesControls({
      master: points("master"),
      red: points("red"),
      green: points("green"),
      blue: points("blue"),
      lumaMix: n(p, "lumaMix"),
    });
    if (!controls) return null;
    const { tables, rowsOf } = curveTables([
      controls.red,
      controls.green,
      controls.blue,
      controls.master,
    ]);
    return {
      id: "grade.curves",
      apply: (v) => applyGradeCurves(v, controls),
      tables,
      glsl: (u, { rows }) => {
        const row = rowsOf(rows);
        return {
          declare: `uniform vec4 ${u("Rows")};uniform float ${u("LumaMix")};`,
          call: `v=gCurves(v,${u("Rows")},${u("LumaMix")});`,
          uniforms: { [u("Rows")]: row, [u("LumaMix")]: controls.lumaMix },
        };
      },
    };
  },
  "grade.hue-curves": (p) => {
    const controls = gradeHueCurvesControls(
      Object.fromEntries(
        HUE_CURVE_KEYS.map((key) => [key, p[key] as unknown as CurvePoints]),
      ) as Parameters<typeof gradeHueCurvesControls>[0],
    );
    if (!controls) return null;
    const { tables, rowsOf } = curveTables(
      HUE_CURVE_KEYS.map((key) => controls[key]),
    );
    return {
      id: "grade.hue-curves",
      apply: (v) => applyGradeHueCurves(v, controls),
      tables,
      glsl: (u, { rows }) => {
        const row = rowsOf(rows);
        return {
          declare: `uniform vec3 ${u("HueRows")};uniform vec3 ${u("SatRows")};`,
          call: `v=gHueCurves(v,${u("HueRows")},${u("SatRows")});`,
          uniforms: {
            [u("HueRows")]: row.slice(0, 3),
            [u("SatRows")]: row.slice(3, 6),
          },
        };
      },
    };
  },
  "grade.tonal": (p) => {
    const settings: GradeTonal = {
      shadowOffset: rgb(p, "shadow"),
      midOffset: rgb(p, "mid"),
      highlightOffset: rgb(p, "highlight"),
      shadowExposure: n(p, "shadowExposure"),
      midExposure: n(p, "midExposure"),
      highlightExposure: n(p, "highlightExposure"),
      shadowEnd: n(p, "shadowEnd"),
      highlightStart: n(p, "highlightStart"),
      falloff: n(p, "falloff"),
      softClipHigh: n(p, "softClipHigh"),
      softClipLow: n(p, "softClipLow"),
    };
    // The range boundaries only matter when a range changes something.
    if (
      isNeutral(settings, NEUTRAL_GRADE_TONAL, [
        "shadowEnd",
        "highlightStart",
        "falloff",
      ])
    )
      return null;
    return {
      id: "grade.tonal",
      apply: (v) => applyGradeTonal(v, settings),
      glsl: (u) => ({
        declare: `uniform vec3 ${u("ShadowOffset")};uniform vec3 ${u("MidOffset")};uniform vec3 ${u("HighOffset")};uniform vec3 ${u("Exposure")};uniform vec3 ${u("Ranges")};uniform vec2 ${u("Clip")};`,
        call: `v=gTonal(v,${u("ShadowOffset")},${u("MidOffset")},${u("HighOffset")},${u("Exposure")},${u("Ranges")},${u("Clip")});`,
        uniforms: {
          [u("ShadowOffset")]: [...settings.shadowOffset],
          [u("MidOffset")]: [...settings.midOffset],
          [u("HighOffset")]: [...settings.highlightOffset],
          [u("Exposure")]: [
            settings.shadowExposure,
            settings.midExposure,
            settings.highlightExposure,
          ],
          [u("Ranges")]: [
            settings.shadowEnd,
            settings.highlightStart,
            settings.falloff,
          ],
          [u("Clip")]: [settings.softClipHigh, settings.softClipLow],
        },
      }),
    };
  },
  "grade.color-space-transform": (p) =>
    conversionOp(
      COLOR_SPACE_TRANSFORM_SPACES[n(p, "from")]!,
      COLOR_SPACE_TRANSFORM_SPACES[n(p, "to")]!,
    ),
  "grade.chroma": (p, source) => {
    const settings = { gain: n(p, "gain"), boost: n(p, "boost") };
    if (isNeutral(settings, NEUTRAL_GRADE_CHROMA)) return null;
    const controls = gradeChromaControls(settings, source?.workingSpace);
    const curve = controls.transfer?.id ?? null;
    const ceiling = decodeCeiling(curve);
    const evaluate = (v: Rgb) => {
      const decodable = perChannel((c) => Math.min(v[c], ceiling));
      const { value, changed, reduced } = evaluateGradeChroma(
        decodable,
        controls,
      );
      // A value left alone stays as it came, as in the kernel.
      return { value: changed ? value : v, reduced };
    };
    /** The kernel, then `use` with its result `gc`, `changed` and `reduced`. */
    const glsl =
      (use: string): FloatGradeOp["glsl"] =>
      (u) => ({
        declare: `uniform mat3 ${u("ToLms")};uniform mat3 ${u("FromLms")};uniform vec3 ${u("Chroma")};`,
        call: `{vec3 gc=v;bool reduced=false;bool changed=gChroma(gc,reduced,${curveGlsl(curve, "Dec")}(v),${u("ToLms")},${u("FromLms")},${u("Chroma")});${use}}`,
        uniforms: {
          [u("ToLms")]: columns(controls.toLms),
          [u("FromLms")]: columns(controls.fromLms),
          [u("Chroma")]: [settings.gain, settings.boost, controls.ceiling],
        },
      });
    return {
      id: "grade.chroma",
      apply: (v) => evaluate(v).value,
      // A scale of exactly 1 keeps the value, without a round trip.
      glsl: glsl(`if(changed)v=gLimit3(${curveGlsl(curve, "Enc")}(gc));`),
      gamutReduced: (v) => evaluate(v).reduced,
      gamutView: {
        id: "grade.chroma",
        apply: (v) => (evaluate(v).reduced ? [1, 1, 1] : [0, 0, 0]),
        glsl: glsl("v=vec3(reduced?1.0:0.0);"),
      },
    };
  },
  "grade.lut": (p, source) => {
    const intensity = n(p, "intensity");
    if (intensity === 0) return null;
    const prepared = source?.[EFFECT_LUTS]?.lut;
    if (!prepared)
      throw Error(
        "comp-lut-not-ready: grade.lut needs its LUT asset loaded with the composition resources",
      );
    const { lut } = prepared;
    const trilinear = n(p, "interpolation") >= 0.5;
    const interpolation = trilinear ? "trilinear" : "tetrahedral";
    // CG7: working → the LUT's input space, the table, its output space →
    // working; the mix with `intensity` stays in the working space. An asset
    // without declared spaces is `legacy-srgb` (encoded sRGB): it converts
    // nothing in a legacy composition (CG5 unchanged) and is wrapped
    // working → sRGB → table → working in a color-managed one.
    const working = source?.workingSpace ?? "legacy-srgb";
    const spaces = source?.lutSpaces?.lut ?? {
      input: "legacy-srgb",
      output: "legacy-srgb",
    };
    const into = conversionOp(working, spaces.input);
    const back = conversionOp(spaces.output, working);
    const converted = into !== null || back !== null;
    return {
      id: "grade.lut",
      apply: (v) => {
        const x = into ? into.apply(v) : v;
        const t = sampleLut(lut, x, interpolation);
        const o = back ? back.apply(t) : t;
        return perChannel((c) => limitGrade(v[c] + intensity * (o[c] - v[c])));
      },
      lutFloats: prepared.floats,
      glsl: (u, resources) => {
        const lutBase = resources.lutBase;
        const parts = [into, back].map((op, i) =>
          op?.glsl((name) => u(`${i ? "Out" : "In"}${name}`), resources),
        );
        const table = `gLut(${converted ? "gx" : "v"},${u("Lut")},${u("LutAt")},${u("LutLo")},${u("LutHi")},${u("ShaperSize")},${u("ShaperLo")},${u("ShaperHi")})`;
        return {
          declare: `uniform vec4 ${u("Lut")};uniform vec4 ${u("LutAt")};uniform vec3 ${u("LutLo")};uniform vec3 ${u("LutHi")};uniform float ${u("ShaperSize")};uniform vec3 ${u("ShaperLo")};uniform vec3 ${u("ShaperHi")};${converted ? `uniform float ${u("Mix")};` : ""}${parts.map((part) => part?.declare ?? "").join("")}`,
          call: converted
            ? `{vec3 vIn=v;${parts[0]?.call ?? ""}vec3 gx=v;v=${table};${parts[1]?.call ?? ""}v=gLimit3(vIn+${u("Mix")}*(v-vIn));}`
            : `v=${table};`,
          uniforms: {
            ...Object.assign({}, ...parts.map((part) => part?.uniforms ?? {})),
            ...(converted ? { [u("Mix")]: intensity } : {}),
            [u("Lut")]: [
              lut.size,
              lut.kind === "3d" ? 1 : 0,
              trilinear ? 1 : 0,
              converted ? 1 : intensity,
            ],
            // The main table's texel, then the shaper's (it comes first).
            [u("LutAt")]: [
              ...lutTexel(lutBase + prepared.base),
              ...lutTexel(lutBase),
            ],
            [u("LutLo")]: [...lut.domainMin],
            [u("LutHi")]: [...lut.domainMax],
            [u("ShaperSize")]: lut.shaper?.size ?? 0,
            [u("ShaperLo")]: [...(lut.shaper?.domainMin ?? [0, 0, 0])],
            [u("ShaperHi")]: [...(lut.shaper?.domainMax ?? [1, 1, 1])],
          },
        };
      },
    };
  },
};

/** The op for one effect's sampled parameters, or null when neutral. */
export const floatGradeOp = (
  id: FloatGradeEffectId,
  p: Params,
  source?: OpSource,
): FloatGradeOp | null => {
  if (id === GRADE_KEY)
    throw Error(
      "grade.key is a key for the operations after it, not an operator",
    );
  if (isSpatialGradeEffect(id))
    throw Error(
      `comp-grade-not-pointwise: ${id} reads neighbouring pixels; it has no per-color operator`,
    );
  return OPERATORS[id](p, source);
};

/** CG13: each spatial operator's op from its sampled parameters, as `OPERATORS`. */
const SPATIAL_OPERATORS: Readonly<
  Record<SpatialGradeEffectId, (p: Params) => SpatialGradeOp | null>
> = {
  "grade.midtone-detail": (p) =>
    midtoneDetailOp({
      amount: n(p, "amount"),
      size: n(p, "size"),
      edge: n(p, "edge"),
      shadowEnd: n(p, "shadowEnd"),
      highlightStart: n(p, "highlightStart"),
    }),
};

/** CG13: the op of any run member but a key, spatial ones included. */
const gradeRunOp = (
  id: Exclude<FloatGradeEffectId, typeof GRADE_KEY>,
  p: Params,
  source: OpSource,
): GradeRunOp | null =>
  isSpatialGradeEffect(id)
    ? SPATIAL_OPERATORS[id](p)
    : floatGradeOp(id, p, source);

/** Straight float → straight byte, half up, clamped (the one quantization). */
export const quantizeGrade = (v: number) =>
  v >= 1 ? 255 : v > 0 ? Math.floor(v * 255 + 0.5) : 0;
/** CG8: the direct path's one 16-bit rounding (NaN → 0, as the 8-bit one). */
export const quantizeGrade16 = (v: number) =>
  v >= 1 ? 65535 : v > 0 ? Math.floor(v * 65535 + 0.5) : 0;

/** The run on one straight color (0–1 floats in, bytes out). */
export function floatGradeBytes(ops: readonly FloatGradeOp[], v: Rgb): Rgb {
  let value = v;
  for (const op of ops) value = op.apply(value);
  return perChannel((c) => quantizeGrade(value[c]));
}

// --- GPU ----------------------------------------------------------------------

const GLSL_COMMON = `
const vec3 LUMA=vec3(${lumaCoefficients("bt709").join(",")});
// OKLab of linear BT.709 (Ottosson 2020), as @still-shift/color-science.
const mat3 LINEAR_TO_LMS=${mat3Glsl(LINEAR_TO_OKLAB_LMS)};
const mat3 LMS_TO_LAB=${mat3Glsl(OKLAB_LMS_TO_LAB)};
float gSmooth(float e0,float e1,float x){float t=clamp((x-e0)/(e1-e0),0.0,1.0);return t*t*(3.0-2.0*t);}
const float LIMIT=${GRADE_LIMIT.toFixed(1)};
vec3 gLimit3(vec3 v){return clamp(v,-LIMIT,LIMIT);}
float gPow(float x,float p){return (x<0.0||p==1.0)?x:(x>1.0&&log2(x)*p>=${LOG2_GRADE_LIMIT})?LIMIT:pow(x,p);}
vec3 gPow3(vec3 x,vec3 p){return vec3(gPow(x.r,p.r),gPow(x.g,p.g),gPow(x.b,p.b));}
float gDec(float v){float a=abs(v);float l=a<=0.04045?a/12.92:pow((a+0.055)/1.055,2.4);return v<0.0?-l:l;}
// CG7: conversion curves exactly as @still-shift/color-science (negatives
// follow the linear segment; nothing is mirrored).
vec3 gSrgbDec(vec3 v){return mix(v/12.92,pow((max(v,0.04045)+0.055)/1.055,vec3(2.4)),greaterThan(v,vec3(0.04045)));}
vec3 gSrgbEnc(vec3 l){return mix(l*12.92,1.055*pow(max(l,0.0031308),vec3(1.0/2.4))-0.055,greaterThan(l,vec3(0.0031308)));}
vec3 gCctDec(vec3 v){return mix((v-0.0729055341958355)/10.5402377416545,exp2(min(v,${ACESCCT_DECODE_CEILING.toFixed(1)})*17.52-9.72),greaterThan(v,vec3(0.155251141552511)));}
vec3 gCctEnc(vec3 x){return mix(10.5402377416545*x+0.0729055341958355,(log2(max(x,0.0078125))+9.72)/17.52,greaterThan(x,vec3(0.0078125)));}
float gEnc(float l){float a=abs(l);float v=a<=0.0031308?a*12.92:1.055*pow(a,1.0/2.4)-0.055;return l<0.0?-v:v;}
vec3 gPrimary(vec3 v,vec3 lift,vec3 gammaInv,vec3 gain,vec3 offs,vec4 tone,vec2 sh,float hueOn,mat3 hue){
  vec3 l=v+lift*(1.0-v);
  vec3 d=(gPow3(l,gammaInv)*gain+offs)*tone.x+tone.y*(1.0-tone.x);
  float y0=dot(d,LUMA);
  vec3 e=d+${TONAL_AMOUNT.toFixed(2)}*(sh.x*(1.0-gSmooth(${SHADOW_RANGE[0].toFixed(1)},${SHADOW_RANGE[1].toFixed(1)},y0))+sh.y*gSmooth(${HIGHLIGHT_RANGE[0].toFixed(1)},${HIGHLIGHT_RANGE[1].toFixed(1)},y0));
  float y1=dot(e,LUMA);
  vec3 s=y1*(1.0-tone.z)+e*tone.z;
  if(hueOn>0.5)s=hue*s;
  float mx=max(max(s.r,s.g),s.b),mn=min(min(s.r,s.g),s.b);
  float sat=mx>0.0?clamp((mx-mn)/mx,0.0,1.0):0.0;
  float f=1.0+tone.w*(1.0-sat);
  float y2=dot(s,LUMA);
  return gLimit3(y2*(1.0-f)+s*f);
}
vec3 gWhite(vec3 v,mat3 m){vec3 l=m*vec3(gDec(v.r),gDec(v.g),gDec(v.b));return gLimit3(vec3(gEnc(l.r),gEnc(l.g),gEnc(l.b)));}
vec3 gCdl(vec3 v,vec3 slope,vec3 offs,vec3 power,vec2 sc){
  vec3 t=v*slope+offs;
  if(sc.y>0.5)t=clamp(t,0.0,1.0);
  vec3 p=gPow3(t,power);
  float y=dot(p,LUMA);
  vec3 o=y+sc.x*(p-y);
  return sc.y>0.5?clamp(o,0.0,1.0):gLimit3(o);
}
// CG4/CG5: curve and LUT tables are float32 bit patterns, one per RGBA8
// texel (little-endian), read back exactly.
float gBits(vec4 texel){uvec4 b=uvec4(floor(texel*255.0+0.5));return uintBitsToFloat(b.r|(b.g<<8u)|(b.b<<16u)|(b.a<<24u));}
// CG4: curve tables are rows of the backdrop texture (row = curve).
const float TABLE_N=${CURVE_TABLE_SIZE.toFixed(1)};
float gTex(int i,int row){return gBits(texelFetch(backdrop,ivec2(i,row),0));}
float gCurve(int row,float x){
  if(x<=0.0){float a=gTex(0,row);return a+x*(gTex(1,row)-a)*(TABLE_N-1.0);}
  if(x>=1.0){float a=gTex(${CURVE_TABLE_SIZE - 1},row);return a+(x-1.0)*(a-gTex(${CURVE_TABLE_SIZE - 2},row))*(TABLE_N-1.0);}
  float t=x*(TABLE_N-1.0);int i=min(int(floor(t)),${CURVE_TABLE_SIZE - 2});float a=gTex(i,row);return a+(gTex(i+1,row)-a)*(t-float(i));
}
float gCurveWrap(int row,float x){
  float t=(x-floor(x))*TABLE_N;int i=int(floor(t))%${CURVE_TABLE_SIZE};float a=gTex(i,row);
  return a+(gTex((i+1)%${CURVE_TABLE_SIZE},row)-a)*(t-floor(t));
}
float gLimit(float v){return clamp(v,-LIMIT,LIMIT);}
vec3 gCurves(vec3 v,vec4 rows,float lumaMix){
  vec3 c=vec3(rows.x>=0.0?gLimit(gCurve(int(rows.x),v.r)):v.r,rows.y>=0.0?gLimit(gCurve(int(rows.y),v.g)):v.g,rows.z>=0.0?gLimit(gCurve(int(rows.z),v.b)):v.b);
  if(rows.w<0.0)return c;
  int m=int(rows.w);
  vec3 rgb=gLimit3(vec3(gCurve(m,c.r),gCurve(m,c.g),gCurve(m,c.b)));
  if(lumaMix==0.0)return rgb;
  float y=dot(c,LUMA);
  float lift=gCurve(m,y)-y;
  return gLimit3(rgb*(1.0-lumaMix)+(c+lift)*lumaMix);
}
vec3 gHueCurves(vec3 v,vec3 hueRows,vec3 satRows){
  float y=dot(v,LUMA);
  float cb=(v.b-y)/${BT709_CB_SCALE},cr=(v.r-y)/${BT709_CR_SCALE};
  float radius=length(vec2(cb,cr));
  float hue=radius>0.0?atan(cr,cb)/6.283185307179586:0.0;
  float sat=min(1.0,radius/${HUE_CURVE_SATURATION_SCALE.toFixed(4)});
  float t=min(1.0,radius/${HUE_CURVE_CHROMA_FADE.toFixed(4)});
  float w=t*t*(3.0-2.0*t);
  float gain=1.0,offs=0.0;
  if(hueRows.y>=0.0)gain*=1.0+w*(2.0*gCurveWrap(int(hueRows.y),hue)-1.0);
  if(satRows.x>=0.0)gain*=2.0*gCurve(int(satRows.x),clamp(y,0.0,1.0));
  if(satRows.y>=0.0)gain*=2.0*gCurve(int(satRows.y),sat);
  if(hueRows.z>=0.0)offs+=w*(gCurveWrap(int(hueRows.z),hue)-0.5)*${HUE_CURVE_LUMA_AMOUNT.toFixed(4)};
  if(satRows.z>=0.0)offs+=(gCurve(int(satRows.z),sat)-0.5)*${HUE_CURVE_LUMA_AMOUNT.toFixed(4)};
  float cb2=cb*gain,cr2=cr*gain;
  if(hueRows.x>=0.0){
    float turn=w*(gCurveWrap(int(hueRows.x),hue)-0.5)*6.283185307179586;
    float c=cos(turn),s=sin(turn);
    float nb=cb2*c-cr2*s;cr2=cb2*s+cr2*c;cb2=nb;
  }
  float y2=y+offs;
  float r=y2+${BT709_CR_SCALE}*cr2,b=y2+${BT709_CB_SCALE}*cb2;
  return gLimit3(vec3(r,(y2-LUMA.r*r-LUMA.b*b)/LUMA.g,b));
}
// CGT T3: mirrors evaluateGradeChroma. o becomes the linear result and reduced
// tells whether the gamut limited it; false when the value is to be kept as it is.
const mat3 LAB_TO_LMS=${mat3Glsl(OKLAB_LAB_TO_LMS)};
vec3 gChromaAt(vec3 lab,float scale,mat3 fromLms){vec3 r=LAB_TO_LMS*vec3(lab.x,lab.yz*scale);return fromLms*(r*r*r);}
float gChordShare(vec3 from,vec3 to,float ceiling){
  float below=${CHROMA_GAMUT_MARGIN.below}*max(0.0,max(max(from.r,from.g),from.b)),share=1.0;
  for(int c=0;c<3;c++){
    float low=min(0.0,from[c])-below,high=max(ceiling,from[c])+${CHROMA_GAMUT_MARGIN.above};
    if(to[c]<low)share=min(share,(from[c]-low)/(from[c]-to[c]));
    else if(to[c]>high)share=min(share,(from[c]-high)/(from[c]-to[c]));
  }
  return share;
}
// chroma: gain, boost, the gamut's ceiling.
bool gChroma(inout vec3 o,inout bool reduced,vec3 linear,mat3 toLms,mat3 fromLms,vec3 chroma){
  vec3 cone=toLms*linear;
  vec3 lab=LMS_TO_LAB*(sign(cone)*pow(abs(cone),vec3(1.0/3.0)));
  float scale=chroma.x*(1.0+chroma.y*(1.0-gSmooth(0.0,${CHROMA_BOOST_RANGE},length(lab.yz))));
  vec3 to=gChromaAt(lab,scale,fromLms);
  if(scale>1.0)for(int i=0;i<${CHROMA_LIMIT_STEPS};i++){
    float share=gChordShare(linear,to,chroma.z);
    if(share==1.0)break;
    reduced=true;
    scale=1.0+share*(scale-1.0);
    to=gChromaAt(lab,scale,fromLms);
  }
  if(scale==1.0)return false;
  o=to;
  return true;
}
float gSoftClip(float x,vec2 clip){
  float hk=clip.x,lk=clip.y;
  if(hk<1.0&&x>hk)x=hk+(1.0-hk)*(1.0-exp(-(x-hk)/(1.0-hk)));
  if(lk>0.0&&x<lk)x=lk*exp(-(lk-x)/lk);
  return x;
}
vec3 gTonal(vec3 v,vec3 so,vec3 mo,vec3 ho,vec3 ex,vec3 rng,vec2 clip){
  float y=dot(v,LUMA);
  float ws=1.0-gSmooth(rng.x-rng.z,rng.x+rng.z,y);
  float wh=gSmooth(rng.y-rng.z,rng.y+rng.z,y);
  float wm=max(0.0,1.0-ws-wh);
  vec3 x=v*exp2(ws*ex.x+wm*ex.y+wh*ex.z)+(ws*so+wm*mo+wh*ho);
  return gLimit3(vec3(gSoftClip(x.r,clip),gSoftClip(x.g,clip),gSoftClip(x.b,clip)));
}
// CG5: LUT tables fill the coverage texture (LUT_W wide). Mirrors sampleLut.
const int LUT_W=${LUT_TEXTURE_WIDTH};
float gLutTex(int i){return gBits(texelFetch(coverage,ivec2(i%LUT_W,i/LUT_W),0));}
vec3 gLut1(vec3 v,int base,int size,vec3 lo,vec3 hi){
  vec3 x=(clamp(v,lo,hi)-lo)/(hi-lo)*float(size-1);
  vec3 o;
  for(int c=0;c<3;c++){int i=min(int(floor(x[c])),size-2);float a=gLutTex(base+i*3+c);o[c]=a+(gLutTex(base+(i+1)*3+c)-a)*(x[c]-float(i));}
  return o;
}
vec3 gLutNode(int base,int size,ivec3 p){int k=base+((p.z*size+p.y)*size+p.x)*3;return vec3(gLutTex(k),gLutTex(k+1),gLutTex(k+2));}
vec3 gLut3(vec3 v,int base,int size,vec3 lo,vec3 hi,bool tri){
  vec3 x=(clamp(v,lo,hi)-lo)/(hi-lo)*float(size-1);
  ivec3 i=min(ivec3(floor(x)),ivec3(size-2));
  vec3 f=x-vec3(i);
  vec3 c000=gLutNode(base,size,i),c111=gLutNode(base,size,i+ivec3(1));
  vec3 c100=gLutNode(base,size,i+ivec3(1,0,0)),c010=gLutNode(base,size,i+ivec3(0,1,0)),c001=gLutNode(base,size,i+ivec3(0,0,1));
  vec3 c110=gLutNode(base,size,i+ivec3(1,1,0)),c101=gLutNode(base,size,i+ivec3(1,0,1)),c011=gLutNode(base,size,i+ivec3(0,1,1));
  if(tri){
    vec3 c00=c000+(c100-c000)*f.x,c10=c010+(c110-c010)*f.x,c01=c001+(c101-c001)*f.x,c11=c011+(c111-c011)*f.x;
    vec3 c0=c00+(c10-c00)*f.y,c1=c01+(c11-c01)*f.y;
    return c0+(c1-c0)*f.z;
  }
  if(f.x>f.y){
    if(f.y>f.z)return c000+f.x*(c100-c000)+f.y*(c110-c100)+f.z*(c111-c110);
    if(f.x>f.z)return c000+f.x*(c100-c000)+f.z*(c101-c100)+f.y*(c111-c101);
    return c000+f.z*(c001-c000)+f.x*(c101-c001)+f.y*(c111-c101);
  }
  if(f.z>f.y)return c000+f.z*(c001-c000)+f.y*(c011-c001)+f.x*(c111-c011);
  if(f.z>f.x)return c000+f.y*(c010-c000)+f.z*(c011-c010)+f.x*(c111-c011);
  return c000+f.y*(c010-c000)+f.x*(c110-c010)+f.z*(c111-c110);
}
// A table's float offset arrives as its texel (row, column): each is exact in
// a float uniform, and the offset itself (up to 8192 rows) is rebuilt in ints.
int gLutBase(vec2 at){return int(at.x)*LUT_W+int(at.y);}
vec3 gLut(vec3 v,vec4 lut,vec4 at,vec3 lo,vec3 hi,float shaperSize,vec3 slo,vec3 shi){
  vec3 x=v;
  int shSize=int(shaperSize);
  if(shSize>0)x=gLut1(x,gLutBase(at.zw),shSize,slo,shi);
  int base=gLutBase(at.xy),size=int(lut.x);
  vec3 o=lut.y>0.5?gLut3(x,base,size,lo,hi,lut.z>0.5):gLut1(x,base,size,lo,hi);
  return gLimit3(v+lut.w*(o-v));
}`;

/** One fused shader for the run (cached by the device per text). */
export function floatGradeShader(ops: readonly FloatGradeOp[]) {
  // Every op's tables, in order, become consecutive texture rows.
  const tables: Float32Array[] = [];
  // Every op's LUT floats, in order, are packed into one texture.
  const lutFloats: Float32Array[] = [];
  let lutLength = 0;
  const parts = ops.map((op, i) => {
    const rows = (op.tables ?? []).map((table) => tables.push(table) - 1);
    const lutBase = lutLength;
    if (op.lutFloats) {
      lutFloats.push(op.lutFloats);
      lutLength += op.lutFloats.length;
    }
    return op.glsl((name) => `g${i}${name}`, { rows, lutBase });
  });
  const fragment = `${GLSL_COMMON}
${parts.map((p) => p.declare).join("\n")}
void main(){
  vec4 sourcePixel=texelFetch(source,ivec2(gl_FragCoord.xy),0);
  vec4 stored=floor(sourcePixel*255.0+0.5);
  if(stored.a<=0.0){pixel=vec4(0.0);return;}
  vec3 v=stored.rgb/stored.a;
  ${parts.map((p) => p.call).join("\n  ")}
  vec3 o=clamp(floor(v*255.0+0.5),0.0,255.0);
  pixel=bytes(vec4(o/255.0*sourcePixel.a,sourcePixel.a));
}`;
  return {
    fragment,
    uniforms: Object.assign({}, ...parts.map((p) => p.uniforms)) as Uniforms,
    tables,
    lutFloats,
  };
}

/** Curve tables as texture bytes: each float32's bits, little-endian, per texel. */
export function curveTableBytes(tables: readonly Float32Array[]) {
  const bytes = new Uint8Array(CURVE_TABLE_SIZE * tables.length * 4);
  tables.forEach((table, row) =>
    bytes.set(
      new Uint8Array(table.buffer, table.byteOffset, table.byteLength),
      row * CURVE_TABLE_SIZE * 4,
    ),
  );
  return bytes;
}

// --- Plugins and runs -----------------------------------------------------------

/** Stored premultiplied byte from a Canvas readback (as the CGA effects). */
const stored = (value: number, alpha: number) =>
  Math.round((value * alpha) / 255);

/**
 * CG6: a run split at its keys. The first segment is unkeyed; each later one
 * is a `grade.key` and the operations it scopes (a neutral key's segment is
 * unkeyed). Segments that change nothing are dropped and a view (a key's, or
 * a `grade.chroma`'s gamut view) ends the run.
 */
type Segment = {
  key: KeySpec | null;
  ops: GradeRunOp[];
  /** CGT T3: `ops` end in a gamut view, which is shown as it is. */
  gamutView?: true;
};
/** Whether a run ends in a view, which is not a color to convert. */
const endsInView = (segments: readonly Segment[]) =>
  segments.some((segment) => segment.key?.view || segment.gamutView);
export type FloatGradeSegment = Segment;
type RunMember = {
  effect: string;
  id: string;
  params: Params;
  placement?: { matrix: Matrix } | undefined;
  inputs?: Readonly<Record<string, string>> | undefined;
} & OpSource;

/**
 * CGT T3: a render-only parameter of one `grade.chroma`, set by the preview's
 * `gamutView` option and never authored: the run stops there and shows which
 * pixels the gamut held back.
 */
export const GAMUT_VIEW = "gamutView";

export function floatGradeSegments(
  members: readonly RunMember[],
  convert = true,
): Segment[] {
  const all: Segment[] = [{ key: null, ops: [] }];
  for (const member of members) {
    if (member.effect === GRADE_KEY) {
      const spec = keySpec(member as never);
      all.push({ key: keyIsNeutral(spec) ? null : spec, ops: [] });
      continue;
    }
    const op = gradeRunOp(
      member.effect as Exclude<FloatGradeEffectId, typeof GRADE_KEY>,
      member.params,
      member,
    );
    if (member.params[GAMUT_VIEW]) {
      // The value the operator reads, before its key mixes the result. A key's
      // view before it ends the run, so then the operator does not run.
      const { ops } = all.at(-1)!;
      const last = op?.gamutView ?? NOTHING_REDUCED;
      if (endsInView(all))
        return [{ key: null, ops: [NOTHING_REDUCED], gamutView: true }];
      all[all.length - 1] = { key: null, ops: [...ops, last], gamutView: true };
      break;
    }
    if (op) all.at(-1)!.ops.push(op);
  }
  const kept: Segment[] = [];
  for (const segment of all) {
    if (!segment.ops.length && !segment.key?.view) continue;
    kept.push(segment);
    if (segment.key?.view) break;
  }
  return convert ? inWorkingSpace(kept, members[0]?.workingSpace) : kept;
}

// --- CG7 source stage -------------------------------------------------------

/** A video asset's color descriptor as its source encoding (CG7). */
export function sourceEncodingOf(color: CompositionMediaColor): SourceEncoding {
  if (color.encoding) return { kind: "camera", id: color.encoding };
  const primaries =
    color.primaries === "bt2020"
      ? "bt2020"
      : color.primaries === "smpte432"
        ? "p3-d65"
        : "bt709";
  const transfer =
    color.transfer === "smpte2084"
      ? "pq"
      : color.transfer === "arib-std-b67"
        ? "hlg"
        : "srgb";
  return { kind: "display", primaries, transfer };
}

/**
 * CG8: a source whose values are scene-referred (a declared camera encoding,
 * PQ or HLG) leaves the working space through the composition's output
 * transform; display-referred sources keep the colorimetric exit.
 */
export const isSceneReferred = (encoding: SourceEncoding) =>
  encoding.kind === "camera" ||
  encoding.transfer === "pq" ||
  encoding.transfer === "hlg";

/**
 * Take the run the source stage can run off the front of a stack (`effects`,
 * edited in place): enabled `grade.*` effects without an effect window, up to
 * the first CG13 spatial operator (whatever its settings, so the split does
 * not move while its amount animates) or `grade.key` that is not pointwise:
 * one that reads neighbours or
 * other layers (a window, a matte or matte finesse) or position (a gradient,
 * whose placement maps composition pixels, not source-frame pixels). The
 * stage is therefore strictly per pixel. Disabled effects inside the run leave the stack
 * with it but are not returned: the stage runs exactly what it gets, like
 * `floatGradeRun`, which skips them too.
 */
export function takeSourceStage(effects: RenderEffect[]): RenderEffect[] {
  let length = 0;
  for (const [index, effect] of effects.entries()) {
    if (!effect.enabled) continue;
    if (!isFloatGradeEffect(effect.effect) || effect.window) break;
    if (isSpatialGradeEffect(effect.effect)) break;
    if (effect.effect === GRADE_KEY) {
      const spec = keySpec(effect as never);
      if (spec.window || spec.matte || spec.spatial || spec.gradient) break;
    }
    length = index + 1;
  }
  return effects.splice(0, length).filter((effect) => effect.enabled);
}

/**
 * Pixels per strip of the source stage: its float64 working set is about
 * 32 B per pixel (value, alpha, key planes), so 64 Ki pixels is about 2 MiB
 * whatever the frame size.
 */
export const SOURCE_STAGE_STRIP_PIXELS = 65536;

/**
 * What `sourceStagePixels` runs: a CG7 scene stage, or (CG8 direct path) a
 * legacy composition's stage in `legacy-srgb` (encoded sRGB, no input or
 * output conversion, 8-bit frames widened ×257).
 */
export type SourceStage = Omit<SceneStage, "working"> & {
  working: WorkingSpace;
};

/**
 * The source stage on one decoded frame, float64 on both backends: 16-bit
 * encoded samples → input transform → working space → the stage's grade
 * segments → display → straight RGBA8 (opaque). Byte-identical on Canvas and
 * WebGL by construction.
 *
 * Every stage operation is per pixel (`takeSourceStage`), so the frame is
 * processed in strips of whole rows (`stripPixels`, at least one row) with
 * a bounded working set instead of a float64 copy of the frame (about
 * 190 MiB at 4K); strips give the same bytes as one pass.
 */
export function sourceStagePixels(
  samples: Uint16Array,
  width: number,
  height: number,
  stage: SourceStage,
  out: Uint8ClampedArray | Uint16Array,
  stripPixels = SOURCE_STAGE_STRIP_PIXELS,
): void {
  // CG8 direct path: a Uint16Array receives 16-bit samples (one rounding,
  // opaque 65535); a legacy-srgb stage reads 8-bit frames widened ×257 as
  // encoded sRGB and runs no input or display conversion.
  const wide = out instanceof Uint16Array;
  const quantize = wide ? quantizeGrade16 : quantizeGrade;
  const opaque = wide ? 65535 : 255;
  const legacy = stage.working === "legacy-srgb";
  const sample = legacy
    ? (code: number) => code / 65535
    : compositionSceneSample;
  const input = legacy
    ? { toWorking: (v: Rgb): Rgb => v }
    : sourceTransform(stage.encoding, stage.working);
  // CG8: scene-referred sources may leave through an output transform and
  // enter through gamut compression; absent, the CG7 path is unchanged.
  const display: { apply(v: Rgb): Rgb } | null =
    stage.output === "none"
      ? null // CG8 preview view: working values as they are
      : stage.output
        ? { apply: workingToOutput(stage.working, stage.output) }
        : legacy
          ? null
          : conversionOp(workingEncoding(stage.working), "srgb");
  const compress = stage.gamutCompression
    ? workingGamutCompression(stage.working, stage.gamutCompression)
    : null;
  const segments = floatGradeSegments(
    stage.effects as unknown as RunMember[],
    false,
  ).map((segment) => ({ ...segment, ops: pointwiseOps(segment.ops) }));
  const view = endsInView(segments);
  const stripRows = Math.max(
    1,
    Math.min(height, Math.floor(stripPixels / width)),
  );
  const value = new Float64Array(width * stripRows * 3);
  const alpha = new Uint8Array(width * stripRows).fill(255);
  const at = (i: number): Rgb => [
    value[i * 3]!,
    value[i * 3 + 1]!,
    value[i * 3 + 2]!,
  ];
  const run = (ops: readonly FloatGradeOp[], v: Rgb) => {
    let o = v;
    for (const op of ops) o = op.apply(o);
    return o;
  };
  for (let top = 0; top < height; top += stripRows) {
    const rows = Math.min(stripRows, height - top);
    const first = top * width,
      count = rows * width;
    // Identical samples convert alike: memoize on the 48-bit code.
    let lastKey = -1,
      last: Rgb = [0, 0, 0];
    for (let i = 0; i < count; i++) {
      const at4 = (first + i) * 4;
      const r = samples[at4]!,
        g = samples[at4 + 1]!,
        b = samples[at4 + 2]!;
      const key = r * 4294967296 + g * 65536 + b;
      if (key !== lastKey) {
        last = input.toWorking([sample(r), sample(g), sample(b)]);
        if (compress) last = compress(last);
        lastKey = key;
      }
      value[i * 3] = last[0];
      value[i * 3 + 1] = last[1];
      value[i * 3 + 2] = last[2];
    }
    for (const segment of segments) {
      const k = segment.key;
      const key = k
        ? evaluateKey(k, width, rows, value, alpha, new Map() as KeyPlanes)
        : undefined;
      for (let i = 0; i < count; i++) {
        const a = at(i),
          b = run(segment.ops, a);
        const o = !k
          ? b
          : k.view
            ? keyView(k.view, key![i]!, b)
            : key![i]! > 0
              ? mixKeyed(a, b, key![i]!)
              : a;
        value[i * 3] = o[0];
        value[i * 3 + 1] = o[1];
        value[i * 3 + 2] = o[2];
      }
    }
    for (let i = 0; i < count; i++) {
      const v = view || !display ? at(i) : display.apply(at(i));
      const o = (first + i) * 4;
      out[o] = quantize(v[0]);
      out[o + 1] = quantize(v[1]);
      out[o + 2] = quantize(v[2]);
      out[o + 3] = opaque;
    }
  }
}

/**
 * CG7: a run that changes something, in a color-managed composition, enters
 * its working space from display (encoded sRGB) and leaves it again before
 * the one quantization, so its keys and operators see working values. A
 * view ends the run with the key or mask itself, which needs no conversion.
 */
function inWorkingSpace(
  segments: Segment[],
  space: WorkingSpace | undefined,
): Segment[] {
  if (!segments.length || !space || space === "legacy-srgb") return segments;
  const into = conversionOp("srgb", workingEncoding(space))!;
  const out = conversionOp(workingEncoding(space), "srgb")!;
  const first = segments[0]!;
  const result = first.key
    ? [{ key: null, ops: [into] }, ...segments]
    : [{ key: null, ops: [into, ...first.ops] }, ...segments.slice(1)];
  if (!endsInView(result)) result.push({ key: null, ops: [out] });
  return result;
}

/**
 * Texture samplers of a run in segments: 0–2 as the fused run, then each
 * key's, then the two base planes of each spatial op (by segment and op).
 */
function segmentTextures(segments: readonly Segment[]) {
  let next = 3;
  const keys = segments.map((segment): KeyTextures => {
    const k = segment.key;
    if (!k) return {};
    return {
      ...(k.window ? { window: next++ } : {}),
      ...(k.matte ? { matte: next++ } : {}),
      ...(k.spatial ? { mask: next++ } : {}),
    };
  });
  const details = segments.map((segment) =>
    segment.ops.map((op): DetailTextures | null =>
      op.spatial ? { slope: next++, intercept: next++ } : null,
    ),
  );
  if (next - 3 > MAX_RUN_KEY_TEXTURES)
    throw Error(
      "comp-grade-key-budget: one grade run reads at most 12 key textures (windows, mattes, finesse) and detail planes (two per grade.midtone-detail)",
    );
  return { keys, details };
}

/** Whether a run needs more than one fused pass over single pixels. */
const needsSegments = (segments: readonly Segment[]) =>
  segments.some((s) => s.key || s.ops.some((op) => op.spatial));

/**
 * The segmented run's fragment shader. With `stop`, a pass that ends early
 * and writes float bits instead: a key's clipped qualifier from its input, or
 * (`op`) the luma entering that spatial op of the segment.
 */
function segmentShader(
  segments: readonly Segment[],
  parts: readonly OpGlsl[][],
  keys: readonly ({ declare: string } | null)[],
  stop?: { readonly segment: number; readonly op?: number },
) {
  const body: string[] = [];
  for (const [j, segment] of segments.entries()) {
    if (j === stop?.segment) {
      if (stop.op === undefined) body.push(`pixel=kPack(k${j}Q(v));return;`);
      else
        body.push(
          ...parts[j]!.slice(0, stop.op).map((p) => p.call),
          "pixel=kPack(clamp(dot(v,LUMA),0.0,1.0));return;",
        );
      break;
    }
    const calls = parts[j]!.map((p) => p.call).join("\n  ");
    if (!segment.key) {
      body.push(calls, "touched=true;");
      continue;
    }
    body.push(`vec3 ka${j}=v;float kv${j}=k${j}(v);`, calls);
    if (segment.key.view)
      body.push(
        `v=kView(${segment.key.view.toFixed(1)},kv${j},v);touched=true;`,
      );
    else
      body.push(
        `if(kv${j}<=0.0)v=ka${j};else{if(kv${j}<1.0)v=ka${j}+(v-ka${j})*kv${j};touched=true;}`,
      );
  }
  const transparent = !stop
    ? "vec4(0.0)"
    : `kPack(${stop.op === undefined ? "0.0" : UNCOVERED_GLSL})`;
  const spatial = segments.some((s) => s.ops.some((op) => op.spatial));
  return `${GLSL_COMMON}
${KEY_GLSL}${spatial ? DETAIL_GLSL : ""}
${parts
  .flat()
  .map((p) => p.declare)
  .join("\n")}
${keys.flatMap((k) => (k ? [k.declare] : [])).join("\n")}
void main(){
  vec4 sourcePixel=texelFetch(source,ivec2(gl_FragCoord.xy),0);
  vec4 stored=floor(sourcePixel*255.0+0.5);
  if(stored.a<=0.0){pixel=${transparent};return;}
  vec3 v=stored.rgb/stored.a;
  bool touched=false;
  ${body.join("\n  ")}
  if(!touched){pixel=sourcePixel;return;}
  vec3 o=clamp(floor(v*255.0+0.5),0.0,255.0);
  pixel=bytes(vec4(o/255.0*sourcePixel.a,sourcePixel.a));
}`;
}

function renderSegmentsGpu(
  context: Parameters<CompositionEffectPlugin["renderGpu"]>[0],
  input: Parameters<CompositionEffectPlugin["renderGpu"]>[1],
  segments: readonly Segment[],
) {
  // Tables and LUTs as the unkeyed run packs them, in op order.
  const tables: Float32Array[] = [];
  const lutFloats: Float32Array[] = [];
  let lutLength = 0,
    index = 0;
  const { keys: textures, details } = segmentTextures(segments);
  const parts = segments.map((segment, j) =>
    segment.ops.map((op, o) => {
      if (op.spatial) {
        const i = index++;
        return op.glsl((name) => `g${i}${name}`, details[j]![o]!);
      }
      const rows = (op.tables ?? []).map((table) => tables.push(table) - 1);
      const lutBase = lutLength;
      if (op.lutFloats) {
        lutFloats.push(op.lutFloats);
        lutLength += op.lutFloats.length;
      }
      const i = index++;
      return op.glsl((name) => `g${i}${name}`, { rows, lutBase });
    }),
  );
  const keys = segments.map((s, j) =>
    s.key ? keyGlsl(j, s.key, textures[j]!) : null,
  );
  const uniforms = Object.assign(
    {},
    ...parts.flat().map((p) => p.uniforms),
    ...keys.map((k) => k?.uniforms ?? {}),
  ) as Uniforms;
  const owned: (typeof input)[] = [];
  try {
    const inputs = [input, input, input];
    if (tables.length) {
      const table = context.createSurface(CURVE_TABLE_SIZE, tables.length);
      owned.push(table);
      context.uploadBytes(table, curveTableBytes(tables));
      inputs[1] = table;
    }
    if (lutFloats.length) {
      const { bytes, width, height } = lutTextureBytes(lutFloats);
      const luts = context.createSurface(width, height);
      owned.push(luts);
      context.uploadBytes(luts, bytes);
      inputs[2] = luts;
    }
    for (const [j, segment] of segments.entries()) {
      const k = segment.key,
        at = textures[j]!;
      if (!k) continue;
      const layer = (slot: string) => {
        const surface = context.layers.get(slot);
        if (!surface)
          throw Error(`comp-effect-layer: grade.key "${k.id}" lost its input`);
        return surface;
      };
      const [windowSlot, matteSlot] = [
        k.window ? keySlots(k)[0]! : undefined,
        k.matte ? keySlots(k).at(-1)! : undefined,
      ];
      if (at.window !== undefined) inputs[at.window] = layer(windowSlot!);
      if (at.matte !== undefined) inputs[at.matte] = layer(matteSlot!);
      if (at.mask !== undefined) inputs[at.mask] = input;
    }
    // Every sampler the shader declares is bound before its plane exists.
    for (const at of details.flat())
      if (at) inputs[at.slope] = inputs[at.intercept] = input;
    /** Float bits of the run stopped early (see `segmentShader`). */
    const stopped = (stop: { segment: number; op?: number }) => {
      const plane = context.createSurface(input.width, input.height);
      context.pass(
        segmentShader(segments, parts, keys, stop),
        plane,
        inputs,
        uniforms,
      );
      return plane;
    };
    // In run order, so a later pass reads the earlier masks and planes.
    // Spatial keys: write each one's qualifier from its input, refine it,
    // then bind it. Spatial ops: the same with the luma entering them.
    for (const [j, segment] of segments.entries()) {
      const k = segment.key;
      if (k?.spatial) {
        const raw = stopped({ segment: j });
        const refined = refineMaskGpu(context, raw, k);
        if (refined !== raw) context.releaseSurface(raw);
        owned.push(refined);
        inputs[textures[j]!.mask!] = refined;
      }
      for (const [o, op] of segment.ops.entries()) {
        if (!op.spatial) continue;
        const { slope, intercept } = detailPlanesGpu(
          context,
          stopped({ segment: j, op: o }),
          input,
          op,
        );
        owned.push(slope, intercept);
        const at = details[j]![o]!;
        inputs[at.slope] = slope;
        inputs[at.intercept] = intercept;
      }
    }
    // Created last: the passes above need the scratch budget at 4K, where a
    // run without a detail op has four frames.
    const output = context.createSurface(input.width, input.height);
    context.pass(
      segmentShader(segments, parts, keys),
      output,
      inputs,
      uniforms,
    );
    return output;
  } finally {
    for (const surface of owned) context.releaseSurface(surface);
  }
}

function renderSegmentsCanvas(
  context: Parameters<NonNullable<CompositionEffectPlugin["renderCanvas"]>>[0],
  input: Parameters<NonNullable<CompositionEffectPlugin["renderCanvas"]>>[1],
  segments: readonly Segment[],
) {
  const output = context.createSurface(input.width, input.height);
  const { width, height } = input;
  const image = readRenderImageData(input.ctx, 0, 0, width, height);
  const data = image.data;
  const count = width * height;
  const alpha = new Uint8Array(count);
  const value = new Float64Array(count * 3);
  for (let i = 0; i < count; i++) {
    const a = (alpha[i] = data[i * 4 + 3]!);
    if (a)
      for (let c = 0; c < 3; c++)
        value[i * 3 + c] = stored(data[i * 4 + c]!, a) / a;
  }
  // Window and matte layers as premultiplied bytes (what the GPU reads).
  const planes = new Map<string, Uint8ClampedArray>();
  for (const segment of segments)
    for (const slot of segment.key ? keySlots(segment.key) : []) {
      const surface = context.layers?.get(slot);
      if (!surface)
        throw Error(
          `comp-effect-layer: grade.key "${segment.key!.id}" lost its input`,
        );
      const plane = readRenderImageData(surface.ctx, 0, 0, width, height).data;
      for (let i = 0; i < count; i++)
        for (let c = 0; c < 3; c++)
          plane[i * 4 + c] = stored(plane[i * 4 + c]!, plane[i * 4 + 3]!);
      planes.set(slot, plane);
    }
  const touched = new Uint8Array(count);
  const at = (i: number): Rgb => [
    value[i * 3]!,
    value[i * 3 + 1]!,
    value[i * 3 + 2]!,
  ];
  const put = (i: number, v: Rgb) => {
    value[i * 3] = v[0];
    value[i * 3 + 1] = v[1];
    value[i * 3 + 2] = v[2];
  };
  /** A segment's result per pixel, from the values as they are now. */
  const scopedResult = (ops: readonly GradeRunOp[]): ((i: number) => Rgb) => {
    if (!ops.some((op) => op.spatial)) {
      const pointwise = pointwiseOps(ops);
      return (i) => {
        let out = at(i);
        for (const op of pointwise) out = op.apply(out);
        return out;
      };
    }
    let frame: Float64Array = value;
    for (const op of ops) {
      if (op.spatial) {
        frame = applyDetailFrame(op, frame, alpha, width, height);
        continue;
      }
      const next = new Float64Array(frame);
      for (let i = 0; i < count; i++)
        if (alpha[i])
          next.set(
            op.apply([frame[i * 3]!, frame[i * 3 + 1]!, frame[i * 3 + 2]!]),
            i * 3,
          );
      frame = next;
    }
    return (i) => [frame[i * 3]!, frame[i * 3 + 1]!, frame[i * 3 + 2]!];
  };
  for (const segment of segments) {
    const k = segment.key;
    const result = scopedResult(segment.ops);
    if (!k) {
      for (let i = 0; i < count; i++)
        if (alpha[i]) {
          put(i, result(i));
          touched[i] = 1;
        }
      continue;
    }
    const key = evaluateKey(
      k,
      width,
      height,
      value,
      alpha,
      planes as KeyPlanes,
    );
    for (let i = 0; i < count; i++) {
      if (!alpha[i]) continue;
      const a = at(i),
        b = result(i);
      if (k.view) {
        put(i, keyView(k.view, key[i]!, b));
        touched[i] = 1;
      } else if (key[i]! > 0) {
        put(i, mixKeyed(a, b, key[i]!));
        touched[i] = 1;
      }
    }
  }
  for (let i = 0; i < count; i++)
    if (touched[i])
      for (let c = 0; c < 3; c++)
        data[i * 4 + c] = quantizeGrade(value[i * 3 + c]!);
  output.ctx.putImageData(image, 0, 0);
  return output;
}

function runPlugin(
  id: string,
  segmentsFor: (params: Params) => Segment[],
  optionalLayers: readonly string[] = [],
): CompositionEffectPlugin {
  const definition = compositionEffectDefinition(id)!;
  return {
    id,
    definition: optionalLayers.length
      ? { ...definition, optionalLayers }
      : definition,
    renderGpu(context, input, params) {
      const segments = segmentsFor(params);
      if (needsSegments(segments))
        return renderSegmentsGpu(context, input, segments);
      const output = context.createSurface(input.width, input.height);
      const ops = segments.flatMap((s) => pointwiseOps(s.ops));
      if (!ops.length) {
        context.pass(COPY_SHADER, output, [input]);
        return output;
      }
      const { fragment, uniforms, tables, lutFloats } = floatGradeShader(ops);
      if (!tables.length && !lutFloats.length) {
        context.pass(fragment, output, [input], uniforms);
        return output;
      }
      const inputs = [input, input];
      if (tables.length) {
        const table = context.createSurface(CURVE_TABLE_SIZE, tables.length);
        context.uploadBytes(table, curveTableBytes(tables));
        inputs[1] = table;
      }
      if (lutFloats.length) {
        const { bytes, width, height } = lutTextureBytes(lutFloats);
        const luts = context.createSurface(width, height);
        context.uploadBytes(luts, bytes);
        inputs.push(luts);
      }
      context.pass(fragment, output, inputs, uniforms);
      return output;
    },
    renderCanvas(context, input, params) {
      const segments = segmentsFor(params);
      if (needsSegments(segments))
        return renderSegmentsCanvas(context, input, segments);
      const output = context.createSurface(input.width, input.height);
      const ops = segments.flatMap((s) => pointwiseOps(s.ops));
      if (!ops.length) {
        output.ctx.drawImage(input.canvas, 0, 0);
        return output;
      }
      const image = readRenderImageData(
        input.ctx,
        0,
        0,
        input.width,
        input.height,
      );
      const data = image.data;
      for (let i = 0; i < data.length; i += 4) {
        const alpha = data[i + 3]!;
        if (!alpha) continue;
        const out = floatGradeBytes(ops, [
          stored(data[i]!, alpha) / alpha,
          stored(data[i + 1]!, alpha) / alpha,
          stored(data[i + 2]!, alpha) / alpha,
        ]);
        data[i] = out[0];
        data[i + 1] = out[1];
        data[i + 2] = out[2];
      }
      output.ctx.putImageData(image, 0, 0);
      return output;
    },
  };
}

/**
 * Effects whose op needs data beyond its parameters: those whose contract
 * declares asset slots (CG5: grade.lut's LUT) and keys (CG6: their layers,
 * placement and scope). They always run as a run, never as the lone kernel.
 */
const needsSource = (id: string) =>
  id === GRADE_KEY ||
  Object.keys(compositionEffectDefinition(id)?.requiresAssets ?? {}).length > 0;

const single = new Map<string, Readonly<CompositionEffectPlugin>>();
/** One `grade.*` effect alone: a run of length one. */
export function floatGradeKernel(
  id: string,
): Readonly<CompositionEffectPlugin> | undefined {
  if (!isFloatGradeEffect(id)) return undefined;
  let kernel = single.get(id);
  if (!kernel)
    single.set(
      id,
      (kernel = Object.freeze(
        runPlugin(id, (params) =>
          floatGradeSegments([{ effect: id, id, params }]),
        ),
      )),
    );
  return kernel;
}

/**
 * The run starting at `start` (consecutive `grade.*` effects without a
 * window; disabled effects inside it are skipped), as one plugin, or
 * undefined when `start` does not begin a run of two or more (a lone
 * `grade.lut` or `grade.key` is a run of one: it needs its effect's data).
 */
export function floatGradeRun(
  stack: readonly RenderEffect[],
  start: number,
): { plugin: Readonly<EffectRunPlugin>; end: number } | undefined {
  const first = stack[start];
  if (!first?.enabled || !isFloatGradeEffect(first.effect) || first.window)
    return undefined;
  const members: RenderEffect[] = [];
  let end = start;
  for (let i = start; i < stack.length; i++) {
    const effect = stack[i]!;
    if (!effect.enabled) {
      end = i;
      continue;
    }
    if (!isFloatGradeEffect(effect.effect) || effect.window) break;
    assertEffectVersion(
      effect,
      compositionEffectDefinition(effect.effect)!.version,
    );
    members.push(effect);
    end = i;
  }
  // A lone effect is a run in a color-managed composition: it needs the
  // working space conversions (CG7).
  if (
    members.length < 2 &&
    !members.some((m) => needsSource(m.effect)) &&
    !(first as OpSource).workingSpace
  )
    return undefined;
  // Key layer slots from the members' parameters (the segments, with their
  // ops, are built inside the stage so errors carry its location).
  const slots = members.flatMap((m) =>
    m.effect === GRADE_KEY
      ? [
          ...(m.params.window
            ? [keyLayerSlot(m.id, GRADE_KEY_WINDOW_SLOT)]
            : []),
          ...(m.inputs?.[GRADE_KEY_MATTE_SLOT] !== undefined
            ? [keyLayerSlot(m.id, GRADE_KEY_MATTE_SLOT)]
            : []),
        ]
      : [],
  );
  return {
    plugin: Object.freeze({
      ...runPlugin(
        first.effect,
        () => floatGradeSegments(members as unknown as RunMember[]),
        slots,
      ),
      // By member, not op: the budget stays put while an amount passes 0.
      ...(members.some((m) => isSpatialGradeEffect(m.effect))
        ? { scratchFrames: DETAIL_RUN_SCRATCH_FRAMES }
        : {}),
    }),
    end,
  };
}

/**
 * The enabled effects of a stack in order, with each run of two or more
 * `grade.*` effects collapsed to its first effect and the fused plugin that
 * stands in for the whole run (both backends walk stacks with this).
 */
export function* effectStages(stack: readonly RenderEffect[]): Generator<{
  effect: RenderEffect;
  run: Readonly<EffectRunPlugin> | undefined;
}> {
  for (let index = 0; index < stack.length; index++) {
    const effect = stack[index]!;
    if (!effect.enabled) continue;
    const run = floatGradeRun(stack, index);
    if (run) index = run.end;
    yield { effect, run: run?.plugin };
  }
}
