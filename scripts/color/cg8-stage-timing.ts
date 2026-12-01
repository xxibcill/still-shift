/**
 * CG8 source-stage timing on the 4K fixture (docs/color-grading-cg8-decisions.md
 * § 3 "Performance"): the CG7 memory group's generated 4K UHD 10-bit clip
 * (FFmpeg testsrc2, FFV1 4:2:2, declared S-Log3), prepared into the 16-bit
 * scene cache by the real loader, then one frame through `sourceStagePixels`
 * in ACEScct with one grade:
 *
 * - CG7 `clip` exit, 8-bit output (the baseline);
 * - ACES 2.0 SDR output transform, 8-bit and 16-bit (direct path) output;
 * - ACES 2.0 with ACES 1.3 RGC.
 *
 * Each case runs `--runs` times (default 3) after one warm-up; the median is
 * reported. CPU time in Node, the same float64 code the page runs. Results go
 * to research/color-grading-cg8/stage-timing-4k.json.
 *
 *   node --import tsx scripts/color/cg8-stage-timing.ts [--runs 3]
 */
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { cpus, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  compositionEffectDefinition,
  type CompositionAsset,
} from "@still-shift/scene-contract";
import { prepareCompositionVisualMedia } from "../../packages/animation-engine/src/composition-media-cache.ts";
import {
  compositionMediaChecksum,
  probeCompositionVideo,
} from "../../packages/animation-engine/src/composition-media-probe.ts";
import { decodeScenePng } from "../../packages/animation-engine/src/composition-media-scene.ts";
import {
  sourceEncodingOf,
  sourceStagePixels,
  type SourceStage,
} from "../../packages/renderer-core/src/composition/render/float-grade.ts";
import type { RenderEffect } from "../../packages/renderer-core/src/composition/render/graph.ts";

const root = resolve(import.meta.dirname, "../..");
const runsArgument = process.argv.indexOf("--runs");
const runs =
  runsArgument === -1 ? 3 : Number(process.argv[runsArgument + 1] ?? "3");
if (!Number.isInteger(runs) || runs < 1) throw Error("--runs must be >= 1");

const directory = await mkdtemp(join(tmpdir(), "cg8-timing-"));
try {
  const clip = join(directory, "uhd-10bit.mkv");
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=3840x2160:rate=24",
    "-frames:v",
    "1",
    "-pix_fmt",
    "yuv422p10le",
    "-color_range",
    "tv",
    "-colorspace",
    "bt709",
    "-c:v",
    "ffv1",
    clip,
  ]);
  const probe = await probeCompositionVideo(clip, { colorManaged: true });
  const asset: Extract<CompositionAsset, { type: "video" }> = {
    id: "uhd",
    type: "video",
    path: "uhd-10bit.mkv",
    sha256: await compositionMediaChecksum(clip),
    width: probe.width,
    height: probe.height,
    frameCount: probe.frameCount,
    frameRate: probe.frameRate,
    color: { ...probe.color, encoding: "sony-slog3-sgamut3" },
  };
  const prepared = await prepareCompositionVisualMedia({
    asset,
    sourceDirectory: directory,
    cacheDirectory: join(directory, "cache"),
    ordinals: [0],
    scene: true,
  });
  const { width, height, samples } = decodeScenePng(
    await readFile(prepared.assetPaths[prepared.frames[0]!.id]!),
  );

  const grade = {
    id: "g",
    effect: "grade.primary",
    enabled: true,
    params: {
      ...Object.fromEntries(
        Object.entries(
          compositionEffectDefinition("grade.primary")!.properties,
        ).map(([key, property]) => [key, property.default]),
      ),
      gainMaster: 1.3,
      saturation: 1.1,
    },
  } as RenderEffect;
  const base: SourceStage = {
    working: "acescct",
    encoding: sourceEncodingOf(asset.color),
    effects: [grade],
  };
  const cases: [string, SourceStage, "8" | "16"][] = [
    ["cg7-clip-8bit", base, "8"],
    ["aces2-8bit", { ...base, output: "aces-2.0-sdr-100nit-rec709" }, "8"],
    [
      "aces2-16bit-direct",
      { ...base, output: "aces-2.0-sdr-100nit-rec709" },
      "16",
    ],
    [
      "aces2-rgc-8bit",
      {
        ...base,
        output: "aces-2.0-sdr-100nit-rec709",
        gamutCompression: "aces-rgc-1.3",
      },
      "8",
    ],
  ];
  const pixels = width * height;
  const timings: Record<string, { medianMs: number; runsMs: number[] }> = {};
  for (const [name, stage, depth] of cases) {
    const out =
      depth === "16"
        ? new Uint16Array(pixels * 4)
        : new Uint8ClampedArray(pixels * 4);
    sourceStagePixels(samples, width, height, stage, out); // warm-up
    const runsMs: number[] = [];
    for (let run = 0; run < runs; run++) {
      const started = performance.now();
      sourceStagePixels(samples, width, height, stage, out);
      runsMs.push(Math.round(performance.now() - started));
    }
    const sorted = [...runsMs].sort((a, b) => a - b);
    timings[name] = {
      medianMs: sorted[Math.floor(sorted.length / 2)]!,
      runsMs,
    };
    console.log(`${name}: median ${timings[name].medianMs} ms (${runsMs})`);
  }
  let unique = 0;
  {
    const seen = new Set<number>();
    for (let i = 0; i < samples.length; i += 4)
      seen.add(
        samples[i]! * 4294967296 + samples[i + 1]! * 65536 + samples[i + 2]!,
      );
    unique = seen.size;
  }
  const results = {
    schemaVersion: "cg8-stage-timing-1",
    date: new Date().toLocaleDateString("sv-SE"),
    fixture:
      "ffmpeg lavfi testsrc2=size=3840x2160:rate=24, 1 frame, yuv422p10le, FFV1, bt709 matrix / tv range; declared sony-slog3-sgamut3 (the CG7 memory group's 4K fixture)",
    frame: { width, height, pixels, uniqueSamples: unique },
    stage: "ACEScct, one grade.primary (gainMaster 1.3, saturation 1.1)",
    host: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      cpu: cpus()[0]?.model ?? "unknown",
    },
    runs,
    timings,
    aces2OverClip:
      Math.round(
        (timings["aces2-8bit"]!.medianMs / timings["cg7-clip-8bit"]!.medianMs) *
          100,
      ) / 100,
  };
  await mkdir(join(root, "research/color-grading-cg8"), { recursive: true });
  await writeFile(
    join(root, "research/color-grading-cg8/stage-timing-4k.json"),
    JSON.stringify(results, null, 2) + "\n",
  );
  console.log(JSON.stringify(results, null, 2));
} finally {
  await rm(directory, { recursive: true, force: true });
}
