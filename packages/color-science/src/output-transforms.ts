/**
 * CG8: output transforms, float64 — scene-referred values → SDR display.
 *
 * - ACES 2.0 SDR 100-nit Rec.709 output transform (`aces2Output`), ported
 *   from OpenColorIO v2.4.2 (BSD-3-Clause, Copyright Contributors to the
 *   OpenColorIO Project): `src/OpenColorIO/ops/fixedfunction/ACES2/
 *   Transform.cpp` and `Common.h`, assembled as the builtin
 *   `ACES-OUTPUT - ACES2065-1_to_CIE-XYZ-D65 - SDR-100nit-REC709_2.0`
 *   (`transforms/builtins/ACES.cpp`, `ACES2_OUTPUT::Generate_output_transform`).
 *   Function and constant names follow that source so the two can be read
 *   side by side; OpenColorIO evaluates in float32, this port in float64.
 * - ACES 1.3 Reference Gamut Compression (`referenceGamutCompression`), the
 *   OpenColorIO builtin `ACES-LMT - ACES 1.3 Reference Gamut Compression`
 *   (`FixedFunctionOpCPU.cpp`, `Renderer_ACES_GamutComp13_Fwd`).
 *
 * Design: docs/color-grading-cg8-decisions.md § 3. Checked against
 * OpenColorIO vectors by tests/unit/color-science-output-transforms.test.ts.
 */
import { ColorScienceError } from "./errors.ts";
import {
  apply,
  diagonal,
  invert,
  multiply,
  type Mat3,
  type Rgb,
} from "./matrix.ts";
import {
  colorSpace,
  normalizedPrimaryMatrix,
  rgbConversionMatrix,
  type ColorSpace,
} from "./primaries.ts";
import {
  spaceConversion,
  workingEncoding,
  workingToDisplay,
  type WorkingSpace,
} from "./working-space.ts";

type Primaries = Pick<ColorSpace, "primaries" | "white">;
type Rgb3 = [number, number, number];

const lerpf = (a: number, b: number, t: number) => a + t * (b - a);
const copysign = (magnitude: number, sign: number) =>
  Object.is(sign, -0) || sign < 0 ? -Math.abs(magnitude) : Math.abs(magnitude);

// --- Constants (Common.h) ----------------------------------------------------

const PI = 3.14159265358979;
const HUE_LIMIT = 360;
const reference_luminance = 100;
const L_A = 100;
const Y_b = 20;
const surround: Rgb = [0.9, 0.59, 0.9]; // Dim surround
const J_scale = 100;
const cam_nl_Y_reference = 100;
const cam_nl_offset = 0.2713 * cam_nl_Y_reference;
const cam_nl_scale = 4 * cam_nl_Y_reference;

const chroma_compress = 2.4;
const chroma_compress_fact = 3.3;
const chroma_expand = 1.3;
const chroma_expand_fact = 0.69;
const chroma_expand_thr = 0.5;

const smooth_cusps = 0.12;
const smooth_m = 0.27;
const cusp_mid_blend = 1.3;
const focus_gain_blend = 0.3;
const focus_distance = 1.35;
const focus_distance_scaling = 1.75;
const compression_threshold = 0.75;

const gammaMinimum = 0;
const gammaMaximum = 5;
const gammaSearchStep = 0.4;
const gammaAccuracy = 1e-5;

const cuspCornerCount = 6;
const totalCornerCount = cuspCornerCount + 2;
const reach_cusp_tolerance = 1e-3;
const display_cusp_tolerance = 1e-7;

/** CAM16's RGB primaries (Common.h `CAM16::primaries`). */
const CAM16: Primaries = {
  primaries: { r: [0.8336, 0.1735], g: [2.3854, -1.4659], b: [0.087, -0.125] },
  white: [0.333, 0.333],
};

// Tables: 360 nominal entries at indices 1–360 plus one wrap entry each side.
const NOMINAL_SIZE = 360;
const TOTAL_SIZE = NOMINAL_SIZE + 2;
const FIRST_NOMINAL = 1;
const UPPER_WRAP = FIRST_NOMINAL + NOMINAL_SIZE; // 361
const LAST_NOMINAL = UPPER_WRAP - 1; // 360
const LOWER_WRAP = 0;

const toRadians = (v: number) => (PI * v) / 180;
const fromRadiansWrapped = (v: number) => {
  const y = (180 * v) / PI;
  return y < 0 ? y + HUE_LIMIT : y;
};

// --- CAM (Transform.cpp) -----------------------------------------------------

type JMhParams = {
  MATRIX_RGB_to_CAM16_c: Mat3;
  MATRIX_CAM16_c_to_RGB: Mat3;
  MATRIX_cone_response_to_Aab: Mat3;
  MATRIX_Aab_to_cone_response: Mat3;
  F_L_n: number;
  cz: number;
  inv_cz: number;
  A_w_J: number;
  inv_A_w_J: number;
};

const compressionFwd = (Rc: number) => {
  const F_L_Y = Math.pow(Rc, 0.42);
  return F_L_Y / (cam_nl_offset + F_L_Y);
};
const compressionInv = (Ra: number) => {
  const Ra_lim = Math.min(Ra, 0.99);
  const F_L_Y = (cam_nl_offset * Ra_lim) / (1 - Ra_lim);
  return Math.pow(F_L_Y, 1 / 0.42);
};
const signedCompressionFwd = (v: number) =>
  copysign(compressionFwd(Math.abs(v)), v);
const signedCompressionInv = (v: number) =>
  copysign(compressionInv(Math.abs(v)), v);

const achromaticToJ = (A: number, cz: number) => J_scale * Math.pow(A, cz);
const JToAchromatic = (J: number, inv_cz: number) =>
  Math.pow(J * (1 / J_scale), inv_cz);

const AToY = (A: number, p: JMhParams) => compressionInv(p.A_w_J * A) / p.F_L_n;
const YToJAbs = (absY: number, p: JMhParams) =>
  achromaticToJ(compressionFwd(absY * p.F_L_n) * p.inv_A_w_J, p.cz);
const YToJ = (Y: number, p: JMhParams) => copysign(YToJAbs(Math.abs(Y), p), Y);

function RGBToAab(RGB: Rgb, p: JMhParams): Rgb3 {
  const m = apply(p.MATRIX_RGB_to_CAM16_c, RGB);
  return apply(p.MATRIX_cone_response_to_Aab, [
    signedCompressionFwd(m[0]),
    signedCompressionFwd(m[1]),
    signedCompressionFwd(m[2]),
  ]);
}

function AabToJMh(Aab: Rgb, p: JMhParams): Rgb3 {
  if (Aab[0] <= 0) return [0, 0, 0];
  const J = achromaticToJ(Aab[0], p.cz);
  const M = Math.sqrt(Aab[1] * Aab[1] + Aab[2] * Aab[2]);
  const h = fromRadiansWrapped(Math.atan2(Aab[2], Aab[1]));
  return [J, M, h];
}

const RGBToJMh = (RGB: Rgb, p: JMhParams) => AabToJMh(RGBToAab(RGB, p), p);

function JMhToAab(JMh: Rgb, cos_hr: number, sin_hr: number, p: JMhParams): Rgb {
  return [JToAchromatic(JMh[0], p.inv_cz), JMh[1] * cos_hr, JMh[1] * sin_hr];
}

function AabToRGB(Aab: Rgb, p: JMhParams): Rgb3 {
  const a = apply(p.MATRIX_Aab_to_cone_response, Aab);
  return apply(p.MATRIX_CAM16_c_to_RGB, [
    signedCompressionInv(a[0]),
    signedCompressionInv(a[1]),
    signedCompressionInv(a[2]),
  ]);
}

function JMhToRGB(JMh: Rgb, p: JMhParams): Rgb3 {
  const h = toRadians(JMh[2]);
  return AabToRGB(JMhToAab(JMh, Math.cos(h), Math.sin(h), p), p);
}

const modelGamma = () =>
  surround[1] * (1.48 + Math.sqrt(Y_b / reference_luminance));

/** RGB → XYZ normalized to the space's white (OpenColorIO `RGBtoXYZ_f33`). */
const rgbToXyz = (c: Primaries) =>
  normalizedPrimaryMatrix(c.primaries, c.white);

function initJMhParams(prims: Primaries): JMhParams {
  const base_cone_response_to_Aab: Mat3 = [
    2,
    1,
    1 / 20,
    1,
    -12 / 11,
    1 / 11,
    1 / 9,
    1 / 9,
    -2 / 9,
  ];
  const MATRIX_16 = invert(rgbToXyz(CAM16));
  const RGB_to_XYZ = rgbToXyz(prims);
  const XYZ_w = apply(RGB_to_XYZ, [
    reference_luminance,
    reference_luminance,
    reference_luminance,
  ]);
  const Y_W = XYZ_w[1];
  const RGB_w = apply(MATRIX_16, XYZ_w);

  const K = 1 / (5 * L_A + 1);
  const K4 = K * K * K * K;
  const F_L =
    0.2 * K4 * (5 * L_A) + 0.1 * Math.pow(1 - K4, 2) * Math.pow(5 * L_A, 1 / 3);
  const F_L_n = F_L / reference_luminance;
  const cz = modelGamma();
  const inv_cz = 1 / cz;

  const D_RGB: Rgb = [
    (F_L_n * Y_W) / RGB_w[0],
    (F_L_n * Y_W) / RGB_w[1],
    (F_L_n * Y_W) / RGB_w[2],
  ];
  const RGB_WC: Rgb = [
    D_RGB[0] * RGB_w[0],
    D_RGB[1] * RGB_w[1],
    D_RGB[2] * RGB_w[2],
  ];
  const RGB_AW: Rgb = [
    signedCompressionFwd(RGB_WC[0]),
    signedCompressionFwd(RGB_WC[1]),
    signedCompressionFwd(RGB_WC[2]),
  ];
  const cone_response_to_Aab = multiply(
    diagonal([cam_nl_scale, cam_nl_scale, cam_nl_scale]),
    base_cone_response_to_Aab,
  );
  const A_w =
    cone_response_to_Aab[0]! * RGB_AW[0] +
    cone_response_to_Aab[1]! * RGB_AW[1] +
    cone_response_to_Aab[2]! * RGB_AW[2];
  const A_w_J = compressionFwd(F_L);

  const RGB_to_CAM16 = multiply(
    multiply(MATRIX_16, RGB_to_XYZ),
    diagonal([reference_luminance, reference_luminance, reference_luminance]),
  );
  const MATRIX_RGB_to_CAM16_c = multiply(diagonal(D_RGB), RGB_to_CAM16);
  const k = 43 * surround[2];
  const c = cone_response_to_Aab;
  const MATRIX_cone_response_to_Aab: Mat3 = [
    c[0]! / A_w,
    c[1]! / A_w,
    c[2]! / A_w,
    c[3]! * k,
    c[4]! * k,
    c[5]! * k,
    c[6]! * k,
    c[7]! * k,
    c[8]! * k,
  ];
  return {
    MATRIX_RGB_to_CAM16_c,
    MATRIX_CAM16_c_to_RGB: invert(MATRIX_RGB_to_CAM16_c),
    MATRIX_cone_response_to_Aab,
    MATRIX_Aab_to_cone_response: invert(MATRIX_cone_response_to_Aab),
    F_L_n,
    cz,
    inv_cz,
    A_w_J,
    inv_A_w_J: 1 / A_w_J,
  };
}

// --- Tonescale and chroma compression ------------------------------------------

type ToneScaleParams = {
  n: number;
  n_r: number;
  g: number;
  t_1: number;
  c_t: number;
  s_2: number;
  u_2: number;
  m_2: number;
  forward_limit: number;
  inverse_limit: number;
  log_peak: number;
};

function initToneScaleParams(peakLuminance: number): ToneScaleParams {
  const n = peakLuminance;
  const n_r = 100;
  const g = 1.15;
  const c = 0.18;
  const c_d = 10.013;
  const w_g = 0.14;
  const t_1 = 0.04;
  const r_hit_min = 128;
  const r_hit_max = 896;
  const r_hit =
    r_hit_min +
    (r_hit_max - r_hit_min) * (Math.log(n / n_r) / Math.log(10000 / 100));
  const m_0 = n / n_r;
  const m_1 = 0.5 * (m_0 + Math.sqrt(m_0 * (m_0 + 4 * t_1)));
  const u = Math.pow(r_hit / m_1 / (r_hit / m_1 + 1), g);
  const m = m_1 / u;
  const w_i = Math.log(n / 100) / Math.log(2);
  const c_t = (c_d / n_r) * (1 + w_i * w_g);
  const g_ip = 0.5 * (c_t + Math.sqrt(c_t * (c_t + 4 * t_1)));
  const g_ipp2 =
    -(m_1 * Math.pow(g_ip / m, 1 / g)) / (Math.pow(g_ip / m, 1 / g) - 1);
  const w_2 = c / g_ipp2;
  const s_2 = w_2 * m_1 * reference_luminance;
  const u_2 = Math.pow(r_hit / m_1 / (r_hit / m_1 + w_2), g);
  const m_2 = m_1 / u_2;
  return {
    n,
    n_r,
    g,
    t_1,
    c_t,
    s_2,
    u_2,
    m_2,
    forward_limit: 8 * r_hit,
    inverse_limit: n / (u_2 * n_r),
    log_peak: Math.log10(n / n_r),
  };
}

function acesTonescaleFwd(Y_in: number, pt: ToneScaleParams) {
  const f = pt.m_2 * Math.pow(Y_in / (Y_in + pt.s_2), pt.g);
  return Math.max(0, (f * f) / (f + pt.t_1)) * pt.n_r;
}

function tonescaleAToJFwd(A: number, p: JMhParams, pt: ToneScaleParams) {
  return copysign(YToJAbs(acesTonescaleFwd(AToY(A, p), pt), p), A);
}

type ChromaCompressParams = {
  sat: number;
  sat_thr: number;
  compr: number;
  chroma_compress_scale: number;
};

function initChromaCompressParams(
  peakLuminance: number,
  ts: ToneScaleParams,
): ChromaCompressParams {
  return {
    sat: Math.max(
      0.2,
      chroma_expand - chroma_expand * chroma_expand_fact * ts.log_peak,
    ),
    sat_thr: chroma_expand_thr / ts.n,
    compr:
      chroma_compress + chroma_compress * chroma_compress_fact * ts.log_peak,
    chroma_compress_scale: Math.pow(0.03379 * peakLuminance, 0.30596) - 0.45135,
  };
}

function chromaCompressNorm(cos1: number, sin1: number, scale: number) {
  const cos2 = 2 * cos1 * cos1 - 1;
  const sin2 = 2 * cos1 * sin1;
  const cos3 = 4 * cos1 * cos1 * cos1 - 3 * cos1;
  const sin3 = 3 * sin1 - 4 * sin1 * sin1 * sin1;
  const M =
    11.34072 * cos1 +
    16.46899 * cos2 +
    7.8838 * cos3 +
    14.66441 * sin1 +
    -6.37224 * sin2 +
    9.19364 * sin3 +
    77.12896;
  return M * scale;
}

function toeFwd(x: number, limit: number, k1_in: number, k2_in: number) {
  if (x > limit) return x;
  const k2 = Math.max(k2_in, 0.001);
  const k1 = Math.sqrt(k1_in * k1_in + k2 * k2);
  const k3 = (limit + k1) / (limit + k2);
  const minus_b = k3 * x - k1;
  const minus_ac = k2 * k3 * x;
  return 0.5 * (minus_b + Math.sqrt(minus_b * minus_b + 4 * minus_ac));
}

type Resolved = {
  limit_J_max: number;
  model_gamma_inv: number;
  reachMaxM: number;
};

function chromaCompressFwd(
  JMh: Rgb,
  J_ts: number,
  Mnorm: number,
  pr: Resolved,
  pc: ChromaCompressParams,
): Rgb3 {
  const [J, M, h] = JMh;
  let M_cp = M;
  if (M !== 0) {
    const nJ = J_ts / pr.limit_J_max;
    const snJ = Math.max(0, 1 - nJ);
    const limit = (Math.pow(nJ, pr.model_gamma_inv) * pr.reachMaxM) / Mnorm;
    M_cp = M * Math.pow(J_ts / J, pr.model_gamma_inv);
    M_cp = M_cp / Mnorm;
    M_cp =
      limit -
      toeFwd(
        limit - M_cp,
        limit - 0.001,
        snJ * pc.sat,
        Math.sqrt(nJ * nJ + pc.sat_thr),
      );
    M_cp = toeFwd(M_cp, limit, nJ * pc.compr, snJ);
    M_cp = M_cp * Mnorm;
  }
  return [J_ts, M_cp, h];
}

// --- Gamut compression ---------------------------------------------------------

type Table1D = Float64Array; // TOTAL_SIZE entries
type Table3D = Float64Array; // TOTAL_SIZE × 3

function makeReachMTable(params: JMhParams, limit_J_max: number): Table1D {
  const table = new Float64Array(TOTAL_SIZE);
  for (let i = 0; i < NOMINAL_SIZE; i++) {
    const hue = i;
    const search_range = 50;
    const search_maximum = 1300;
    let low = 0;
    let high = low + search_range;
    let outside = false;
    const below = (M: number) =>
      JMhToRGB([limit_J_max, M, hue], params).some((v) => v < 0);
    while (!outside && high < search_maximum) {
      outside = below(high);
      if (!outside) {
        low = high;
        high = high + search_range;
      }
    }
    while (high - low > 1e-2) {
      const sampleM = (high + low) / 2;
      if (below(sampleM)) high = sampleM;
      else low = sampleM;
    }
    table[i + FIRST_NOMINAL] = high;
  }
  table[LOWER_WRAP] = table[LAST_NOMINAL]!;
  table[UPPER_WRAP] = table[FIRST_NOMINAL]!;
  return table;
}

function reachMFromTable(h: number, table: Table1D) {
  // A hue that rounds to 360 would read past the table (undefined in the
  // C++ source); it is the same hue as 0 and the wrap entry covers it.
  const base = Math.min(Math.trunc(h), NOMINAL_SIZE - 1);
  const t = h - base;
  const i_lo = base + FIRST_NOMINAL;
  return lerpf(table[i_lo]!, table[i_lo + 1]!, t);
}

const unitCubeCuspCorner = (corner: number): Rgb => [
  (corner + 1) % cuspCornerCount < 3 ? 1 : 0,
  (corner + 5) % cuspCornerCount < 3 ? 1 : 0,
  (corner + 3) % cuspCornerCount < 3 ? 1 : 0,
];
const scale3 = (s: number, v: Rgb): Rgb3 => [s * v[0], s * v[1], s * v[2]];

/** Rotate six corners so the lowest hue is at [1]; [0] and [7] wrap. */
function cycleCorners<T extends Rgb>(
  corners: T[],
  hues: (i: number) => number,
) {
  let min = 0;
  for (let i = 0; i < cuspCornerCount; i++) if (hues(i) < hues(min)) min = i;
  const out: Rgb3[] = new Array(totalCornerCount);
  for (let i = 0; i < cuspCornerCount; i++) {
    const c = corners[(i + min) % cuspCornerCount]!;
    out[i + 1] = [c[0], c[1], c[2]];
  }
  out[0] = [...out[cuspCornerCount]!];
  out[cuspCornerCount + 1] = [...out[1]!];
  return { out, min };
}

function limitingCuspCorners(params: JMhParams, peakLuminance: number) {
  const rgb: Rgb3[] = [],
    jmh: Rgb3[] = [];
  for (let i = 0; i < cuspCornerCount; i++) {
    rgb.push(
      scale3(peakLuminance / reference_luminance, unitCubeCuspCorner(i)),
    );
    jmh.push(RGBToJMh(rgb[i]!, params));
  }
  const hues = (i: number) => jmh[i]![2];
  const J = cycleCorners(jmh, hues).out;
  const R = cycleCorners(rgb, hues).out;
  J[0]![2] -= HUE_LIMIT;
  J[cuspCornerCount + 1]![2] += HUE_LIMIT;
  return { rgb: R, jmh: J };
}

function reachCorners(
  params: JMhParams,
  limitJ: number,
  maximum_source: number,
): Rgb3[] {
  const limitA = JToAchromatic(limitJ, params.inv_cz);
  const jmh: Rgb3[] = [];
  for (let i = 0; i < cuspCornerCount; i++) {
    const v = unitCubeCuspCorner(i);
    let lower = 0;
    let upper = maximum_source;
    while (upper - lower > reach_cusp_tolerance) {
      const test = (lower + upper) / 2;
      const A = RGBToAab(scale3(test, v), params)[0];
      if (A < limitA) lower = test;
      else upper = test;
      if (A === limitA) break;
    }
    jmh.push(RGBToJMh(scale3(upper, v), params));
  }
  const J = cycleCorners(jmh, (i) => jmh[i]![2]).out;
  J[0]![2] -= HUE_LIMIT;
  J[cuspCornerCount + 1]![2] += HUE_LIMIT;
  return J;
}

function sortedCubeHues(reach: Rgb3[], display: Rgb3[]) {
  const sorted: number[] = [];
  let r = 1,
    d = 1;
  while (r < cuspCornerCount + 1 || d < cuspCornerCount + 1) {
    const rh = reach[r]![2],
      dh = display[d]![2];
    if (rh === dh) {
      sorted.push(rh);
      r++;
      d++;
    } else if (rh < dh) {
      sorted.push(rh);
      r++;
    } else {
      sorted.push(dh);
      d++;
    }
  }
  return sorted;
}

function buildHueTable(sorted: number[]): Table1D {
  const table = new Float64Array(TOTAL_SIZE);
  const ideal_spacing = NOMINAL_SIZE / HUE_LIMIT;
  const samples_count = new Array<number>(2 * cuspCornerCount + 2).fill(0);
  let last_idx = Number.MAX_SAFE_INTEGER;
  let min_index = sorted[0] === 0 ? 0 : 1;
  // C++ std::round: half away from zero (hues here are non-negative).
  const round = (x: number) => Math.sign(x) * Math.round(Math.abs(x));
  for (let hue_idx = 0; hue_idx !== sorted.length; hue_idx++) {
    let nominal_idx = Math.min(
      Math.max(round(sorted[hue_idx]! * ideal_spacing), min_index),
      NOMINAL_SIZE - 1,
    );
    if (last_idx === nominal_idx) {
      if (
        hue_idx > 1 &&
        samples_count[hue_idx - 2] !== samples_count[hue_idx - 1]! - 1
      )
        samples_count[hue_idx - 1] = samples_count[hue_idx - 1]! - 1;
      else nominal_idx = nominal_idx + 1;
    }
    samples_count[hue_idx] = Math.min(nominal_idx, NOMINAL_SIZE - 1);
    last_idx = min_index = nominal_idx;
  }
  const interval = (
    samples: number,
    lower: number,
    upper: number,
    base: number,
  ) => {
    if (samples < 0)
      throw new ColorScienceError("ACES 2.0 hue table: negative interval");
    const delta = (upper - lower) / samples;
    for (let i = 0; i !== samples; i++) table[base + i] = lower + i * delta;
  };
  let total = 0;
  let i = 0;
  interval(samples_count[i]!, 0, sorted[i]!, total + 1);
  total += samples_count[i]!;
  for (i = 1; i !== sorted.length; i++) {
    const samples = samples_count[i]! - samples_count[i - 1]!;
    interval(samples, sorted[i - 1]!, sorted[i]!, total + 1);
    total += samples;
  }
  interval(NOMINAL_SIZE - total, sorted[i - 1]!, HUE_LIMIT, total + 1);
  table[LOWER_WRAP] = table[LAST_NOMINAL]! - HUE_LIMIT;
  table[UPPER_WRAP] = table[FIRST_NOMINAL]! + HUE_LIMIT;
  return table;
}

function displayCuspForHue(
  hue: number,
  rgb: Rgb3[],
  jmh: Rgb3[],
  params: JMhParams,
  previous: [number, number],
): [number, number] {
  let upper_corner = 1;
  for (let i = upper_corner; i !== totalCornerCount; i++)
    if (jmh[i]![2] > hue) {
      upper_corner = i;
      break;
    }
  const lower_corner = upper_corner - 1;
  if (jmh[lower_corner]![2] === hue)
    return [jmh[lower_corner]![0], jmh[lower_corner]![1]];
  const lo = rgb[lower_corner]!,
    hi = rgb[upper_corner]!;
  const lerp3 = (t: number): Rgb => [
    lerpf(lo[0], hi[0], t),
    lerpf(lo[1], hi[1], t),
    lerpf(lo[2], hi[2], t),
  ];
  let lower_t = upper_corner === previous[0] ? previous[1] : 0;
  let upper_t = 1;
  while (upper_t - lower_t > display_cusp_tolerance) {
    const sample_t = (lower_t + upper_t) / 2;
    const h = RGBToJMh(lerp3(sample_t), params)[2];
    if (h < jmh[lower_corner]![2]) upper_t = sample_t;
    else if (h >= jmh[upper_corner]![2]) lower_t = sample_t;
    else if (h > hue) upper_t = sample_t;
    else lower_t = sample_t;
  }
  const sample_t = (lower_t + upper_t) / 2;
  const JMh = RGBToJMh(lerp3(sample_t), params);
  previous[0] = upper_corner;
  previous[1] = sample_t;
  return [JMh[0], JMh[1]];
}

function buildCuspTable(
  hueTable: Table1D,
  rgb: Rgb3[],
  jmh: Rgb3[],
  params: JMhParams,
): Table3D {
  const table = new Float64Array(TOTAL_SIZE * 3);
  const previous: [number, number] = [0, 0];
  for (let i = FIRST_NOMINAL; i !== UPPER_WRAP; i++) {
    const hue = hueTable[i]!;
    const [J, M] = displayCuspForHue(hue, rgb, jmh, params, previous);
    table[i * 3] = J;
    table[i * 3 + 1] = M * (1 + smooth_m * smooth_cusps);
    table[i * 3 + 2] = hue;
  }
  table[LOWER_WRAP * 3] = table[LAST_NOMINAL * 3]!;
  table[LOWER_WRAP * 3 + 1] = table[LAST_NOMINAL * 3 + 1]!;
  table[LOWER_WRAP * 3 + 2] = hueTable[LOWER_WRAP]!;
  table[UPPER_WRAP * 3] = table[FIRST_NOMINAL * 3]!;
  table[UPPER_WRAP * 3 + 1] = table[FIRST_NOMINAL * 3 + 1]!;
  table[UPPER_WRAP * 3 + 2] = hueTable[UPPER_WRAP]!;
  return table;
}

function getFocusGain(
  J: number,
  analytical_threshold: number,
  limit_J_max: number,
  focus_dist: number,
) {
  let gain = limit_J_max * focus_dist;
  if (J > analytical_threshold) {
    let adjustment = Math.log10(
      (limit_J_max - analytical_threshold) / Math.max(0.0001, limit_J_max - J),
    );
    adjustment = adjustment * adjustment + 1;
    gain = gain * adjustment;
  }
  return gain;
}

function solveJIntersect(
  J: number,
  M: number,
  focusJ: number,
  maxJ: number,
  slope_gain: number,
) {
  const M_scaled = M / slope_gain;
  const a = M_scaled / focusJ;
  if (J < focusJ) {
    const b = 1 - M_scaled;
    const c = -J;
    const root = Math.sqrt(b * b - 4 * a * c);
    return (-2 * c) / (b + root);
  }
  const b = -(1 + M_scaled + maxJ * a);
  const c = maxJ * M_scaled + J;
  const root = Math.sqrt(b * b - 4 * a * c);
  return (-2 * c) / (b - root);
}

function sminScaled(a: number, b: number, scale_reference: number) {
  const s_scaled = smooth_cusps * scale_reference;
  const h = Math.max(s_scaled - Math.abs(a - b), 0) / s_scaled;
  return Math.min(a, b) - h * h * h * s_scaled * (1 / 6);
}

function compressionVectorSlope(
  intersectJ: number,
  focusJ: number,
  limitJmax: number,
  slope_gain: number,
) {
  const direction_scaler =
    intersectJ < focusJ ? intersectJ : limitJmax - intersectJ;
  return (direction_scaler * (intersectJ - focusJ)) / (focusJ * slope_gain);
}

function lineBoundaryIntersectionM(
  J_axis_intersect: number,
  slope: number,
  inv_gamma: number,
  J_max: number,
  M_max: number,
  J_intersection_reference: number,
) {
  const normalised_J = J_axis_intersect / J_intersection_reference;
  const shifted = J_intersection_reference * Math.pow(normalised_J, inv_gamma);
  return (shifted * M_max) / (J_max - slope * M_max);
}

function gamutBoundaryIntersection(
  JM_cusp: readonly [number, number],
  J_max: number,
  gamma_top_inv: number,
  gamma_bottom_inv: number,
  J_intersect_source: number,
  slope: number,
  J_intersect_cusp: number,
) {
  const lower = lineBoundaryIntersectionM(
    J_intersect_source,
    slope,
    gamma_bottom_inv,
    JM_cusp[0],
    JM_cusp[1],
    J_intersect_cusp,
  );
  const upper = lineBoundaryIntersectionM(
    J_max - J_intersect_source,
    -slope,
    gamma_top_inv,
    J_max - JM_cusp[0],
    JM_cusp[1],
    J_max - J_intersect_cusp,
  );
  return sminScaled(lower, upper, JM_cusp[1]);
}

function remapMFwd(
  M: number,
  gamut_boundary_M: number,
  reach_boundary_M: number,
) {
  const boundary_ratio = gamut_boundary_M / reach_boundary_M;
  const proportion = Math.max(boundary_ratio, compression_threshold);
  const threshold = proportion * gamut_boundary_M;
  if (M <= threshold || proportion >= 1) return M;
  const m_offset = M - threshold;
  const gamut_offset = gamut_boundary_M - threshold;
  const reach_offset = reach_boundary_M - threshold;
  const scale = reach_offset / (reach_offset / gamut_offset - 1);
  const nd = m_offset / scale;
  return threshold + (scale * nd) / (1 + nd);
}

type GamutCompressParams = {
  mid_J: number;
  focus_dist: number;
  lower_hull_gamma_inv: number;
  hue_linearity_search_range: [number, number];
  hue_table: Table1D;
  gamut_cusp_table: Table3D;
};
type HueDependant = {
  gamma_bottom_inv: number;
  JMcusp: [number, number];
  gamma_top_inv: number;
  focusJ: number;
  analytical_threshold: number;
};

const computeFocusJ = (cusp_J: number, mid_J: number, limit_J_max: number) =>
  lerpf(cusp_J, mid_J, Math.min(1, cusp_mid_blend - cusp_J / limit_J_max));

function lookupHueInterval(
  h: number,
  hues: Table1D,
  range: readonly [number, number],
) {
  let i = FIRST_NOMINAL + Math.trunc(h);
  let i_lo = Math.max(LOWER_WRAP, i + range[0]);
  let i_hi = Math.min(UPPER_WRAP, i + range[1]);
  while (i_lo + 1 < i_hi) {
    if (h > hues[i]!) i_lo = i;
    else i_hi = i;
    i = Math.trunc((i_lo + i_hi) / 2);
  }
  return Math.max(1, i_hi);
}

function hueDependant(
  hue: number,
  sr: Resolved,
  p: GamutCompressParams,
): HueDependant {
  const i_hi = lookupHueInterval(
    hue,
    p.hue_table,
    p.hue_linearity_search_range,
  );
  const h_lo = p.hue_table[i_hi - 1]!,
    h_hi = p.hue_table[i_hi]!;
  const t = (hue - h_lo) / (h_hi - h_lo);
  const g = p.gamut_cusp_table;
  const cusp: Rgb = [
    lerpf(g[(i_hi - 1) * 3]!, g[i_hi * 3]!, t),
    lerpf(g[(i_hi - 1) * 3 + 1]!, g[i_hi * 3 + 1]!, t),
    lerpf(g[(i_hi - 1) * 3 + 2]!, g[i_hi * 3 + 2]!, t),
  ];
  return {
    gamma_bottom_inv: p.lower_hull_gamma_inv,
    JMcusp: [cusp[0], cusp[1]],
    gamma_top_inv: cusp[2],
    focusJ: computeFocusJ(cusp[0], p.mid_J, sr.limit_J_max),
    analytical_threshold: lerpf(cusp[0], sr.limit_J_max, focus_gain_blend),
  };
}

function compressGamutFwd(
  JMh: Rgb,
  sr: Resolved,
  p: GamutCompressParams,
  hdp: HueDependant,
): Rgb3 {
  const [J, M, h] = JMh;
  const slope_gain = getFocusGain(
    J,
    hdp.analytical_threshold,
    sr.limit_J_max,
    p.focus_dist,
  );
  const J_intersect_source = solveJIntersect(
    J,
    M,
    hdp.focusJ,
    sr.limit_J_max,
    slope_gain,
  );
  const gamut_slope = compressionVectorSlope(
    J_intersect_source,
    hdp.focusJ,
    sr.limit_J_max,
    slope_gain,
  );
  const J_intersect_cusp = solveJIntersect(
    hdp.JMcusp[0],
    hdp.JMcusp[1],
    hdp.focusJ,
    sr.limit_J_max,
    slope_gain,
  );
  const gamut_boundary_M = gamutBoundaryIntersection(
    hdp.JMcusp,
    sr.limit_J_max,
    hdp.gamma_top_inv,
    hdp.gamma_bottom_inv,
    J_intersect_source,
    gamut_slope,
    J_intersect_cusp,
  );
  if (gamut_boundary_M <= 0) return [J, 0, h];
  const reachBoundaryM = lineBoundaryIntersectionM(
    J_intersect_source,
    gamut_slope,
    sr.model_gamma_inv,
    sr.limit_J_max,
    sr.reachMaxM,
    sr.limit_J_max,
  );
  const remapped_M = remapMFwd(M, gamut_boundary_M, reachBoundaryM);
  return [J_intersect_source + remapped_M * gamut_slope, remapped_M, h];
}

function gamutCompressFwd(
  JMh: Rgb,
  sr: Resolved,
  p: GamutCompressParams,
): Rgb3 {
  const [J, M, h] = JMh;
  if (J <= 0) return [0, 0, h];
  if (M <= 0 || J > sr.limit_J_max) return [J, 0, h];
  return compressGamutFwd(JMh, sr, p, hueDependant(h, sr, p));
}

function gammaTestData(
  JMcusp: readonly [number, number],
  hue: number,
  limit_J_max: number,
  mid_J: number,
  focus_dist: number,
) {
  const positions = [0.01, 0.1, 0.5, 0.8, 0.99];
  const analytical_threshold = lerpf(JMcusp[0], limit_J_max, focus_gain_blend);
  const focusJ = computeFocusJ(JMcusp[0], mid_J, limit_J_max);
  return positions.map((position) => {
    const testJ = lerpf(JMcusp[0], limit_J_max, position);
    const slope_gain = getFocusGain(
      testJ,
      analytical_threshold,
      limit_J_max,
      focus_dist,
    );
    const J_intersect_source = solveJIntersect(
      testJ,
      JMcusp[1],
      focusJ,
      limit_J_max,
      slope_gain,
    );
    return {
      hue,
      J_intersect_source,
      slope: compressionVectorSlope(
        J_intersect_source,
        focusJ,
        limit_J_max,
        slope_gain,
      ),
      J_intersect_cusp: solveJIntersect(
        JMcusp[0],
        JMcusp[1],
        focusJ,
        limit_J_max,
        slope_gain,
      ),
    };
  });
}

function makeUpperHullGamma(
  hueTable: Table1D,
  cusps: Table3D,
  peakLuminance: number,
  limit_J_max: number,
  mid_J: number,
  focus_dist: number,
  lower_hull_gamma_inv: number,
  limitParams: JMhParams,
) {
  const luminance_limit = peakLuminance / reference_luminance;
  for (let i = FIRST_NOMINAL; i !== UPPER_WRAP; i++) {
    const hue = hueTable[i]!;
    const JMcusp: [number, number] = [cusps[i * 3]!, cusps[i * 3 + 1]!];
    const data = gammaTestData(JMcusp, hue, limit_J_max, mid_J, focus_dist);
    const fits = (gamma: number) => {
      for (const d of data) {
        const M = gamutBoundaryIntersection(
          JMcusp,
          limit_J_max,
          1 / gamma,
          lower_hull_gamma_inv,
          d.J_intersect_source,
          d.slope,
          d.J_intersect_cusp,
        );
        const J = d.J_intersect_source + d.slope * M;
        const rgb = JMhToRGB([J, M, d.hue], limitParams);
        if (!rgb.some((v) => v > luminance_limit)) return false;
      }
      return true;
    };
    let low = gammaMinimum;
    let high = low + gammaSearchStep;
    let outside = false;
    while (!outside && high < gammaMaximum) {
      if (fits(high)) outside = true;
      else {
        low = high;
        high = high + gammaSearchStep;
      }
    }
    while (high - low > gammaAccuracy) {
      const test = (high + low) / 2;
      if (fits(test)) high = test;
      else low = test;
    }
    cusps[i * 3 + 2] = 1 / high;
  }
  cusps[LOWER_WRAP * 3 + 2] = cusps[LAST_NOMINAL * 3 + 2]!;
  cusps[UPPER_WRAP * 3 + 2] = cusps[FIRST_NOMINAL * 3 + 2]!;
}

function hueLinearitySearchRange(cusps: Table3D): [number, number] {
  const range: [number, number] = [0, 1];
  for (let i = FIRST_NOMINAL; i !== UPPER_WRAP; i++) {
    const pos = FIRST_NOMINAL + Math.trunc(cusps[i * 3 + 2]!);
    const delta = i - pos;
    range[0] = Math.min(range[0], delta);
    range[1] = Math.max(range[1], delta + 1);
  }
  return range;
}

// --- The ACES 2.0 output transform --------------------------------------------

/** ACES 2.0 SDR output parameters (the OpenColorIO builtin's). */
export type Aces2OutputParameters = {
  readonly peakLuminance: number;
  readonly limitingPrimaries: string;
};

export type Aces2Output = {
  readonly parameters: Aces2OutputParameters;
  /** ACES2065-1 → limiting-primaries display-linear RGB (1.0 = 100 cd/m²), unclamped. */
  fixedFunction(aces: Rgb): Rgb3;
  /**
   * The builtin's whole display rendering: ACES2065-1 → AP1 clamp → the
   * fixed function → clamp to [0, peak/100]. Display-linear, limiting
   * primaries. A NaN from the model (outside any reachable input) becomes 0.
   */
  render(aces: Rgb): Rgb3;
  /** The built tables, for diagnostics and tests. */
  readonly tables: {
    readonly limitJMax: number;
    readonly reachM: Float64Array;
    readonly hues: Float64Array;
    readonly cusps: Float64Array;
    readonly hueSearchRange: readonly [number, number];
  };
};

const AP0_TO_AP1 = rgbConversionMatrix("aces-ap0", "aces-ap1");
const AP1_TO_AP0 = invert(AP0_TO_AP1);

function primariesOf(id: string): Primaries {
  const s = colorSpace(id);
  return { primaries: s.primaries, white: s.white };
}

const built = new Map<string, Aces2Output>();

/**
 * The ACES 2.0 output transform for `peakLuminance` and a limiting gamut
 * (encoding primaries equal to the limiting ones, linear scale 1, no white
 * scaling: the SDR 100-nit Rec.709 builtin is `aces2Output(100, "bt709")`).
 * Tables are built once per parameter set and cached.
 */
export function aces2Output(
  peakLuminance = 100,
  limitingPrimaries = "bt709",
): Aces2Output {
  const key = `${peakLuminance}/${limitingPrimaries}`;
  const cached = built.get(key);
  if (cached) return cached;
  if (!(peakLuminance > 0) || !Number.isFinite(peakLuminance))
    throw new ColorScienceError("ACES 2.0 peak luminance must be positive");
  const pIn = initJMhParams(primariesOf("aces-ap0"));
  const pOut = initJMhParams(primariesOf(limitingPrimaries));
  const reach = initJMhParams(primariesOf("aces-ap1"));
  const t = initToneScaleParams(peakLuminance);
  const limit_J_max = YToJ(peakLuminance, pIn);
  const model_gamma_inv = 1 / modelGamma();
  const reachM = makeReachMTable(reach, limit_J_max);
  const c = initChromaCompressParams(peakLuminance, t);

  const mid_J = YToJ(t.c_t * reference_luminance, pIn);
  const focus_dist =
    focus_distance + focus_distance * focus_distance_scaling * t.log_peak;
  const lower_hull_gamma_inv = 1 / (1.14 + 0.07 * t.log_peak);
  const reachJMh = reachCorners(reach, limit_J_max, t.forward_limit);
  const limiting = limitingCuspCorners(pOut, peakLuminance);
  const hues = buildHueTable(sortedCubeHues(reachJMh, limiting.jmh));
  const cusps = buildCuspTable(hues, limiting.rgb, limiting.jmh, pOut);
  const hue_linearity_search_range = hueLinearitySearchRange(cusps);
  makeUpperHullGamma(
    hues,
    cusps,
    peakLuminance,
    limit_J_max,
    mid_J,
    focus_dist,
    lower_hull_gamma_inv,
    pOut,
  );
  const g: GamutCompressParams = {
    mid_J,
    focus_dist,
    lower_hull_gamma_inv,
    hue_linearity_search_range,
    hue_table: hues,
    gamut_cusp_table: cusps,
  };

  const fixedFunction = (RGBIn: Rgb): Rgb3 => {
    const Aab = RGBToAab(RGBIn, pIn);
    const JMh = AabToJMh(Aab, pIn);
    const rp: Resolved = {
      limit_J_max,
      model_gamma_inv,
      reachMaxM: reachMFromTable(JMh[2], reachM),
    };
    const h_rad = toRadians(JMh[2]);
    const cos_hr1 = Math.cos(h_rad);
    const sin_hr1 = Math.sin(h_rad);
    const Mnorm = chromaCompressNorm(cos_hr1, sin_hr1, c.chroma_compress_scale);
    const J_ts = tonescaleAToJFwd(Aab[0], pIn, t);
    const tonemapped = chromaCompressFwd(JMh, J_ts, Mnorm, rp, c);
    const compressed = gamutCompressFwd(tonemapped, rp, g);
    return AabToRGB(JMhToAab(compressed, cos_hr1, sin_hr1, pOut), pOut);
  };
  const upperBound =
    8 * (128 + 768 * (Math.log(peakLuminance / 100) / Math.log(10000 / 100)));
  const peak = peakLuminance / reference_luminance;
  const clamp = (v: number, hi: number) =>
    Number.isNaN(v) ? 0 : Math.min(hi, Math.max(0, v));
  const output: Aces2Output = {
    parameters: { peakLuminance, limitingPrimaries },
    fixedFunction,
    render(aces) {
      const ap1 = apply(AP0_TO_AP1, aces);
      const clamped: Rgb = [
        clamp(ap1[0], upperBound),
        clamp(ap1[1], upperBound),
        clamp(ap1[2], upperBound),
      ];
      const o = fixedFunction(apply(AP1_TO_AP0, clamped));
      return [clamp(o[0], peak), clamp(o[1], peak), clamp(o[2], peak)];
    },
    tables: {
      limitJMax: limit_J_max,
      reachM,
      hues,
      cusps,
      hueSearchRange: hue_linearity_search_range,
    },
  };
  built.set(key, output);
  return output;
}

// --- ACES 1.3 Reference Gamut Compression --------------------------------------

/** The published RGC parameters (limits, thresholds and power, CMY order). */
export const ACES_RGC_13 = {
  limit: [1.147, 1.264, 1.312],
  threshold: [0.815, 0.803, 0.88],
  power: 1.2,
} as const;

const rgcScale = (lim: number, thr: number, power: number) =>
  (lim - thr) /
  Math.pow(Math.pow((1 - thr) / (lim - thr), -power) - 1, 1 / power);
const RGC_SCALE: Rgb = [0, 1, 2].map((i) =>
  rgcScale(ACES_RGC_13.limit[i]!, ACES_RGC_13.threshold[i]!, ACES_RGC_13.power),
) as unknown as Rgb;

function rgcCompress(dist: number, thr: number, scale: number, power: number) {
  const nd = (dist - thr) / scale;
  const p = Math.pow(nd, power);
  return thr + (scale * nd) / Math.pow(1 + p, 1 / power);
}

function rgcChannel(val: number, ach: number, channel: 0 | 1 | 2) {
  if (ach === 0) return 0;
  const dist = (ach - val) / Math.abs(ach);
  const thr = ACES_RGC_13.threshold[channel];
  if (dist < thr) return val;
  const compressed = rgcCompress(
    dist,
    thr,
    RGC_SCALE[channel],
    ACES_RGC_13.power,
  );
  return ach - compressed * Math.abs(ach);
}

/** ACES 1.3 Reference Gamut Compression on ACES2065-1 (in AP1, as the builtin). */
export function referenceGamutCompression(aces: Rgb): Rgb3 {
  const v = apply(AP0_TO_AP1, aces);
  const ach = Math.max(v[0], v[1], v[2]);
  return apply(AP1_TO_AP0, [
    rgcChannel(v[0], ach, 0),
    rgcChannel(v[1], ach, 1),
    rgcChannel(v[2], ach, 2),
  ]);
}

// --- Composition output transforms (CG8 contract) -------------------------------

/**
 * A color-managed composition's output transform: `clip` is the CG7 display
 * transform (colorimetric, clip to 0–1); the ACES 2.0 transform tone-maps and
 * gamut-maps scene values to SDR Rec.709. Append only.
 */
export const OUTPUT_TRANSFORMS = [
  "clip",
  "aces-2.0-sdr-100nit-rec709",
] as const;
export type OutputTransformId = (typeof OUTPUT_TRANSFORMS)[number];

/** Scene-referred gamut compression applied after the input transform. */
export const GAMUT_COMPRESSIONS = ["none", "aces-rgc-1.3"] as const;
export type GamutCompressionId = (typeof GAMUT_COMPRESSIONS)[number];

const srgbEncode = (v: number) => {
  // sRGB (IEC 61966-2-1) on display-linear values already clamped to 0–1.
  return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
};

/**
 * Working values → encoded sRGB display values in [0, 1] through `transform`.
 * `clip` equals `workingToDisplay(space)` followed by the 0–1 clip (the CG7
 * view; the source stage keeps its own byte-identical path for it). NaN maps
 * to 0, so no non-finite value leaves.
 */
export function workingToOutput(
  space: WorkingSpace,
  transform: OutputTransformId,
): (v: Rgb) => Rgb3 {
  const clip = (x: number) =>
    Number.isNaN(x) ? 0 : Math.min(1, Math.max(0, x));
  if (transform === "clip") {
    const display = workingToDisplay(space);
    return (v) => {
      const o = display.apply(v);
      return [clip(o[0]), clip(o[1]), clip(o[2])];
    };
  }
  if (transform !== "aces-2.0-sdr-100nit-rec709")
    throw new ColorScienceError(`Unknown output transform "${transform}"`);
  if (space === "legacy-srgb")
    throw new ColorScienceError(
      "An output transform needs a color-managed working space",
    );
  const toAces = spaceConversion(workingEncoding(space), "aces2065-1");
  const ot = aces2Output(100, "bt709");
  return (v) => {
    const o = ot.render(toAces.apply(v));
    return [
      srgbEncode(clip(o[0])),
      srgbEncode(clip(o[1])),
      srgbEncode(clip(o[2])),
    ];
  };
}

/**
 * Working values → working values with the ACES 1.3 Reference Gamut
 * Compression applied in ACES2065-1 (`none`: null, nothing to run).
 */
export function workingGamutCompression(
  space: WorkingSpace,
  compression: GamutCompressionId,
): ((v: Rgb) => Rgb3) | null {
  if (compression === "none") return null;
  if (compression !== "aces-rgc-1.3")
    throw new ColorScienceError(`Unknown gamut compression "${compression}"`);
  if (space === "legacy-srgb")
    throw new ColorScienceError(
      "Gamut compression needs a color-managed working space",
    );
  const toAces = spaceConversion(workingEncoding(space), "aces2065-1");
  const fromAces = spaceConversion("aces2065-1", workingEncoding(space));
  return (v) => {
    const o = fromAces.apply(referenceGamutCompression(toAces.apply(v)));
    return [o[0], o[1], o[2]];
  };
}
