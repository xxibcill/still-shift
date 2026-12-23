/**
 * CGT T4 skin matching: move the presenter's skin in every shot to the skin
 * of one reference still, through a skin matte (engine plan, T4 "Skin
 * matching design"). Only CIELAB a* and b* are matched; each shot keeps its
 * own L*, so the lighting stays.
 *
 * - The reference: a still and its skin mask (PNG or JPEG), decoded with the
 *   pinned FFmpeg; the target is the mean a*b* of the mask's core.
 * - The matte: an image sequence of the clip's frame count and size, pinned
 *   by a manifest written here and read through the composition media path,
 *   as the renderer reads it.
 * - The operator: a `grade.key` with the matte in its slot (luma mode, offset
 *   0, `offsetMode` 1) scoping a `grade.cdl` with per-channel slopes, held
 *   per shot. Every corrected shot reads a feathered copy of its matte
 *   frames (owner, 2026-12-11), blurred here with the engine's integer
 *   three-box kernel, because the Canvas backend's own blur cannot be
 *   predicted in Node.
 */
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { inflateSync } from "node:zlib";
import { linearToLab } from "@still-shift/color-science";
import {
  CompositionSequenceManifestSchema,
  GRADE_KEY_MATTE_SLOT,
  type CompositionAsset,
} from "@still-shift/scene-contract";
import { runProcess } from "@still-shift/execution-runtime/subprocess";
import { passageError } from "../../renderer-core/src/passage-diagnostics.ts";
import { srgbToLinear } from "../../renderer-core/src/composition/render/grade-effects.ts";
import { blurKernel } from "../../renderer-core/src/composition/render/webgl-blur-kernel.ts";
import { releaseRenderMetadata } from "../../renderer-core/src/managed-metadata.ts";
import { ffmpegBytes } from "./composition-color-ffmpeg.ts";
import { encodeColorPng } from "./composition-color-png.ts";
import { roundTo } from "./composition-color-round.ts";
import type {
  ColorClip,
  ColorFrame,
  ColorFrameOptions,
} from "./composition-color-frames.ts";
import { compositionMediaCacheDirectory } from "./composition-media-cache-storage.ts";
import { decodeCompositionRgbaPng } from "./composition-media-color.ts";
import { prepareCompositionVisualMedia } from "./composition-media-cache.ts";
import { compositionSequenceFramePath } from "./composition-media-sequence.ts";
import { AUTO_MATTE, stillSkinMask } from "./composition-color-matte.ts";
import {
  AUTO_COLOR_STAGE_IDS,
  type ColorCorrectionEffect,
} from "./composition-color-solve.ts";

export const SKIN_MATCH_VERSION = "still-shift-skin-match-1";

/** The T4 skin design's bounds (engine plan; owner answers 2026-12-11). */
export const SKIN_MATCH_LIMITS = {
  /** Largest a*b* move per shot (Δab); further shots move this far. */
  maxCorrection: 6,
  /**
   * Moves above this read the feathered matte. The design said 4 Δab
   * (decision 15(a)); on LST121 a hard edge failed 15(a) at 1.15 Δab
   * against a near-white background, so the owner chose to feather every
   * corrected shot (2026-12-11).
   */
  featherAbove: 0,
  /** Smaller differences are left alone (Δab). */
  deadBand: 0.5,
  /** Per-channel CDL slope limits. */
  slope: [0.8, 1.25] as const,
  /** Core pixels a shot (over its samples) or the reference needs. */
  corePixels: 2000,
  /** The core: matte ≥ 0.5, eroded by this many pixels (square). */
  coreErosion: 10,
  /** Feather σ in pixels (the engine's three-box Gaussian). */
  featherSigma: 3,
  /** Added clipped share of core pixels before the move is scaled ×0.75. */
  clipBudget: 0.003,
  clipRetries: 4,
  /** Fit iterations (Gauss–Newton on the three slopes). */
  iterations: 12,
  /** Core pixels the fit reads at most (evenly spaced). */
  fitPixels: 200_000,
} as const;
const L = SKIN_MATCH_LIMITS;

/** Stage ids of the skin effects (held per shot like A5's). */
export const SKIN_MATCH_KEY_ID = AUTO_COLOR_STAGE_IDS.skinMatchKey;
export const SKIN_MATCH_CDL_ID = AUTO_COLOR_STAGE_IDS.skinMatch;
/** The skin matte's asset and (hidden) layer id. */
export const SKIN_MATTE_ID = "skin-matte";

export type Lab = [number, number, number];

const sha256 = (bytes: Uint8Array) =>
  "sha256:" + createHash("sha256").update(bytes).digest("hex");

// --- Masks ---------------------------------------------------------------------------

/**
 * The core of a matte: pixels at or above 128 whose whole (2r+1)² square
 * neighbourhood is too (pixels outside the frame count as outside).
 */
export function skinCore(
  matte: Uint8Array,
  width: number,
  height: number,
  radius: number = L.coreErosion,
): Uint8Array {
  const rows = new Uint8Array(width * height);
  const run = new Int32Array(Math.max(width, height) + 1);
  for (let y = 0; y < height; y++) {
    run[0] = 0;
    for (let x = 0; x < width; x++)
      run[x + 1] = run[x]! + (matte[y * width + x]! >= 128 ? 1 : 0);
    for (let x = radius; x < width - radius; x++)
      if (run[x + radius + 1]! - run[x - radius]! === 2 * radius + 1)
        rows[y * width + x] = 1;
  }
  const core = new Uint8Array(width * height);
  for (let x = 0; x < width; x++) {
    run[0] = 0;
    for (let y = 0; y < height; y++)
      run[y + 1] = run[y]! + rows[y * width + x]!;
    for (let y = radius; y < height - radius; y++)
      if (run[y + radius + 1]! - run[y - radius]! === 2 * radius + 1)
        core[y * width + x] = 1;
  }
  return core;
}

/**
 * A matte blurred with the engine's three-box Gaussian for σ (`blurKernel`),
 * separable, edges clamped, in integers with one rounding.
 */
export function featherMatte(
  matte: Uint8Array,
  width: number,
  height: number,
  sigma: number = L.featherSigma,
): Uint8Array {
  const kernel = blurKernel(sigma);
  const weights = [...kernel.weights],
    divisor = kernel.divisor;
  releaseRenderMetadata(kernel);
  const r = (weights.length - 1) / 2;
  const across = new Float64Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let k = 0; k < weights.length; k++) {
        const xx = Math.min(width - 1, Math.max(0, x + k - r));
        sum += weights[k]! * matte[y * width + xx]!;
      }
      across[y * width + x] = sum;
    }
  const out = new Uint8Array(width * height);
  const total = divisor * divisor;
  for (let x = 0; x < width; x++)
    for (let y = 0; y < height; y++) {
      let sum = 0;
      for (let k = 0; k < weights.length; k++) {
        const yy = Math.min(height - 1, Math.max(0, y + k - r));
        sum += weights[k]! * across[yy * width + x]!;
      }
      out[y * width + x] = Math.min(255, Math.floor((sum + total / 2) / total));
    }
  return out;
}

// --- Color ---------------------------------------------------------------------------

const LINEAR = Float64Array.from({ length: 256 }, (_, v) =>
  srgbToLinear(v / 255),
);
const labOfBytes = (r: number, g: number, b: number): Lab =>
  linearToLab([LINEAR[r]!, LINEAR[g]!, LINEAR[b]!]);

/** Mean CIELAB (D65) of straight RGBA8 pixels where `core` is set. */
export function meanCoreLab(
  frames: readonly { rgba: Uint8Array; core: Uint8Array }[],
): { pixels: number; lab: Lab } {
  let n = 0;
  const sum = [0, 0, 0];
  const cache = new Map<number, Lab>();
  for (const { rgba, core } of frames)
    for (let i = 0; i < core.length; i++) {
      if (!core[i]) continue;
      const key =
        (rgba[i * 4]! << 16) | (rgba[i * 4 + 1]! << 8) | rgba[i * 4 + 2]!;
      let lab = cache.get(key);
      if (!lab) {
        lab = labOfBytes(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!);
        cache.set(key, lab);
      }
      sum[0]! += lab[0];
      sum[1]! += lab[1];
      sum[2]! += lab[2];
      n++;
    }
  return {
    pixels: n,
    lab: n ? [sum[0]! / n, sum[1]! / n, sum[2]! / n] : [0, 0, 0],
  };
}

export const deltaAb = (a: Lab, b: Lab) => Math.hypot(a[1] - b[1], a[2] - b[2]);

// --- Reference still -----------------------------------------------------------------

/** An ICC tag's bytes (signature, offset, size from the tag table). */
function iccTag(profile: Buffer, signature: string) {
  if (profile.length < 132) return undefined;
  const count = profile.readUInt32BE(128);
  for (let i = 0; i < count && 132 + i * 12 + 12 <= profile.length; i++) {
    const entry = 132 + i * 12;
    if (profile.toString("latin1", entry, entry + 4) !== signature) continue;
    const offset = profile.readUInt32BE(entry + 4),
      size = profile.readUInt32BE(entry + 8);
    return offset + size <= profile.length
      ? profile.subarray(offset, offset + size)
      : undefined;
  }
  return undefined;
}

/** sRGB's colorants as an ICC profile stores them (D50-adapted, s15Fixed16). */
const SRGB_COLORANTS: Record<string, [number, number, number]> = {
  rXYZ: [0.436075, 0.222504, 0.013932],
  gXYZ: [0.385065, 0.716879, 0.097105],
  bXYZ: [0.14308, 0.060617, 0.714173],
};

/**
 * Whether an ICC profile describes sRGB: an RGB profile whose red, green and
 * blue colorants are sRGB's (within 0.003, which spans vendors' sRGB
 * profiles and excludes Display P3 and Adobe RGB). The transfer is not
 * checked, so a BT.709 profile (sRGB's primaries) passes, as BT.709 code
 * values are read as sRGB elsewhere in the media path.
 */
export function iccProfileIsSrgb(profile: Buffer): boolean {
  if (profile.length < 132 || profile.toString("latin1", 16, 20) !== "RGB ")
    return false;
  return Object.entries(SRGB_COLORANTS).every(([signature, expected]) => {
    const tag = iccTag(profile, signature);
    if (!tag || tag.length < 20 || tag.toString("latin1", 0, 4) !== "XYZ ")
      return false;
    return expected.every(
      (value, k) =>
        Math.abs(tag.readInt32BE(8 + k * 4) / 65536 - value) < 0.003,
    );
  });
}

/**
 * The ICC profile embedded in a PNG (`iCCP`) or JPEG (APP2 `ICC_PROFILE`),
 * or null. Throws for another format: only these two can be checked.
 */
export function stillIccProfile(bytes: Buffer, path: string): Buffer | null {
  const bad = () =>
    passageError(
      "comp-auto-color-skin",
      `${path} must be a PNG or JPEG whose colour profile can be read`,
      { path: "skin-reference" },
    );
  if (bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    for (let at = 8; at + 12 <= bytes.length; ) {
      const length = bytes.readUInt32BE(at);
      const type = bytes.toString("latin1", at + 4, at + 8);
      if (type === "IDAT" || type === "IEND") return null;
      if (type === "iCCP") {
        const data = bytes.subarray(at + 8, at + 8 + length);
        const name = data.indexOf(0);
        if (name < 1 || data[name + 1] !== 0) bad();
        try {
          return inflateSync(data.subarray(name + 2));
        } catch {
          return bad();
        }
      }
      at += length + 12;
    }
    return bad();
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    const parts: [number, Buffer][] = [];
    for (let at = 2; at + 4 <= bytes.length; ) {
      if (bytes[at] !== 0xff) return bad();
      const marker = bytes[at + 1]!;
      if (marker === 0xff) {
        at++;
        continue;
      }
      // Start of scan: no metadata segments follow.
      if (marker === 0xda || marker === 0xd9) break;
      const length = bytes.readUInt16BE(at + 2);
      const data = bytes.subarray(at + 4, at + 2 + length);
      if (
        marker === 0xe2 &&
        data.length > 14 &&
        data.toString("latin1", 0, 12) === "ICC_PROFILE\0"
      )
        parts.push([data[12]!, data.subarray(14)]);
      at += 2 + length;
    }
    return parts.length
      ? Buffer.concat(parts.sort(([a], [b]) => a - b).map(([, chunk]) => chunk))
      : null;
  }
  return bad();
}
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/**
 * The reference still's samples are read as sRGB (FFmpeg does not apply an
 * embedded profile), so a still carrying another ICC profile is refused.
 */
async function checkStillIsSrgb(path: string) {
  const profile = stillIccProfile(await readFile(path), path);
  if (profile && !iccProfileIsSrgb(profile))
    passageError(
      "comp-auto-color-skin",
      `${path} embeds an ICC profile that is not sRGB (for example Display P3 or Adobe RGB); convert it to sRGB first, since its pixels are read as sRGB`,
      { path: "skin-reference" },
    );
}

async function decodeStill(
  path: string,
  option: "skin-reference" | "skin-reference-matte",
  signal?: AbortSignal,
) {
  const { stdout } = await runProcess(
    "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=width,height:frame_side_data=side_data_type",
      "-of",
      "json",
      path,
    ],
    { signal, maxBuffer: 1024 * 1024 },
  ).catch(() =>
    passageError(
      "comp-auto-color-skin",
      `${path} is not an image FFmpeg can read`,
      { path },
    ),
  );
  const { streams, frames } = JSON.parse(stdout) as {
    streams?: { width?: number; height?: number }[];
    frames?: { side_data_list?: { side_data_type?: string }[] }[];
  };
  // FFmpeg turns such a picture when it decodes it, but the size above and the
  // matte worker's mask are of the picture as stored.
  if (
    frames?.some((frame) =>
      frame.side_data_list?.some(({ side_data_type }) =>
        side_data_type?.includes("displaymatrix"),
      ),
    )
  )
    passageError(
      "comp-auto-color-skin",
      `${path} is stored rotated or mirrored, with an EXIF orientation; save it upright first (open it in an image editor and export a new copy)`,
      { path: option },
    );
  const stream = streams?.[0];
  const width = stream?.width ?? 0,
    height = stream?.height ?? 0;
  if (!width || !height || width * height > 64_000_000)
    passageError("comp-auto-color-skin", `${path} has no usable image size`, {
      path,
    });
  const rgba = await ffmpegBytes(
    [
      "-v",
      "error",
      "-i",
      path,
      "-frames:v",
      "1",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgba",
      "-",
    ],
    width * height * 4,
    `comp-auto-color-skin: ${path} could not be decoded`,
    signal,
  );
  if (rgba.length !== width * height * 4)
    passageError("comp-auto-color-skin", `${path} decoded to the wrong size`, {
      path,
    });
  return {
    width,
    height,
    rgba: new Uint8Array(rgba),
    sha256: sha256(await readFile(path)),
  };
}

export type SkinReference = {
  sha256: string;
  maskSha256: string;
  width: number;
  height: number;
  corePixels: number;
  lab: Lab;
};

/** The reference skin: mean CIELAB of the still inside its mask's core. */
export async function loadSkinReference(
  still: string,
  mask: string,
  signal?: AbortSignal,
): Promise<SkinReference> {
  await checkStillIsSrgb(resolve(still));
  const image = await decodeStill(resolve(still), "skin-reference", signal);
  const { width, height } = image;
  const maskPath =
    mask === AUTO_MATTE
      ? await stillSkinMask({ path: resolve(still), width, height }, signal)
      : resolve(mask);
  const matte = await decodeStill(maskPath, "skin-reference-matte", signal);
  if (image.width !== matte.width || image.height !== matte.height)
    passageError(
      "comp-auto-color-skin",
      `The reference mask is ${matte.width}x${matte.height}; the still is ${image.width}x${image.height}`,
      { path: "skin-reference-matte" },
    );
  const gray = new Uint8Array(image.width * image.height);
  for (let i = 0; i < gray.length; i++) gray[i] = matte.rgba[i * 4]!;
  const core = skinCore(gray, image.width, image.height);
  const { pixels, lab } = meanCoreLab([{ rgba: image.rgba, core }]);
  if (pixels < L.corePixels)
    passageError(
      "comp-auto-color-skin",
      `The reference mask's core has ${pixels} pixels; it needs at least ${L.corePixels} (skin more than ${L.coreErosion} px inside the mask)`,
      { path: "skin-reference-matte" },
    );
  return {
    sha256: image.sha256,
    maskSha256: matte.sha256,
    width: image.width,
    height: image.height,
    corePixels: pixels,
    lab,
  };
}

// --- Matte sequence ------------------------------------------------------------------

/** A full-range RGB sequence asset (the media path's requirement). */
function sequenceAsset(
  clip: ColorClip,
  pattern: string,
  manifestPath: string,
  manifestBytes: Uint8Array,
): Extract<CompositionAsset, { type: "sequence" }> {
  return {
    id: SKIN_MATTE_ID,
    type: "sequence",
    path: pattern,
    manifestPath,
    firstFrame: 0,
    width: clip.probe.width,
    height: clip.probe.height,
    frameCount: clip.probe.frameCount,
    frameRate: clip.probe.frameRate,
    color: {
      primaries: "bt709",
      transfer: "iec61966-2-1",
      matrix: "gbr",
      range: "pc",
    },
    sha256: sha256(manifestBytes),
  };
}

async function writeManifest(path: string, frames: string[]) {
  const manifest = CompositionSequenceManifestSchema.parse({
    schemaVersion: "composition-sequence-1",
    frames,
  });
  const bytes = Buffer.from(JSON.stringify(manifest) + "\n");
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes, { flag: "wx" });
  return bytes;
}

/**
 * Pin the user's matte frames (`pattern` with one `%0Nd`, frame 0 first) with
 * a manifest written at `manifestPath`. Each frame must exist; sizes are
 * checked when the media path reads them.
 */
export async function pinSkinMatte(
  clip: ColorClip,
  pattern: string,
  manifestPath: string,
) {
  const source = resolve(pattern);
  const frames: string[] = [];
  for (let ordinal = 0; ordinal < clip.probe.frameCount; ordinal++) {
    const path = compositionSequenceFramePath(source, ordinal);
    const bytes = await readFile(path).catch(() =>
      passageError(
        "comp-auto-color-skin",
        `The skin matte has no frame ${ordinal} (${path}); it needs one per source frame (${clip.probe.frameCount}), numbered from 0`,
        { path: "skin-matte" },
      ),
    );
    frames.push(sha256(bytes));
  }
  const bytes = await writeManifest(manifestPath, frames);
  return sequenceAsset(clip, source, manifestPath, bytes);
}

/**
 * The matte's luma bytes for `ordinals`, read through the composition media
 * path. A matte must be opaque gray (R = G = B, alpha 255): the prediction
 * reads one byte per pixel.
 */
export async function readSkinMatte(
  asset: Extract<CompositionAsset, { type: "sequence" }>,
  ordinals: readonly number[],
  options: ColorFrameOptions = {},
): Promise<Map<number, Uint8Array>> {
  const unique = [...new Set(ordinals)].sort((a, b) => a - b);
  const prepared = await prepareCompositionVisualMedia({
    asset,
    sourceDirectory: dirname(resolve(asset.manifestPath)),
    cacheDirectory: compositionMediaCacheDirectory(options.cacheDirectory),
    ordinals: unique,
    ...(options.limits ? { limits: options.limits } : {}),
    signal: options.signal,
  });
  const out = new Map<number, Uint8Array>();
  for (const frame of prepared.frames) {
    const { rgba } = decodeCompositionRgbaPng(
      await readFile(prepared.assetPaths[frame.id]!),
    );
    const gray = new Uint8Array(rgba.length / 4);
    for (let i = 0; i < gray.length; i++) {
      const r = rgba[i * 4]!;
      if (
        rgba[i * 4 + 1] !== r ||
        rgba[i * 4 + 2] !== r ||
        rgba[i * 4 + 3] !== 255
      )
        passageError(
          "comp-auto-color-skin",
          `Skin matte frame ${frame.ordinal} is not opaque gray at pixel ${i}`,
          { path: "skin-matte" },
        );
      gray[i] = r;
    }
    out.set(frame.ordinal, gray);
  }
  return out;
}

/**
 * Matte frames one feathering read prepares. Each media-path read verifies
 * every frame of the pinned sequence, so frames are read in chunks, not one
 * by one (which grows with the square of the clip length).
 */
export const SKIN_FEATHER_READ_FRAMES = 64;

/**
 * The derived matte sequence for feathered shots: frames inside `feathered`
 * ranges are blurred (`featherMatte`), the rest are copied byte for byte.
 */
export async function writeFeatheredSkinMatte(
  clip: ColorClip,
  original: Extract<CompositionAsset, { type: "sequence" }>,
  feathered: readonly (readonly [number, number])[],
  directory: string,
  manifestPath: string,
  options: ColorFrameOptions = {},
) {
  await mkdir(directory, { recursive: false });
  const inside = (ordinal: number) =>
    feathered.some(([start, end]) => start <= ordinal && ordinal < end);
  const pending = Array.from(
    { length: clip.probe.frameCount },
    (_, ordinal) => ordinal,
  ).filter(inside);
  let next = 0;
  let chunk = new Map<number, Uint8Array>();
  const pattern = join(directory, "m.%06d.png");
  const frames: string[] = [];
  const { width, height } = clip.probe;
  for (let ordinal = 0; ordinal < clip.probe.frameCount; ordinal++) {
    options.signal?.throwIfAborted();
    const target = compositionSequenceFramePath(pattern, ordinal);
    if (!inside(ordinal)) {
      await copyFile(
        compositionSequenceFramePath(original.path, ordinal),
        target,
      );
      frames.push(sha256(await readFile(target)));
      continue;
    }
    if (!chunk.has(ordinal)) {
      // Feathered ordinals are visited in order, so the next chunk starts here.
      const ids = pending.slice(next, next + SKIN_FEATHER_READ_FRAMES);
      next += ids.length;
      chunk = await readSkinMatte(original, ids, options);
    }
    const gray = chunk.get(ordinal)!;
    const soft = featherMatte(gray, width, height);
    const rgba = new Uint8Array(width * height * 4);
    for (let i = 0; i < soft.length; i++)
      rgba.set([soft[i]!, soft[i]!, soft[i]!, 255], i * 4);
    const png = encodeColorPng(width, height, rgba);
    await writeFile(target, png, { flag: "wx" });
    frames.push(sha256(png));
  }
  const bytes = await writeManifest(manifestPath, frames);
  return sequenceAsset(clip, pattern, manifestPath, bytes);
}

/** The constant key every shot's skin stage starts with. */
export function skinMatchKey(): ColorCorrectionEffect {
  return {
    id: SKIN_MATCH_KEY_ID,
    effect: "grade.key",
    params: { matteMode: 1, offsetMode: 1 },
    inputs: { [GRADE_KEY_MATTE_SLOT]: SKIN_MATTE_ID },
  };
}

const cdl = (slopes: readonly number[]): ColorCorrectionEffect => ({
  id: SKIN_MATCH_CDL_ID,
  effect: "grade.cdl",
  params: {
    slopeR: roundTo(slopes[0]!, 6),
    slopeG: roundTo(slopes[1]!, 6),
    slopeB: roundTo(slopes[2]!, 6),
  },
});

// --- Solver --------------------------------------------------------------------------

export type SkinShotDetail = {
  /**
   * `clipped`: every ×0.75 scaling of the move still clipped too much of
   * the core, so the shot is left uncorrected.
   */
  status: "matched" | "outside" | "clipped" | "within-dead-band" | "no-skin";
  corePixels: number;
  before: Lab | null;
  target: Lab | null;
  /** Δab to the reference before the correction. */
  distanceBefore: number | null;
  /** The a*b* move the fit aims for (after bound, strength and clip scaling). */
  correction: number;
  clipScale: number;
  feathered: boolean;
  slopes: [number, number, number] | null;
};

/** Mean Lab of encoded float pixels scaled by `slopes` (no quantization). */
function scaledLab(pixels: Float64Array, slopes: readonly number[]): Lab {
  const n = pixels.length / 3;
  const sum = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const lab = linearToLab([
      srgbToLinear(Math.min(1, pixels[i * 3]! * slopes[0]!)),
      srgbToLinear(Math.min(1, pixels[i * 3 + 1]! * slopes[1]!)),
      srgbToLinear(Math.min(1, pixels[i * 3 + 2]! * slopes[2]!)),
    ]);
    sum[0]! += lab[0];
    sum[1]! += lab[1];
    sum[2]! += lab[2];
  }
  return [sum[0]! / n, sum[1]! / n, sum[2]! / n];
}

function solve3(m: number[][], v: number[]): number[] {
  const det = (a: number[][]) =>
    a[0]![0]! * (a[1]![1]! * a[2]![2]! - a[1]![2]! * a[2]![1]!) -
    a[0]![1]! * (a[1]![0]! * a[2]![2]! - a[1]![2]! * a[2]![0]!) +
    a[0]![2]! * (a[1]![0]! * a[2]![1]! - a[1]![1]! * a[2]![0]!);
  const d = det(m);
  if (!Number.isFinite(d) || Math.abs(d) < 1e-12) return [0, 0, 0];
  return [0, 1, 2].map(
    (c) =>
      det(m.map((row, r) => row.map((value, k) => (k === c ? v[r]! : value)))) /
      d,
  );
}

/** Slopes moving the pixels' mean to `want` (Gauss–Newton, clamped). */
function fitSlopes(pixels: Float64Array, want: Lab): [number, number, number] {
  let s = [1, 1, 1];
  for (let iteration = 0; iteration < L.iterations; iteration++) {
    const f = scaledLab(pixels, s);
    const residual = [want[0] - f[0], want[1] - f[1], want[2] - f[2]];
    if (Math.hypot(...residual) < 1e-4) break;
    const h = 1e-3;
    const jacobian = [0, 1, 2].map(() => [0, 0, 0]);
    for (let k = 0; k < 3; k++) {
      const up = [...s],
        down = [...s];
      up[k]! += h;
      down[k]! -= h;
      const a = scaledLab(pixels, up),
        b = scaledLab(pixels, down);
      for (let r = 0; r < 3; r++) jacobian[r]![k] = (a[r]! - b[r]!) / (2 * h);
    }
    const step = solve3(jacobian, residual);
    s = s.map((value, k) =>
      Math.min(L.slope[1], Math.max(L.slope[0], value + step[k]!)),
    );
  }
  return s as [number, number, number];
}

/**
 * One shot's skin match: `frames` are the shot's samples after the stages
 * before skin matching (straight RGBA8), `mattes` their matte bytes by
 * ordinal. Returns the CDL to append after the key (or none) and the detail.
 */
export function solveSkinShot(
  frames: readonly ColorFrame[],
  mattes: ReadonlyMap<number, Uint8Array>,
  width: number,
  height: number,
  reference: SkinReference,
  strength: number,
): { effects: ColorCorrectionEffect[]; detail: SkinShotDetail } {
  const cores = frames.map((frame) => ({
    rgba: frame.rgba,
    core: skinCore(mattes.get(frame.ordinal)!, width, height),
  }));
  const { pixels, lab: before } = meanCoreLab(cores);
  const none = (
    status: SkinShotDetail["status"],
    target: Lab | null = null,
  ): { effects: ColorCorrectionEffect[]; detail: SkinShotDetail } => ({
    effects: [],
    detail: {
      status,
      corePixels: pixels,
      before: pixels ? before : null,
      target,
      distanceBefore: pixels ? deltaAb(before, reference.lab) : null,
      correction: 0,
      clipScale: 1,
      feathered: false,
      slopes: null,
    },
  });
  if (pixels < L.corePixels) return none("no-skin");
  const distance = deltaAb(before, reference.lab);
  if (distance * strength < L.deadBand)
    // The target keeps the shot's own L*, as every other target does.
    return none("within-dead-band", [
      before[0],
      reference.lab[1],
      reference.lab[2],
    ]);
  const outside = distance > L.maxCorrection;
  const move = Math.min(distance, L.maxCorrection) * strength;
  // Evenly spaced core pixels as encoded floats for the fit.
  const total = pixels,
    stride = Math.max(1, Math.ceil(total / L.fitPixels));
  const fit: number[] = [];
  let seen = 0;
  for (const { rgba, core } of cores)
    for (let i = 0; i < core.length; i++)
      if (core[i] && seen++ % stride === 0)
        fit.push(
          rgba[i * 4]! / 255,
          rgba[i * 4 + 1]! / 255,
          rgba[i * 4 + 2]! / 255,
        );
  const values = Float64Array.from(fit);
  const direction = [
    (reference.lab[1] - before[1]) / distance,
    (reference.lab[2] - before[2]) / distance,
  ];
  let clipScale = 1,
    slopes: [number, number, number] = [1, 1, 1],
    applied = move,
    clippedOut = false;
  for (let attempt = 0; attempt <= L.clipRetries; attempt++) {
    applied = move * clipScale;
    const want: Lab = [
      before[0],
      before[1] + direction[0]! * applied,
      before[2] + direction[1]! * applied,
    ];
    slopes = fitSlopes(values, want);
    // Added clipping in the core: a channel pushed to 1 that was below it.
    let clipped = 0;
    for (let i = 0; i < values.length / 3; i++)
      for (let c = 0; c < 3; c++)
        if (values[i * 3 + c]! < 1 && values[i * 3 + c]! * slopes[c]! >= 1) {
          clipped++;
          break;
        }
    if (clipped / (values.length / 3) <= L.clipBudget) break;
    if (attempt === L.clipRetries) {
      slopes = [1, 1, 1];
      applied = 0;
      clippedOut = true;
      break;
    }
    clipScale *= 0.75;
  }
  const target: Lab = [
    before[0],
    before[1] + direction[0]! * applied,
    before[2] + direction[1]! * applied,
  ];
  return {
    effects: applied > 0 ? [cdl(slopes)] : [],
    detail: {
      status: clippedOut ? "clipped" : outside ? "outside" : "matched",
      corePixels: pixels,
      before,
      target,
      distanceBefore: distance,
      correction: applied,
      clipScale,
      feathered: applied > L.featherAbove,
      slopes: applied > 0 ? slopes : null,
    },
  };
}
