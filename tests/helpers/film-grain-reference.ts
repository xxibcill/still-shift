/**
 * Independent `stylize.grain` 2.0.0, written from the algorithm in
 * docs/film-grain-upgrade-plan.md. It must not import the production kernel: the
 * checks that use it would then compare the kernel with itself. It favours plain
 * steps over speed, computing whole fields one stage at a time.
 */
export type GrainReferenceParams = {
  amount: number;
  seed: number;
  evolution: number;
  size: number;
  chroma: number;
  response: number;
  bandpass: number;
};

const WORD = 2 ** 32;
/** Product modulo 2³² from 16-bit halves, without `Math.imul`. */
const times = (a: number, b: number) => {
  const high = Math.floor(a / 65536),
    low = a % 65536;
  return (((high * b) % 65536) * 65536 + low * b) % WORD;
};
const plus = (a: number, b: number) => (a + b) % WORD;
const word = (value: number) => ((value % WORD) + WORD) % WORD;

/** pcg3d (Jarzynski & Olano 2020), first two result words. */
function hash(input: readonly number[]): [number, number] {
  let [x, y, z] = input.map((value) =>
    plus(times(word(value), 1664525), 1013904223),
  ) as [number, number, number];
  const mix = () => {
    x = plus(x, times(y, z));
    y = plus(y, times(z, x));
    z = plus(z, times(x, y));
  };
  const fold = (value: number) => (value ^ Math.floor(value / 65536)) >>> 0;
  mix();
  [x, y, z] = [fold(x), fold(y), fold(z)];
  mix();
  return [x, y];
}

/** Sum of the eight bytes of two words, centred on zero. */
const noise = (x: number, y: number, key: number) =>
  hash([x, y, key])
    .flatMap((value) =>
      [0, 8, 16, 24].map((bits) => Math.floor(value / 2 ** bits) % 256),
    )
    .reduce((sum, byte) => sum + byte, -1020);

/** Gaussian weights with radius ⌈3σ⌉ that sum to 4096. */
function gaussian(sigma: number) {
  const radius = Math.ceil(3 * sigma),
    exact: number[] = [];
  for (let i = -radius; i <= radius; i++)
    exact.push(Math.exp(-(i * i) / (2 * sigma * sigma)));
  const total = exact.reduce((sum, value) => sum + value, 0),
    weights = exact.map((value) => Math.round((value * 4096) / total));
  weights[radius]! += 4096 - weights.reduce((sum, value) => sum + value, 0);
  return { radius, weights };
}
type Kernel = ReturnType<typeof gaussian>;

/** Half-up division by a power of two, for signed values. */
const shifted = (value: number, bits: number) =>
  Math.floor((value + 2 ** (bits - 1)) / 2 ** bits);
const limited = (value: number) => Math.max(-2048, Math.min(2048, value));

/** Σ of products where two centred kernels overlap. */
const overlap = (a: Kernel, b: Kernel) =>
  a.weights.reduce(
    (sum, value, i) => sum + value * (b.weights[i - a.radius + b.radius] ?? 0),
    0,
  );

/** White noise blurred across, then down; each pass rounds once. */
function blurred(
  white: (x: number, y: number) => number,
  { radius, weights }: Kernel,
  width: number,
  height: number,
) {
  const across: number[][] = [];
  for (let y = -radius; y < height + radius; y++)
    across.push(
      Array.from({ length: width }, (_, x) =>
        shifted(
          weights.reduce(
            (sum, weight, i) => sum + weight * white(x + i - radius, y),
            0,
          ),
          4,
        ),
      ),
    );
  return Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) =>
      shifted(
        weights.reduce(
          (sum, weight, i) => sum + weight * across[y + i]![x]!,
          0,
        ),
        14,
      ),
    ),
  );
}

/** One normalised field: narrow blur, minus a band-pass share of the wide blur. */
function field(
  key: number,
  size: number,
  band: number,
  width: number,
  height: number,
) {
  const narrow = gaussian(size),
    wide = gaussian(4 * size),
    margin = band ? wide.radius : narrow.radius,
    stride = width + 2 * margin;
  const cells = new Int32Array(stride * (height + 2 * margin));
  for (let i = 0; i < cells.length; i++)
    cells[i] = noise(
      (i % stride) - margin,
      Math.floor(i / stride) - margin,
      key,
    );
  const white = (x: number, y: number) =>
    cells[(y + margin) * stride + x + margin]!;
  const fine = blurred(white, narrow, width, height),
    coarse = band ? blurred(white, wide, width, height) : undefined;
  // Eight uniform bytes, through two passes whose shifts total 18 bits.
  const share = band / 256,
    variance =
      (((8 * (256 ** 2 - 1)) / 12) *
        (overlap(narrow, narrow) ** 2 -
          (band ? 2 * share * overlap(narrow, wide) ** 2 : 0) +
          (band ? share ** 2 * overlap(wide, wide) ** 2 : 0))) /
      2 ** 36;
  // The largest shift, below 24, whose worst case fits a signed 32-bit integer.
  const worst = 65280 + shifted(band * 65280, 8),
    gain = 256 / Math.sqrt(variance);
  let bits = 24;
  while (
    bits > 1 &&
    worst * Math.round(gain * 2 ** bits) + 2 ** (bits - 1) > 2 ** 31 - 1
  )
    bits--;
  const scale = Math.round(gain * 2 ** bits);
  return fine.map((row, y) =>
    row.map((value, x) =>
      limited(
        shifted(
          (value - (coarse ? shifted(band * coarse[y]![x]!, 8) : 0)) * scale,
          bits,
        ),
      ),
    ),
  );
}

/** Response curves as [luma, strength] points. */
const CURVES = [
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
] as const;
function strength(preset: number, luma: number) {
  const at = luma / 255,
    points = CURVES[preset]!,
    end = Math.max(
      1,
      points.findIndex(([x]) => x >= at),
    );
  const [x0, y0] = points[end - 1]!,
    [x1, y1] = points[end]!;
  return Math.round(256 * (y0 + ((y1 - y0) * (at - x0)) / (x1 - x0)));
}

/** Add grain in place to straight RGBA bytes, for red, green and blue alike. */
export function referenceFilmGrain(
  params: GrainReferenceParams,
  pixels: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
) {
  const sigma = Math.round(params.amount * 25.5 * 256);
  if (!sigma) return;
  const epoch = Math.floor(params.evolution),
    late = Math.floor((params.evolution - epoch) * 256),
    length = Math.sqrt((256 - late) ** 2 + late ** 2),
    band = Math.round(params.bandpass * 256);
  /** Plane 0 is shared; 1–3 belong to red, green and blue. */
  const plane = (index: number) => {
    const at = (time: number) =>
      field(
        hash([params.seed, time, index + 0x6a09e667])[0],
        params.size,
        band,
        width,
        height,
      );
    const first = at(epoch);
    if (!late) return first;
    const second = at(epoch + 1),
      from = Math.round((256 * (256 - late)) / length),
      to = Math.round((256 * late) / length);
    return first.map((row, y) =>
      row.map((value, x) =>
        limited(shifted(from * value + to * second[y]![x]!, 8)),
      ),
    );
  };
  const shared = plane(0),
    own = params.chroma ? [plane(1), plane(2), plane(3)] : undefined,
    mono = Math.round(256 * Math.sqrt(1 - params.chroma ** 2)),
    colour = Math.round(256 * params.chroma);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      if (!pixels[at + 3]) continue;
      const rgb = [pixels[at]!, pixels[at + 1]!, pixels[at + 2]!],
        luma = shifted(54 * rgb[0]! + 183 * rgb[1]! + 19 * rgb[2]!, 8),
        response = strength(params.response, luma);
      rgb.forEach((value, c) => {
        const grain = own
          ? shifted(mono * shared[y]![x]! + colour * own[c]![y]![x]!, 8)
          : shared[y]![x]!;
        const change = shifted(
          shifted(shifted(grain * sigma, 8) * response, 8),
          8,
        );
        pixels[at + c] = Math.max(0, Math.min(255, value + change));
      });
    }
}
