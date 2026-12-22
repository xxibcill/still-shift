import { describe, expect, it } from "vitest";
import {
  applyFilmGrain,
  applyFilmGrainFields,
  fillFilmGrainFields,
  filmGrainBounds,
  filmGrainChannels,
  filmGrainFieldCount,
  filmGrainKernel,
  filmGrainKey,
  filmGrainNoise,
  filmGrainPlan,
  filmGrainWorkLength,
  FILM_GRAIN_AMOUNT_SIGMA,
  FILM_GRAIN_RESPONSE,
  FILM_GRAIN_UNIT,
  type FilmGrainParams,
} from "../../packages/renderer-core/src/composition/render/film-grain.ts";
import { referenceFilmGrain } from "../helpers/film-grain-reference.ts";

const params = (overrides: Partial<FilmGrainParams> = {}): FilmGrainParams => ({
  amount: 0.5,
  seed: 1,
  evolution: 0,
  size: 1,
  chroma: 0,
  response: FILM_GRAIN_RESPONSE.flat,
  bandpass: 0,
  ...overrides,
});

const field = (
  overrides: Partial<FilmGrainParams>,
  size = 128,
  x0 = 0,
  y0 = 0,
) => filmGrainChannels(filmGrainPlan(params(overrides)), x0, y0, size, size);

const mean = (values: ArrayLike<number>) => {
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += values[i]!;
  return sum / values.length;
};
const std = (values: ArrayLike<number>) => {
  const m = mean(values);
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += (values[i]! - m) ** 2;
  return Math.sqrt(sum / values.length);
};
const correlation = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  const ma = mean(a),
    mb = mean(b);
  let ab = 0,
    aa = 0,
    bb = 0;
  for (let i = 0; i < a.length; i++) {
    ab += (a[i]! - ma) * (b[i]! - mb);
    aa += (a[i]! - ma) ** 2;
    bb += (b[i]! - mb) ** 2;
  }
  return ab / Math.sqrt(aa * bb);
};
/** Horizontal autocorrelation at `lag` over a square field. */
const autocorrelation = (values: Int32Array, size: number, lag: number) => {
  const a: number[] = [],
    b: number[] = [];
  for (let y = 0; y < size; y++)
    for (let x = 0; x + lag < size; x++) {
      a.push(values[y * size + x]!);
      b.push(values[y * size + x + lag]!);
    }
  return correlation(a, b);
};
const gray = (size: number, value: number, alpha = 255) => {
  const pixels = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = pixels[i + 1] = pixels[i + 2] = value;
    pixels[i + 3] = alpha;
  }
  return pixels;
};
const deltas = (pixels: Uint8ClampedArray, base: number, channel = 0) => {
  const out: number[] = [];
  for (let i = channel; i < pixels.length; i += 4) out.push(pixels[i]! - base);
  return out;
};

describe("film grain 2.0.0 reference kernel", () => {
  it("rejects parameters outside the contract", () => {
    expect(() => filmGrainPlan(params({ size: 0.25 }))).toThrow(/size/);
    expect(() => filmGrainPlan(params({ amount: 1.5 }))).toThrow(/amount/);
    expect(() => filmGrainPlan(params({ response: 3 }))).toThrow(/response/);
    expect(() => filmGrainPlan(params({ seed: 1.5 }))).toThrow(/integers/);
    expect(() => filmGrainPlan(params({ bandpass: Number.NaN }))).toThrow(
      /bandpass/,
    );
  });

  it("builds symmetric integer kernels that sum to 4096", () => {
    for (const sigma of [0.5, 1, 2.5, 8, 32]) {
      const kernel = filmGrainKernel(sigma);
      expect(kernel.length).toBe(2 * Math.ceil(3 * sigma) + 1);
      expect(kernel.reduce((sum, w) => sum + w, 0)).toBe(4096);
      expect([...kernel]).toEqual([...kernel].reverse());
    }
  });

  it("keeps every signed intermediate within int32 at the parameter extremes", () => {
    for (const size of [0.5, 1, 8])
      for (const bandpass of [0, 0.5, 1])
        for (const chroma of [0, 0.7, 1]) {
          const plan = filmGrainPlan(
            params({ amount: 1, size, bandpass, chroma, evolution: 0.5 }),
          );
          for (const [stage, bound] of Object.entries(filmGrainBounds(plan)))
            expect(bound, `${stage} at size ${size}`).toBeLessThanOrEqual(
              2 ** 31 - 1,
            );
          expect(plan.scale).toBeGreaterThan(0);
        }
  });

  it("matches frozen integer values (the target for the WebGL2 port)", () => {
    expect([
      filmGrainKey(1, 0, 0),
      filmGrainKey(42, -3, 2),
      filmGrainNoise(0, 0, 0),
      filmGrainNoise(-5, 7, 123456789),
    ]).toEqual([3399314043, 3987332797, 368, 207]);
    const plan = filmGrainPlan(
      params({
        seed: 9,
        evolution: 2.25,
        size: 1.5,
        chroma: 0.5,
        response: FILM_GRAIN_RESPONSE.negative,
        bandpass: 0.5,
      }),
    );
    expect({
      scale: plan.scale,
      shift: plan.shift,
      mono: plan.mono,
      channel: plan.channel,
      fade0: plan.fade0,
      fade1: plan.fade1,
      sigma: plan.sigma,
    }).toEqual({
      scale: 14049,
      shift: 17,
      mono: 222,
      channel: 128,
      fade0: 243,
      fade1: 81,
      sigma: 3264,
    });
    expect(filmGrainChannels(plan, -3, 5, 4, 2).map((c) => [...c])).toEqual([
      [-223, -288, -312, -373, -175, -186, -229, -356],
      [-146, -185, -161, -146, -221, -270, -291, -321],
      [-139, -191, -234, -259, -77, -115, -206, -313],
    ]);
  });

  it("is deterministic and depends on the seed", () => {
    const a = field({ seed: 7 })[0]!;
    expect(field({ seed: 7 })[0]).toEqual(a);
    expect(Math.abs(correlation(a, field({ seed: 8 })[0]!))).toBeLessThan(0.05);
  });

  it("removes the 1.0.0 seed collision between neighbouring frames", () => {
    // 1.0.0 used seed + floor(evolution) · 7919, so these two were identical.
    const a = field({ seed: 5, evolution: 3 })[0]!;
    const b = field({ seed: 5 + 7919, evolution: 2 })[0]!;
    expect(Math.abs(correlation(a, b))).toBeLessThan(0.05);
  });

  it("normalises every plane to σ = 256 with zero mean", () => {
    for (const size of [0.5, 1, 2, 4, 8])
      for (const bandpass of [0, 0.5, 1]) {
        const values = field({ size, bandpass }, 192)[0]!;
        const tolerance = size >= 4 ? 0.12 : 0.05;
        expect(
          Math.abs(std(values) / FILM_GRAIN_UNIT - 1),
          `σ at size ${size}, bandpass ${bandpass}`,
        ).toBeLessThan(tolerance);
        // Four standard errors of a mean over correlated samples.
        const independent = 192 ** 2 / Math.max(1, 4 * Math.PI * size ** 2);
        expect(Math.abs(mean(values)), `mean at size ${size}`).toBeLessThan(
          (4 * FILM_GRAIN_UNIT) / Math.sqrt(independent),
        );
      }
  });

  it("follows size as the correlation length", () => {
    // Gaussian-blurred white noise: ρ(1) = exp(−1 / 4σ²).
    for (const size of [1, 2, 4]) {
      const values = field({ size }, 160)[0]!;
      expect(autocorrelation(values, 160, 1)).toBeCloseTo(
        Math.exp(-1 / (4 * size * size)),
        1,
      );
    }
    expect(autocorrelation(field({ size: 0.5 }, 160)[0]!, 160, 1)).toBeLessThan(
      autocorrelation(field({ size: 1 }, 160)[0]!, 160, 1),
    );
  });

  it("removes low-frequency energy with band-pass", () => {
    const blockMeans = (values: Int32Array, size: number, block: number) => {
      const out: number[] = [];
      for (let by = 0; by < size; by += block)
        for (let bx = 0; bx < size; bx += block) {
          let sum = 0;
          for (let y = by; y < by + block; y++)
            for (let x = bx; x < bx + block; x++) sum += values[y * size + x]!;
          out.push(sum / (block * block));
        }
      return out;
    };
    // Blocks at the wide blur's scale (4 × size × 4): band-pass measured ≈ 0.4×.
    const plain = blockMeans(field({ size: 2 }, 256)[0]!, 256, 32);
    const banded = blockMeans(
      field({ size: 2, bandpass: 1 }, 256)[0]!,
      256,
      32,
    );
    expect(std(banded)).toBeLessThan(std(plain) * 0.6);
  });

  it("depends only on screen coordinates, not on the surface rectangle", () => {
    const full = field({ size: 2, chroma: 0.5, bandpass: 0.5 }, 96);
    const part = filmGrainChannels(
      filmGrainPlan(params({ size: 2, chroma: 0.5, bandpass: 0.5 })),
      17,
      31,
      40,
      24,
    );
    for (let c = 0; c < 3; c++)
      for (let y = 0; y < 24; y++)
        for (let x = 0; x < 40; x++)
          expect(part[c]![y * 40 + x]).toBe(full[c]![(y + 31) * 96 + x + 17]);

    const plan = filmGrainPlan(params({ size: 1.5 }));
    const whole = gray(64, 128);
    applyFilmGrain(plan, whole, 64, 64);
    const crop = gray(20, 128);
    applyFilmGrain(plan, crop, 20, 20, 9, 13);
    for (let y = 0; y < 20; y++)
      for (let x = 0; x < 20; x++)
        expect(crop[(y * 20 + x) * 4]).toBe(whole[((y + 13) * 64 + x + 9) * 4]);
  });

  it("crossfades evolution without losing strength", () => {
    const at = (evolution: number) => field({ evolution }, 128)[0]!;
    const three = at(3),
      four = at(4);
    expect(at(3 + 1 / 512)).toEqual(three);
    expect(Math.abs(correlation(three, four))).toBeLessThan(0.05);
    const middle = at(3.5);
    expect(Math.abs(std(middle) / FILM_GRAIN_UNIT - 1)).toBeLessThan(0.05);
    expect(correlation(middle, three)).toBeCloseTo(Math.SQRT1_2, 1);
    expect(correlation(at(3.02), three)).toBeGreaterThan(0.99);
    expect(correlation(at(3.98), four)).toBeGreaterThan(0.99);
  });

  it("computes one epoch when a whole evolution carries float error", () => {
    // Frame 7 of a linear 0–299 key.
    const keyed = (299 * 7) / 299 - 2 ** -50;
    expect(keyed).toBeLessThan(7);
    for (const evolution of [keyed, 7 + 1e-9]) {
      const plan = filmGrainPlan(params({ evolution }));
      expect(plan).toEqual(filmGrainPlan(params({ evolution: 7 })));
      expect(plan.keys).toHaveLength(1);
    }
    // Real fractions still crossfade, down to one weight step.
    for (const evolution of [7 - 1 / 256, 7 + 1 / 256, -3.5])
      expect(filmGrainPlan(params({ evolution })).keys).toHaveLength(2);
  });

  it("mixes shared and per-channel grain by chroma", () => {
    expect(field({ chroma: 0 })).toHaveLength(1);
    const independent = field({ chroma: 1 });
    expect(independent).toHaveLength(3);
    expect(
      Math.abs(correlation(independent[0]!, independent[1]!)),
    ).toBeLessThan(0.05);
    const half = field({ chroma: 0.5 });
    // Shared share of variance: 1 − chroma².
    expect(correlation(half[0]!, half[2]!)).toBeCloseTo(0.75, 1);
    for (const channel of half)
      expect(Math.abs(std(channel) / FILM_GRAIN_UNIT - 1)).toBeLessThan(0.05);
  });

  it("adds zero-mean grain of the requested strength to mid-grey", () => {
    const seeds = [1, 2, 3, 4, 5, 6, 7, 8];
    for (const amount of [0.2, 0.5, 1]) {
      const values = seeds.flatMap((seed) => {
        const pixels = gray(160, 128);
        applyFilmGrain(
          filmGrainPlan(params({ amount, seed })),
          pixels,
          160,
          160,
        );
        return deltas(pixels, 128);
      });
      const sigma = amount * FILM_GRAIN_AMOUNT_SIGMA;
      // Four standard errors; size 1 gives about 160² / 4π independent samples each.
      const independent = (seeds.length * 160 ** 2) / (4 * Math.PI);
      expect(Math.abs(mean(values))).toBeLessThan(
        (4 * sigma) / Math.sqrt(independent),
      );
      expect(std(values) / sigma).toBeCloseTo(1, 1);
    }
  });

  it("scales strength by the luma response preset", () => {
    const strength = (value: number, response: number) => {
      const pixels = gray(128, value);
      applyFilmGrain(
        filmGrainPlan(params({ amount: 1, response })),
        pixels,
        128,
        128,
      );
      return std(deltas(pixels, value));
    };
    const print = FILM_GRAIN_RESPONSE.print;
    const negative = FILM_GRAIN_RESPONSE.negative;
    expect(strength(128, print) / FILM_GRAIN_AMOUNT_SIGMA).toBeCloseTo(1, 1);
    expect(strength(250, print)).toBeLessThan(strength(128, print) * 0.35);
    expect(strength(240, negative)).toBeLessThan(strength(90, negative) * 0.5);
  });

  it("leaves alpha alone and skips transparent pixels", () => {
    const size = 32;
    const pixels = gray(size, 128, 200);
    for (let i = 0; i < size * 4 * 4; i += 4) {
      pixels[i] = pixels[i + 1] = pixels[i + 2] = 77;
      pixels[i + 3] = 0;
    }
    const before = pixels.slice();
    applyFilmGrain(filmGrainPlan(params({ amount: 1 })), pixels, size, size);
    for (let i = 0; i < pixels.length; i += 4) {
      expect(pixels[i + 3]).toBe(before[i + 3]);
      if (!before[i + 3])
        expect([...pixels.slice(i, i + 3)]).toEqual([77, 77, 77]);
    }
    expect(pixels).not.toEqual(before);
  });

  it("is an exact passthrough at amount 0", () => {
    const pixels = gray(48, 61);
    const before = pixels.slice();
    applyFilmGrain(filmGrainPlan(params({ amount: 0 })), pixels, 48, 48);
    expect(pixels).toEqual(before);
  });
});

describe("film grain against an independent implementation", () => {
  it.each<Partial<FilmGrainParams>>([
    { size: 1 },
    { size: 0.5, amount: 1, response: FILM_GRAIN_RESPONSE.negative },
    { size: 1.5, chroma: 0.4, evolution: 11.4, bandpass: 0.3 },
    { size: 2.5, chroma: 1, seed: 2147483647, evolution: -65535.25 },
    { size: 8, bandpass: 1, response: FILM_GRAIN_RESPONSE.print },
  ])("matches every byte with %o", (overrides) => {
    const width = 41,
      height = 23,
      pixels = new Uint8ClampedArray(width * height * 4);
    // Every brightness, uneven colors and some clear pixels.
    for (let i = 0; i < pixels.length; i++)
      pixels[i] = i % 4 === 3 ? (i % 28 === 3 ? 0 : 255) : (i * 37) % 256;
    const expected = pixels.slice(),
      before = pixels.slice();
    applyFilmGrain(filmGrainPlan(params(overrides)), pixels, width, height);
    referenceFilmGrain(params(overrides), expected, width, height);
    expect(pixels).toEqual(expected);
    expect(pixels).not.toEqual(before);
  });
});

describe("film grain working memory", () => {
  it("depends on the frame width but not on its height", () => {
    const heavy = filmGrainPlan(
      params({ size: 8, chroma: 1, bandpass: 1, evolution: 0.5 }),
    );
    // Heaviest 4K settings: under 40 MB, where whole fields took over 1 GB.
    expect(filmGrainWorkLength(heavy, 3840) * 4).toBeLessThan(40e6);
    expect(filmGrainWorkLength(filmGrainPlan(params()), 1920) * 4).toBeLessThan(
      200e3,
    );
  });

  it("accepts a caller's buffer and rejects a short one", () => {
    const plan = filmGrainPlan(params({ chroma: 0.5, bandpass: 0.5 }));
    const own = new Uint8Array(24 * 16 * 4).fill(128),
      lent = own.slice();
    const work = new Int32Array(filmGrainWorkLength(plan, 24)).fill(-7);
    applyFilmGrain(plan, own, 24, 16);
    applyFilmGrain(plan, lent, 24, 16, 0, 0, work);
    expect(lent).toEqual(own);
    expect(() =>
      applyFilmGrain(plan, lent, 24, 16, 0, 0, work.subarray(1)),
    ).toThrow(/working buffer/);
  });
});

describe("film grain shared by shutter samples", () => {
  it("draws the same bytes from kept fields as from the kernel", () => {
    for (const chroma of [0, 0.5]) {
      const plan = filmGrainPlan(params({ chroma, evolution: 2.5, size: 2 }));
      const fields = Array.from(
        { length: filmGrainFieldCount(plan) },
        () => new Int16Array(40 * 24),
      );
      expect(fields).toHaveLength(chroma ? 3 : 1);
      const work = new Int32Array(filmGrainWorkLength(plan, 40));
      fillFilmGrainFields(plan, fields, 40, 24, work);
      // Each sample has its own picture; the fields stay as they are.
      for (const value of [30, 128, 220]) {
        const direct = new Uint8ClampedArray(40 * 24 * 4).fill(value),
          reused = direct.slice();
        applyFilmGrain(plan, direct, 40, 24);
        applyFilmGrainFields(plan, reused, 40, 24, fields);
        expect(reused).toEqual(direct);
      }
    }
  });

  it("keeps values within its limit and releases them once", async () => {
    const { ExposureShare } = await import(
      "../../packages/renderer-core/src/composition/render/exposure-share.ts"
    );
    const released: object[] = [];
    const share = new ExposureShare<object>(100, (value) => {
      released.push(value);
    });
    const kept = {};
    expect(share.get("a")).toBeUndefined();
    expect(share.open("a", 80)).toBe(true);
    share.add("a", kept);
    expect(share.get("a")).toEqual([kept]);
    expect(share.has(kept)).toBe(true);
    expect(share.open("a", 1)).toBe(false);
    expect(share.open("b", 30)).toBe(false);
    expect(share.get("b")).toBeUndefined();
    share.dispose();
    share.dispose();
    expect(released).toEqual([kept]);
    expect(share.get("a")).toBeUndefined();
  });
});

describe("film grain WebGL strips", () => {
  it("fits every frame into the scratch budget", async () => {
    const { filmGrainStripHeight } = await import(
      "../../packages/renderer-core/src/composition/render/film-grain-effect.ts"
    );
    const heavy = filmGrainPlan(
      params({ size: 8, chroma: 1, bandpass: 1, evolution: 0.5 }),
    );
    const light = filmGrainPlan(params());
    expect(filmGrainStripHeight(light, 3840, 2160)).toBe(2160);
    expect(filmGrainStripHeight(heavy, 1920, 1080)).toBe(1080);
    const radii = [24, 96];
    for (const [width, height] of [
      [3840, 2160],
      [2160, 3840],
      [8192, 8192],
      [8192, 1],
      [1, 8192],
    ] as const) {
      const rows = filmGrainStripHeight(heavy, width, height);
      expect(rows).toBeGreaterThan(0);
      expect(rows + 2 * radii[1]!).toBeLessThanOrEqual(8192);
      // Input, output, tables, four planes, first epoch and both row textures.
      const peak =
        2 * width * height +
        49 +
        193 +
        256 +
        5 * width * rows +
        radii.reduce((sum, r) => sum + width * (rows + 2 * r), 0);
      expect(peak).toBeLessThanOrEqual(
        Math.max(32 * 1024 * 1024, 4 * width * height),
      );
    }
    expect(filmGrainStripHeight(heavy, 3840, 2160)).toBeLessThan(2160);
  });
});
