/**
 * Reference kernel for `stylize.grain` 2.0.0 (film grain plan, slice G1).
 *
 * Every per-pixel step is 32-bit integer arithmetic in a fixed order: hashing
 * wraps modulo 2³², and every signed intermediate is bounded below 2³¹ (see
 * `filmGrainBounds`). A GLSL ES 3.00 port using `highp int`/`uint` can therefore
 * reproduce these bytes exactly. Floating point appears only in
 * `filmGrainPlan`, which runs once per effect evaluation in JS and hands the
 * same integer tables to both backends.
 *
 * Pipeline: hashed white noise → Gaussian (Irwin–Hall, n = 8) → separable
 * integer blur (σ = size), optionally minus a wide blur (band-pass) →
 * normalise to 1σ = 256 → crossfade two grain epochs → mix shared and
 * per-channel fields (chroma) → scale by amount and the luma response →
 * add to straight color. Alpha is never changed and transparent pixels are
 * left untouched.
 */

export type FilmGrainParams = {
  amount: number;
  seed: number;
  evolution: number;
  size: number;
  chroma: number;
  response: number;
  bandpass: number;
};

/** Integer codes of the `response` presets. */
export const FILM_GRAIN_RESPONSE = { flat: 0, negative: 1, print: 2 } as const;

/** Piecewise-linear luma → strength curves (tunable in G6). */
const RESPONSE_POINTS: readonly (readonly (readonly [number, number])[])[] = [
  [
    [0, 1],
    [1, 1],
  ],
  [
    [0, 0.4],
    [0.35, 1],
    [0.7, 0.8],
    [1, 0.15],
  ],
  [
    [0, 0.15],
    [0.5, 1],
    [1, 0.15],
  ],
];

/** Normalised grain fields have this standard deviation. */
export const FILM_GRAIN_UNIT = 256;
/** Normalised fields are clamped to ±8σ before mixing. */
export const FILM_GRAIN_FIELD_LIMIT = 8 * FILM_GRAIN_UNIT;
/** `amount = 1` is a standard deviation of 10 % of full scale, in code values. */
export const FILM_GRAIN_AMOUNT_SIGMA = 0.1 * 255;
/** The band-pass blur is this many times wider than the grain blur. */
export const FILM_GRAIN_WIDE_RATIO = 4;
/** Bounds of the `size` parameter in composition pixels. */
export const FILM_GRAIN_SIZE = { min: 0.5, max: 8 } as const;

/** Each 1D kernel's integer weights sum to exactly this. */
const KERNEL_SUM = 4096;
/** Irwin–Hall over 8 hash bytes, centred: [-1020, 1020]. */
const NOISE_LIMIT = 1020;
const NOISE_VARIANCE = (8 * (256 * 256 - 1)) / 12;
const HORIZONTAL_SHIFT = 4;
const VERTICAL_SHIFT = 14;
const INT32_MAX = 2 ** 31 - 1;
/** |horizontal pass| ≤ 4096 · 1020, then rounded down by 2⁴. */
const HORIZONTAL_LIMIT =
  (KERNEL_SUM * NOISE_LIMIT + (1 << (HORIZONTAL_SHIFT - 1))) >>
  HORIZONTAL_SHIFT;
/** |field after both passes| ≤ 64 · 1020. */
const FIELD_RAW_LIMIT =
  (KERNEL_SUM * HORIZONTAL_LIMIT + (1 << (VERTICAL_SHIFT - 1))) >>
  VERTICAL_SHIFT;
const PLANE_SALT = 0x6a09e667;

export type FilmGrainPlan = {
  /** Fixed-point 1D Gaussian, odd length, centred at index `radius`. */
  readonly narrow: Int32Array;
  /** Band-pass kernel, present only when `band > 0`. */
  readonly wide: Int32Array | undefined;
  /** Band-pass strength, /256. */
  readonly band: number;
  /** Normalisation: `(d · scale + 2^(shift−1)) >> shift` has σ ≈ 256. */
  readonly scale: number;
  readonly shift: number;
  /** Chroma mix weights, /256: `mono² + channel² ≈ 256²`. */
  readonly mono: number;
  readonly channel: number;
  /** Variance-preserving crossfade weights, /256. `fade1 = 0` means one epoch. */
  readonly fade0: number;
  readonly fade1: number;
  /** Hash keys by epoch (1 or 2), then plane (0 shared, 1–3 R, G, B). */
  readonly keys: readonly (readonly number[])[];
  /** Grain σ at response 1, in 1/256 code values. */
  readonly sigma: number;
  /** 256-entry luma response, /256. */
  readonly response: Int32Array;
};

/** Counter-based hash (Jarzynski & Olano 2020, pcg3d); all words wrap mod 2³². */
function pcg3d(a: number, b: number, c: number, out: Uint32Array) {
  let x = (Math.imul(a, 1664525) + 1013904223) >>> 0;
  let y = (Math.imul(b, 1664525) + 1013904223) >>> 0;
  let z = (Math.imul(c, 1664525) + 1013904223) >>> 0;
  x = (x + Math.imul(y, z)) >>> 0;
  y = (y + Math.imul(z, x)) >>> 0;
  z = (z + Math.imul(x, y)) >>> 0;
  x = (x ^ (x >>> 16)) >>> 0;
  y = (y ^ (y >>> 16)) >>> 0;
  z = (z ^ (z >>> 16)) >>> 0;
  x = (x + Math.imul(y, z)) >>> 0;
  y = (y + Math.imul(z, x)) >>> 0;
  z = (z + Math.imul(x, y)) >>> 0;
  out[0] = x;
  out[1] = y;
  out[2] = z;
}

const byteSum = (word: number) =>
  (word & 255) + ((word >>> 8) & 255) + ((word >>> 16) & 255) + (word >>> 24);

/** Approximately Gaussian integer noise in [-1020, 1020] at an integer pixel. */
export function filmGrainNoise(x: number, y: number, key: number): number {
  const words = new Uint32Array(3);
  pcg3d(x >>> 0, y >>> 0, key, words);
  return byteSum(words[0]!) + byteSum(words[1]!) - NOISE_LIMIT;
}

export function filmGrainKey(seed: number, epoch: number, plane: number) {
  const words = new Uint32Array(3);
  pcg3d(seed >>> 0, epoch >>> 0, (plane + PLANE_SALT) >>> 0, words);
  return words[0]!;
}

/** Integer Gaussian with radius ⌈3σ⌉ whose weights sum to exactly 4096. */
export function filmGrainKernel(sigma: number): Int32Array {
  const radius = Math.ceil(3 * sigma);
  const raw = Array.from({ length: 2 * radius + 1 }, (_, i) =>
    Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)),
  );
  const total = raw.reduce((sum, value) => sum + value, 0);
  const weights = Int32Array.from(raw, (value) =>
    Math.round((value * KERNEL_SUM) / total),
  );
  weights[radius]! += KERNEL_SUM - weights.reduce((sum, w) => sum + w, 0);
  return weights;
}

function responseTable(preset: number): Int32Array {
  const points = RESPONSE_POINTS[preset];
  if (!points)
    throw Error(`comp-film-grain: unknown response preset ${preset}`);
  return Int32Array.from({ length: 256 }, (_, index) => {
    const x = index / 255;
    let i = 1;
    while (i < points.length - 1 && points[i]![0] < x) i++;
    const [x0, y0] = points[i - 1]!;
    const [x1, y1] = points[i]!;
    return Math.round(256 * (y0 + ((y1 - y0) * (x - x0)) / (x1 - x0)));
  });
}

/** Σ a[i]·b[i] with both kernels centred. */
function centredDot(a: Int32Array, b: Int32Array) {
  const ra = (a.length - 1) / 2,
    rb = (b.length - 1) / 2,
    r = Math.min(ra, rb);
  let sum = 0;
  for (let i = -r; i <= r; i++) sum += a[ra + i]! * b[rb + i]!;
  return sum;
}

function check(name: string, value: number, min: number, max: number) {
  if (!Number.isFinite(value) || value < min || value > max)
    throw Error(`comp-film-grain: ${name} must be within ${min}–${max}`);
}

/** All floating-point work, done once; both backends consume the result. */
export function filmGrainPlan(params: FilmGrainParams): FilmGrainPlan {
  check("amount", params.amount, 0, 1);
  check("size", params.size, FILM_GRAIN_SIZE.min, FILM_GRAIN_SIZE.max);
  check("chroma", params.chroma, 0, 1);
  check("bandpass", params.bandpass, 0, 1);
  check("evolution", params.evolution, -216000, 216000);
  check("seed", params.seed, 0, INT32_MAX);
  if (!Number.isInteger(params.seed) || !Number.isInteger(params.response))
    throw Error("comp-film-grain: seed and response must be integers");

  const narrow = filmGrainKernel(params.size);
  const band = Math.round(params.bandpass * 256);
  const wide = band
    ? filmGrainKernel(params.size * FILM_GRAIN_WIDE_RATIO)
    : undefined;

  // Variance of each blurred field in raw units: V·(Σw²)² / 2^36.
  const unit = 2 ** (2 * (HORIZONTAL_SHIFT + VERTICAL_SHIFT));
  const covariance = (a: Int32Array, b: Int32Array) =>
    (NOISE_VARIANCE * centredDot(a, b) ** 2) / unit;
  const beta = band / 256;
  const variance = wide
    ? covariance(narrow, narrow) -
      2 * beta * covariance(narrow, wide) +
      beta * beta * covariance(wide, wide)
    : covariance(narrow, narrow);
  const ratio = FILM_GRAIN_UNIT / Math.sqrt(variance);
  // The largest shift whose worst case still fits in int32.
  const differenceLimit =
    FIELD_RAW_LIMIT + ((band * FIELD_RAW_LIMIT + 128) >> 8);
  let shift = 1;
  while (
    shift < 24 &&
    differenceLimit * Math.round(ratio * 2 ** (shift + 1)) + 2 ** shift <=
      INT32_MAX
  )
    shift++;
  const scale = Math.round(ratio * 2 ** shift);

  const epoch = Math.floor(params.evolution);
  const weight = Math.floor((params.evolution - epoch) * 256);
  const hypotenuse = Math.hypot(256 - weight, weight);
  const planes = params.chroma > 0 ? [0, 1, 2, 3] : [0];
  const epochs = weight ? [epoch, epoch + 1] : [epoch];

  return {
    narrow,
    wide,
    band,
    scale,
    shift,
    mono: Math.round(256 * Math.sqrt(1 - params.chroma ** 2)),
    channel: Math.round(256 * params.chroma),
    fade0: Math.round((256 * (256 - weight)) / hypotenuse),
    fade1: Math.round((256 * weight) / hypotenuse),
    keys: epochs.map((e) =>
      planes.map((plane) => filmGrainKey(params.seed, e, plane)),
    ),
    sigma: Math.round(params.amount * FILM_GRAIN_AMOUNT_SIGMA * 256),
    response: responseTable(params.response),
  };
}

/** Worst-case magnitude of every signed intermediate; each must stay ≤ 2³¹−1. */
export function filmGrainBounds(plan: FilmGrainPlan) {
  const difference =
    FIELD_RAW_LIMIT + ((plan.band * FIELD_RAW_LIMIT + 128) >> 8);
  const mixed =
    (plan.mono * FILM_GRAIN_FIELD_LIMIT +
      plan.channel * FILM_GRAIN_FIELD_LIMIT +
      128) >>
    8;
  const scaled = (mixed * plan.sigma + 128) >> 8;
  return {
    horizontal: KERNEL_SUM * NOISE_LIMIT + (1 << (HORIZONTAL_SHIFT - 1)),
    vertical: KERNEL_SUM * HORIZONTAL_LIMIT + (1 << (VERTICAL_SHIFT - 1)),
    band: plan.band * FIELD_RAW_LIMIT + 128,
    normalise: difference * plan.scale + 2 ** (plan.shift - 1),
    crossfade: (plan.fade0 + plan.fade1) * FILM_GRAIN_FIELD_LIMIT + 128,
    mix: (plan.mono + plan.channel) * FILM_GRAIN_FIELD_LIMIT + 128,
    amount: mixed * plan.sigma + 128,
    response: scaled * 256 + 128,
  };
}

/** One blurred field over a rectangle, in raw units (64 × weighted mean noise). */
function blurredField(
  key: number,
  kernel: Int32Array,
  x0: number,
  y0: number,
  width: number,
  height: number,
): Int32Array {
  const radius = (kernel.length - 1) / 2;
  const rows = height + 2 * radius,
    span = width + 2 * radius;
  const words = new Uint32Array(3);
  const noise = new Int32Array(span);
  const horizontal = new Int32Array(rows * width);
  for (let row = 0; row < rows; row++) {
    const y = (y0 - radius + row) >>> 0;
    for (let col = 0; col < span; col++) {
      pcg3d((x0 - radius + col) >>> 0, y, key, words);
      noise[col] = byteSum(words[0]!) + byteSum(words[1]!) - NOISE_LIMIT;
    }
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let i = 0; i < kernel.length; i++) sum += kernel[i]! * noise[x + i]!;
      horizontal[row * width + x] =
        (sum + (1 << (HORIZONTAL_SHIFT - 1))) >> HORIZONTAL_SHIFT;
    }
  }
  const field = new Int32Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let i = 0; i < kernel.length; i++)
        sum += kernel[i]! * horizontal[(y + i) * width + x]!;
      field[y * width + x] =
        (sum + (1 << (VERTICAL_SHIFT - 1))) >> VERTICAL_SHIFT;
    }
  return field;
}

const clampField = (value: number) =>
  Math.max(-FILM_GRAIN_FIELD_LIMIT, Math.min(FILM_GRAIN_FIELD_LIMIT, value));

/** One plane, normalised to σ ≈ 256 and clamped to ±8σ. */
function normalisedField(
  plan: FilmGrainPlan,
  key: number,
  x0: number,
  y0: number,
  width: number,
  height: number,
): Int32Array {
  const field = blurredField(key, plan.narrow, x0, y0, width, height);
  const wide = plan.wide
    ? blurredField(key, plan.wide, x0, y0, width, height)
    : undefined;
  const round = 2 ** (plan.shift - 1);
  for (let i = 0; i < field.length; i++) {
    const difference = wide
      ? field[i]! - ((plan.band * wide[i]! + 128) >> 8)
      : field[i]!;
    field[i] = clampField((difference * plan.scale + round) >> plan.shift);
  }
  return field;
}

/**
 * Final grain per channel over a screen-space rectangle, σ ≈ 256 before amount
 * and response. One shared array when chroma is 0, else R, G and B arrays.
 * The values depend only on screen coordinates, never on the rectangle.
 */
export function filmGrainChannels(
  plan: FilmGrainPlan,
  x0: number,
  y0: number,
  width: number,
  height: number,
): Int32Array[] {
  const planes = plan.keys[0]!.map((_, plane) => {
    const first = normalisedField(
      plan,
      plan.keys[0]![plane]!,
      x0,
      y0,
      width,
      height,
    );
    if (!plan.fade1) return first;
    const second = normalisedField(
      plan,
      plan.keys[1]![plane]!,
      x0,
      y0,
      width,
      height,
    );
    for (let i = 0; i < first.length; i++)
      first[i] = clampField(
        (plan.fade0 * first[i]! + plan.fade1 * second[i]! + 128) >> 8,
      );
    return first;
  });
  if (planes.length === 1) return planes;
  const [shared, ...channels] = planes as [Int32Array, ...Int32Array[]];
  return channels.map((own) => {
    const mixed = new Int32Array(own.length);
    for (let i = 0; i < own.length; i++)
      mixed[i] = (plan.mono * shared[i]! + plan.channel * own[i]! + 128) >> 8;
    return mixed;
  });
}

/**
 * Add grain in place to straight (unpremultiplied) RGBA bytes whose top-left
 * pixel sits at screen coordinates (originX, originY). Alpha is unchanged;
 * pixels with alpha 0 are skipped.
 */
export function applyFilmGrain(
  plan: FilmGrainPlan,
  pixels: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  originX = 0,
  originY = 0,
): void {
  if (pixels.length !== width * height * 4)
    throw Error("comp-film-grain: pixel buffer does not match its size");
  if (!plan.sigma) return;
  const channels = filmGrainChannels(plan, originX, originY, width, height);
  for (let i = 0, p = 0; i < width * height; i++, p += 4) {
    if (!pixels[p + 3]) continue;
    const luma =
      (54 * pixels[p]! + 183 * pixels[p + 1]! + 19 * pixels[p + 2]! + 128) >> 8;
    const strength = plan.response[luma]!;
    for (let c = 0; c < 3; c++) {
      const grain = channels[channels.length === 1 ? 0 : c]![i]!;
      const scaled = (grain * plan.sigma + 128) >> 8;
      const delta = (((scaled * strength + 128) >> 8) + 128) >> 8;
      pixels[p + c] = Math.max(0, Math.min(255, pixels[p + c]! + delta));
    }
  }
}
