/**
 * CG8 browser group: the direct high-bit output path through real exports
 * (docs/color-grading-cg8-decisions.md § 4).
 *
 * - An S-Log3 10-bit ramp in an ACEScct composition with the ACES 2.0 output
 *   transform, exported as png8 (the 8-bit composite) and png16 / hevc10 /
 *   prores422hq / prores4444 through the direct path, on Canvas and WebGL2.
 * - png16 stays within half an 8-bit code plus half a 16-bit code of png8 and
 *   keeps more distinct levels; the 10-bit video exports keep more luma
 *   levels than the same export forced through the 8-bit path
 *   (`--transport png_pipe`); tags match; decoded pixels match png16.
 * - prores4444 (direct): tags match, decoded pixels match png16, alpha opaque.
 * - A legacy single clip without effects: png16 is png8 × 257 exactly.
 * - A legacy clip whose source carries alpha is refused by the direct path:
 *   png16 is the 8-bit composite (png8 × 257) and warns.
 * - Warnings: none on the direct path, `comp-output-precision` otherwise.
 *
 * Results go to research/color-grading-cg8/browser-results.json.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import type { CompositionAsset } from "@still-shift/scene-contract";
import {
  compositionMediaChecksum,
  probeCompositionVideo,
} from "../../packages/animation-engine/src/composition-media-probe.ts";
import { renderComposition } from "../../packages/animation-engine/src/composition-render.ts";
import { repositoryRoot as root } from "../helpers/color-grading-browser.ts";

const run = promisify(execFile);
type Video = Extract<CompositionAsset, { type: "video" }>;
const cg0 = join(root, "benchmarks/fixtures/color/cg0");
const work = await mkdtemp(join(tmpdir(), "cg8-browser-"));

/** Raw decode of an output frame through FFmpeg (it applies the stream's tags). */
async function decode(path: string, pixFmt: string, frame = 0) {
  const { stdout } = await run(
    "ffmpeg",
    [
      "-v",
      "error",
      "-i",
      path,
      "-vf",
      `select=eq(n\\,${frame})`,
      "-frames:v",
      "1",
      "-f",
      "rawvideo",
      "-pix_fmt",
      pixFmt,
      "-",
    ],
    { encoding: "buffer", maxBuffer: 1 << 28 },
  );
  return stdout as Buffer;
}
const u16 = (b: Buffer) =>
  new Uint16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
const distinct = (values: ArrayLike<number>, step = 1, offset = 0) => {
  const seen = new Set<number>();
  for (let i = offset; i < values.length; i += step) seen.add(values[i]!);
  return seen.size;
};
async function probe(path: string) {
  const { stdout } = await run("ffprobe", [
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "stream=pix_fmt,color_range,color_space,color_transfer,color_primaries",
    "-of",
    "json",
    path,
  ]);
  return JSON.parse(stdout).streams[0] as Record<string, string>;
}

async function clipComposition(
  name: string,
  file: string,
  managed: boolean,
  effects: unknown[],
) {
  const dir = join(work, name);
  await mkdir(dir, { recursive: true });
  await copyFile(
    isAbsolute(file) ? file : join(cg0, `ramps/${file}`),
    join(dir, "ramp.mkv"),
  );
  const probed = await probeCompositionVideo(join(dir, "ramp.mkv"), {
    colorManaged: managed,
  });
  const asset: Video = {
    id: "ramp",
    type: "video",
    path: "ramp.mkv",
    sha256: await compositionMediaChecksum(join(dir, "ramp.mkv")),
    width: probed.width,
    height: probed.height,
    frameCount: probed.frameCount,
    frameRate: probed.frameRate,
    color: managed
      ? { ...probed.color, encoding: "sony-slog3-sgamut3" }
      : probed.color,
  };
  const doc = {
    schemaVersion: "composition-1",
    id: `cg8-${name}`,
    width: asset.width,
    height: asset.height,
    fps: 24,
    frameCount: Math.min(2, asset.frameCount),
    background: "#000000",
    ...(managed
      ? {
          colorManagement: {
            workingSpace: "acescct",
            outputTransform: "aces-2.0-sdr-100nit-rec709",
          },
        }
      : {}),
    assets: [asset],
    layers: [
      {
        id: "clip",
        type: "video",
        asset: "ramp",
        fit: "stretch",
        transform: { position: [asset.width / 2, asset.height / 2] },
        ...(effects.length ? { effects } : {}),
      },
    ],
  };
  const path = join(dir, "composition.json");
  await writeFile(path, JSON.stringify(doc));
  return { dir, path, width: asset.width, height: asset.height };
}

const results: Record<string, unknown> = {};
try {
  const GRADE = [
    {
      id: "g",
      effect: "grade.primary",
      params: { gainMaster: 1.3, contrast: 1.1 },
    },
  ];
  const managed = await clipComposition(
    "managed",
    "sony-slog3-10bit.mkv",
    true,
    GRADE,
  );
  const render = async (
    comp: { dir: string; path: string },
    label: string,
    format: "png8" | "png16" | "hevc10" | "prores422hq" | "prores4444",
    backend: "canvas2d" | "webgl2",
    transport?: "png_pipe" | "raw_rgba",
  ) => {
    const ext =
      format === "png8" || format === "png16"
        ? ".%06d.png"
        : format === "hevc10"
          ? ".mp4"
          : ".mov";
    const outputPath = join(comp.dir, `${label}-${backend}${ext}`);
    const result = await renderComposition({
      compositionPath: comp.path,
      outputPath,
      backend,
      cacheDirectory: join(work, "cache"),
      format,
      ...(transport ? { transport } : {}),
    });
    return {
      file: outputPath.replace("%06d", "000000"),
      warnings: result.warnings.map((w) => w.code),
      messages: result.warnings.map((w) => w.message),
      direct: result.metrics.directOutput === true,
    };
  };

  const bound = 0.5 / 255 + 0.5 / 65535;
  for (const backend of ["canvas2d", "webgl2"] as const) {
    const png8 = await render(managed, "png8", "png8", backend);
    const png16 = await render(managed, "png16", "png16", backend);
    assert.equal(png8.direct, false, `${backend} png8 is 8-bit`);
    assert.equal(png16.direct, true, `${backend} png16 is direct`);
    assert.deepEqual(png16.warnings, [], `${backend} png16 has no warning`);
    const a = await decode(png8.file, "rgba");
    const b = u16(await decode(png16.file, "rgba64le"));
    let worst = 0;
    for (let i = 0; i < a.length; i++)
      if (i % 4 !== 3)
        worst = Math.max(worst, Math.abs(b[i]! / 65535 - a[i]! / 255));
    const levels8 = distinct(a, 4, 1),
      levels16 = distinct(b, 4, 1);
    results[`managed-${backend}-png`] = {
      worstVsPng8: worst,
      bound,
      greenLevels: { png8: levels8, png16: levels16 },
    };
    assert.ok(worst <= bound, `${backend} png16 within bound (${worst})`);
    assert.ok(levels16 > levels8, `${backend} png16 keeps more levels`);

    for (const format of ["hevc10", "prores422hq"] as const) {
      const direct = await render(managed, format, format, backend);
      const forced = await render(
        managed,
        `${format}-8bit`,
        format,
        backend,
        "png_pipe",
      );
      assert.equal(direct.direct, true, `${backend} ${format} direct`);
      assert.deepEqual(direct.warnings, [], `${backend} ${format} no warning`);
      assert.equal(forced.direct, false);
      assert.deepEqual(forced.warnings, ["comp-output-precision"]);
      const tags = await probe(direct.file);
      const yuv = format === "hevc10" ? "yuv420p10le" : "yuv422p10le";
      // ProRes is limited range by definition and FFmpeg does not tag it
      // (composition-output-artifacts accepts the absent tag the same way).
      assert.deepEqual(
        tags,
        {
          pix_fmt: yuv,
          ...(format === "hevc10" ? { color_range: "tv" } : {}),
          color_space: "bt709",
          color_transfer: "bt709",
          color_primaries: "bt709",
        },
        `${backend} ${format} tags`,
      );
      const lumaLevels = async (file: string) => {
        const plane = u16(await decode(file, yuv)).subarray(
          0,
          managed.width * managed.height,
        );
        return distinct(plane);
      };
      const directLevels = await lumaLevels(direct.file);
      const forcedLevels = await lumaLevels(forced.file);
      // Decoded through the stream's own tags back to RGB, against png16
      // (10-bit code units): tags match pixels when the worst is small.
      const error = async (file: string) => {
        const rgb = u16(await decode(file, "rgba64le"));
        let worst = 0,
          sum = 0,
          count = 0;
        for (let i = 0; i < rgb.length; i++) {
          if (i % 4 === 3) continue;
          const d = (Math.abs(rgb[i]! - b[i]!) / 65535) * 1023;
          worst = Math.max(worst, d);
          sum += d;
          count++;
        }
        return { worst, mean: sum / count };
      };
      const directError = await error(direct.file);
      const forcedError = await error(forced.file);
      results[`managed-${backend}-${format}`] = {
        tags,
        lumaLevels: { direct: directLevels, eightBitPath: forcedLevels },
        vsPng16In10BitCodes: { direct: directError, eightBitPath: forcedError },
      };
      if (format === "prores422hq") {
        // Near-lossless: more levels survive, and decoded pixels match png16.
        assert.ok(
          directLevels > forcedLevels,
          `${backend} prores keeps more luma levels (${directLevels} vs ${forcedLevels})`,
        );
        assert.ok(directError.worst <= 1, `${backend} prores decoded vs png16`);
      }
      // Both: the direct export is no further from png16 than the 8-bit one.
      assert.ok(
        directError.mean <= forcedError.mean,
        `${backend} ${format} mean error (${directError.mean} vs ${forcedError.mean})`,
      );
    }

    // prores4444 carries alpha: the direct path writes it opaque, and the
    // decoded colour matches png16 as prores422hq does.
    const p4444 = await render(managed, "prores4444", "prores4444", backend);
    assert.equal(p4444.direct, true, `${backend} prores4444 direct`);
    assert.deepEqual(p4444.warnings, [], `${backend} prores4444 no warning`);
    const tags4444 = await probe(p4444.file);
    assert.deepEqual(
      tags4444,
      {
        pix_fmt: "yuva444p12le",
        color_space: "bt709",
        color_transfer: "bt709",
        color_primaries: "bt709",
      },
      `${backend} prores4444 tags`,
    );
    const rgba4444 = u16(await decode(p4444.file, "rgba64le"));
    let worst4444 = 0;
    for (let i = 0; i < rgba4444.length; i++)
      if (i % 4 !== 3)
        worst4444 = Math.max(
          worst4444,
          (Math.abs(rgba4444[i]! - b[i]!) / 65535) * 1023,
        );
    // Alpha is read from the encoded 12-bit plane: a decode to rgba64le
    // widens 4095 by a shift (65520), which is not a transparency.
    const planes = u16(await decode(p4444.file, "yuva444p12le"));
    const pixels = managed.width * managed.height;
    const alphaPlane = planes.subarray(3 * pixels, 4 * pixels);
    const alphaCodes = [Math.min(...alphaPlane), Math.max(...alphaPlane)];
    results[`managed-${backend}-prores4444`] = {
      tags: tags4444,
      worstVsPng16In10BitCodes: worst4444,
      encodedAlphaMinMax12Bit: alphaCodes,
    };
    assert.ok(worst4444 <= 1, `${backend} prores4444 decoded vs png16`);
    assert.deepEqual(
      alphaCodes,
      [4095, 4095],
      `${backend} prores4444 alpha is opaque`,
    );
  }

  // Legacy single clip, no effects: the direct path adds no levels, and
  // its 16-bit output is the 8-bit render widened exactly.
  const legacy = await clipComposition("legacy", "bt709-10bit.mkv", false, []);
  for (const backend of ["canvas2d", "webgl2"] as const) {
    const png8 = await render(legacy, "png8", "png8", backend);
    const png16 = await render(legacy, "png16", "png16", backend);
    assert.equal(png16.direct, true);
    const a = await decode(png8.file, "rgba");
    const b = u16(await decode(png16.file, "rgba64le"));
    let mismatches = 0;
    for (let i = 0; i < a.length; i++)
      if (i % 4 !== 3 && b[i] !== a[i]! * 257) mismatches++;
    results[`legacy-${backend}`] = { mismatchesVsPng8x257: mismatches };
    assert.equal(mismatches, 0, `${backend} legacy png16 = png8 × 257`);
  }

  // Legacy clip whose source carries alpha (half-transparent grey, generated
  // here): the direct path would drop the alpha and export the grey opaque,
  // so png16 takes the 8-bit path (the clip over the black background,
  // exactly png8 × 257) and warns with the reason.
  const alphaSource = join(work, "alpha-source.mkv");
  await run("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=0x808080@0.5:s=64x16:r=24:d=0.125,format=yuva444p10le," +
      "setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv",
    "-c:v",
    "ffv1",
    "-pix_fmt",
    "yuva444p10le",
    alphaSource,
  ]);
  const alpha = await clipComposition("alpha", alphaSource, false, []);
  for (const backend of ["canvas2d", "webgl2"] as const) {
    const png8 = await render(alpha, "png8", "png8", backend);
    const png16 = await render(alpha, "png16", "png16", backend);
    assert.equal(png16.direct, false, `${backend} alpha source is not direct`);
    assert.deepEqual(png16.warnings, ["comp-output-precision"]);
    assert.match(png16.messages[0]!, /source "ramp" carries alpha \(frame 0\)/);
    const a = await decode(png8.file, "rgba");
    const b = u16(await decode(png16.file, "rgba64le"));
    let mismatches = 0;
    for (let i = 0; i < a.length; i++) if (b[i] !== a[i]! * 257) mismatches++;
    results[`legacy-alpha-${backend}`] = {
      direct: png16.direct,
      warning: png16.messages[0],
      png8Alpha: a[3],
      mismatchesVsPng8x257: mismatches,
    };
    assert.equal(mismatches, 0, `${backend} alpha png16 = png8 × 257`);
  }

  await mkdir(join(root, "research/color-grading-cg8"), { recursive: true });
  await writeFile(
    join(root, "research/color-grading-cg8/browser-results.json"),
    JSON.stringify(results, null, 2) + "\n",
  );
  console.log(JSON.stringify(results, null, 2));
  console.log("CG8 browser group passed");
} finally {
  await rm(work, { recursive: true, force: true });
}
