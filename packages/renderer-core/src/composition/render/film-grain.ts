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

/**
 * Interpolating a linear key gives values such as 6.999999999999999 for frame 7.
 * Treat float error as the whole number, so it does not crossfade two epochs.
 */
function snapEvolution(evolution: number): number {
  const whole = Math.round(evolution);
  return Math.abs(evolution - whole) < 1e-6 ? whole : evolution;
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

  const evolution = snapEvolution(params.evolution);
  const epoch = Math.floor(evolution);
  const weight = Math.floor((evolution - epoch) * 256);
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

const clampField = (value: number) =>
  Math.max(-FILM_GRAIN_FIELD_LIMIT, Math.min(FILM_GRAIN_FIELD_LIMIT, value));

/** One row of `filmGrainNoise`, starting at screen column `x0`. */
function noiseRow(out: Int32Array, x0: number, y: number, key: number) {
  const row = (Math.imul(y, 1664525) + 1013904223) | 0;
  const depth = (Math.imul(key, 1664525) + 1013904223) | 0;
  for (let i = 0; i < out.length; i++) {
    // pcg3d with its first two result words, on signed 32-bit integers.
    let x = (Math.imul(x0 + i, 1664525) + 1013904223) | 0;
    x = (x + Math.imul(row, depth)) | 0;
    let y1 = (row + Math.imul(depth, x)) | 0;
    let z = (depth + Math.imul(x, y1)) | 0;
    x ^= x >>> 16;
    y1 ^= y1 >>> 16;
    z ^= z >>> 16;
    x = (x + Math.imul(y1, z)) | 0;
    y1 = (y1 + Math.imul(z, x)) | 0;
    out[i] = byteSum(x) + byteSum(y1) - NOISE_LIMIT;
  }
}

/** Horizontal pass of one row. Kernels are symmetric, so mirrored taps pair up. */
function blurRow(
  noise: Int32Array,
  kernel: Int32Array,
  out: Int32Array,
  offset: number,
) {
  const radius = (kernel.length - 1) / 2,
    centre = kernel[radius]!;
  for (let x = 0; x < out.length; x++) {
    const at = x + offset;
    let sum = centre * noise[at]!;
    for (let i = 1; i <= radius; i++)
      sum += kernel[radius + i]! * (noise[at - i]! + noise[at + i]!);
    out[x] = (sum + (1 << (HORIZONTAL_SHIFT - 1))) >> HORIZONTAL_SHIFT;
  }
}

/** Vertical pass over blurred rows; `rowAt(d)` is the row `d` below the output. */
function blurColumns(
  rowAt: (distance: number) => Int32Array,
  kernel: Int32Array,
  out: Int32Array,
) {
  const radius = (kernel.length - 1) / 2,
    centre = kernel[radius]!,
    middle = rowAt(0);
  for (let x = 0; x < out.length; x++) out[x] = centre * middle[x]!;
  for (let i = 1; i <= radius; i++) {
    const weight = kernel[radius + i]!,
      above = rowAt(-i),
      below = rowAt(i);
    for (let x = 0; x < out.length; x++)
      out[x]! += weight * (above[x]! + below[x]!);
  }
  for (let x = 0; x < out.length; x++)
    out[x] = (out[x]! + (1 << (VERTICAL_SHIFT - 1))) >> VERTICAL_SHIFT;
}

const kernelRadius = (kernel: Int32Array | undefined) =>
  kernel ? (kernel.length - 1) / 2 : 0;

/** Rows of history one field keeps for each kernel, and its other row buffers. */
function fieldRows(plan: FilmGrainPlan) {
  const narrow = kernelRadius(plan.narrow),
    wide = kernelRadius(plan.wide),
    reach = Math.max(narrow, wide);
  return {
    reach,
    // Both blurs share one noise row, so the narrow rows wait for the wide ones.
    narrow: reach + narrow + 1,
    wide: plan.wide ? reach + wide + 1 : 0,
  };
}

/** Length of the `Int32Array` working buffer for rows of this width. */
export function filmGrainWorkLength(plan: FilmGrainPlan, width: number) {
  const rows = fieldRows(plan),
    planes = plan.keys[0]!.length,
    fields = planes * plan.keys.length;
  return (
    // Noise and history per field, plus its output row.
    fields * (width + 2 * rows.reach + (rows.narrow + rows.wide + 1) * width) +
    // One wide row shared by every field, and the mixed channels.
    width +
    (planes > 1 ? 3 * width : 0)
  );
}

/**
 * Grain rows from screen row `y0` downwards. Each call returns the next row for
 * each channel: one shared array when chroma is 0, else R, G and B. The arrays
 * are views of `work` that the next call overwrites. Only the rows the blur can
 * still reach are kept, so memory does not grow with the frame height.
 */
function grainRows(
  plan: FilmGrainPlan,
  x0: number,
  y0: number,
  width: number,
  work: Int32Array,
): () => Int32Array[] {
  const rows = fieldRows(plan);
  let used = 0;
  const take = (length: number) => work.subarray(used, (used += length));
  const wideRow = take(width);
  const round = 2 ** (plan.shift - 1);

  /** One plane of one epoch, normalised to σ ≈ 256 and clamped to ±8σ. */
  const field = (key: number) => {
    const noise = take(width + 2 * rows.reach);
    const ring = (count: number) =>
      Array.from({ length: count }, () => take(width));
    const narrow = ring(rows.narrow),
      wide = ring(rows.wide),
      out = take(width);
    let filled = 0;
    const fill = () => {
      noiseRow(noise, x0 - rows.reach, y0 - rows.reach + filled, key);
      blurRow(noise, plan.narrow, narrow[filled % rows.narrow]!, rows.reach);
      if (plan.wide)
        blurRow(noise, plan.wide, wide[filled % rows.wide]!, rows.reach);
      filled++;
    };
    for (let i = 0; i < 2 * rows.reach; i++) fill();
    return () => {
      fill();
      const centre = filled - 1 - rows.reach;
      blurColumns((d) => narrow[(centre + d) % rows.narrow]!, plan.narrow, out);
      if (plan.wide) {
        blurColumns((d) => wide[(centre + d) % rows.wide]!, plan.wide, wideRow);
        for (let x = 0; x < width; x++)
          out[x]! -= (plan.band * wideRow[x]! + 128) >> 8;
      }
      for (let x = 0; x < width; x++)
        out[x] = clampField((out[x]! * plan.scale + round) >> plan.shift);
      return out;
    };
  };

  const planes = plan.keys[0]!.map((key, plane) => {
    const first = field(key);
    if (!plan.fade1) return first;
    const second = field(plan.keys[1]![plane]!);
    return () => {
      const a = first(),
        b = second();
      for (let x = 0; x < width; x++)
        a[x] = clampField((plan.fade0 * a[x]! + plan.fade1 * b[x]! + 128) >> 8);
      return a;
    };
  });
  if (planes.length === 1) return () => [planes[0]!()];
  const mixed = [take(width), take(width), take(width)];
  return () => {
    const [shared, ...channels] = planes.map((next) => next()) as [
      Int32Array,
      ...Int32Array[],
    ];
    channels.forEach((own, c) => {
      const out = mixed[c]!;
      for (let x = 0; x < width; x++)
        out[x] = (plan.mono * shared[x]! + plan.channel * own[x]! + 128) >> 8;
    });
    return mixed;
  };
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
  const next = grainRows(
    plan,
    x0,
    y0,
    width,
    new Int32Array(filmGrainWorkLength(plan, width)),
  );
  const channels = Array.from(
    { length: plan.keys[0]!.length > 1 ? 3 : 1 },
    () => new Int32Array(width * height),
  );
  for (let y = 0; y < height; y++)
    next().forEach((row, c) => channels[c]!.set(row, y * width));
  return channels;
}

/** Fields one plan fills: one shared by every channel, or R, G and B. */
export const filmGrainFieldCount = (plan: FilmGrainPlan) =>
  plan.keys[0]!.length > 1 ? 3 : 1;

/** Write the whole frame's grain, clamped to ±8σ, for `applyFilmGrainFields`. */
export function fillFilmGrainFields(
  plan: FilmGrainPlan,
  fields: readonly Int16Array[],
  width: number,
  height: number,
  work: Int32Array,
): void {
  const next = grainRows(plan, 0, 0, width, work);
  for (let y = 0; y < height; y++)
    next().forEach((row, c) => fields[c]!.set(row, y * width));
}

/** One straight color byte with grain added at this strength. */
function grained(
  value: number,
  grain: number,
  sigma: number,
  strength: number,
) {
  const scaled = (grain * sigma + 128) >> 8;
  const delta = (((scaled * strength + 128) >> 8) + 128) >> 8;
  return Math.max(0, Math.min(255, value + delta));
}

/**
 * Add grain in place to straight (unpremultiplied) RGBA bytes whose top-left
 * pixel sits at screen coordinates (originX, originY). Alpha is unchanged;
 * pixels with alpha 0 are skipped. `work` lets a caller own the working buffer.
 */
export function applyFilmGrain(
  plan: FilmGrainPlan,
  pixels: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  originX = 0,
  originY = 0,
  work?: Int32Array,
): void {
  if (pixels.length !== width * height * 4)
    throw Error("comp-film-grain: pixel buffer does not match its size");
  if (!plan.sigma) return;
  const length = filmGrainWorkLength(plan, width);
  if (work && work.length < length)
    throw Error("comp-film-grain: working buffer is too small");
  const next = grainRows(
    plan,
    originX,
    originY,
    width,
    work ?? new Int32Array(length),
  );
  addGrain(plan, pixels, width, height, next);
}

/** `applyFilmGrain` with the fields of an earlier `fillFilmGrainFields`. */
export function applyFilmGrainFields(
  plan: FilmGrainPlan,
  pixels: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  fields: readonly Int16Array[],
): void {
  let y = 0;
  addGrain(plan, pixels, width, height, () => {
    const start = y++ * width;
    return fields.map((field) => field.subarray(start, start + width));
  });
}

function addGrain(
  plan: FilmGrainPlan,
  pixels: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  next: () => readonly (Int32Array | Int16Array)[],
) {
  for (let y = 0, p = 0; y < height; y++) {
    const rows = next();
    const red = rows[0]!,
      green = rows[1] ?? red,
      blue = rows[2] ?? red;
    for (let x = 0; x < width; x++, p += 4) {
      if (!pixels[p + 3]) continue;
      const r = pixels[p]!,
        g = pixels[p + 1]!,
        b = pixels[p + 2]!;
      const strength = plan.response[(54 * r + 183 * g + 19 * b + 128) >> 8]!;
      pixels[p] = grained(r, red[x]!, plan.sigma, strength);
      pixels[p + 1] = grained(g, green[x]!, plan.sigma, strength);
      pixels[p + 2] = grained(b, blue[x]!, plan.sigma, strength);
    }
  }
}
