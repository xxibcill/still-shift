/**
 * Film grain 2.0.0 timing (film grain plan, slice G6): one `stylize.grain`
 * effect on an opaque frame, through the Canvas kernel and the WebGL backend, at
 * 1080p and 4K for each `size`, with and without `bandpass`, plus the heaviest
 * case (`bandpass`, `chroma` and a fractional `evolution` together).
 *
 *   node --import tsx scripts/composition/film-grain-benchmark.ts \
 *     [--hardware] [--allow-load] [--runs 3] [--only 1080p/webgl2,4k/webgl2/size-1] [--output file.json]
 *
 * `--hardware` uses the machine's GPU instead of the pinned software renderer.
 * Each row has a hash of the output, so results before and after an
 * optimisation can be compared byte for byte.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { cpus, loadavg, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createServer } from "vite";
import {
  assertPinnedRenderEnvironment,
  launchRenderBrowser,
  probeRenderEnvironment,
} from "@still-shift/execution-runtime";
import type * as Page from "./film-grain-benchmark-page.ts";

const root = resolve(import.meta.dirname, "../..");
const option = (name: string) => {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
};
const profile = process.argv.includes("--hardware") ? "hardware" : "pinned";
const runs = Number(option("--runs") ?? "3");
if (!Number.isInteger(runs) || runs < 1) throw Error("--runs must be >= 1");
const only = option("--only")?.split(",");

const base = { amount: 0.5, seed: 37, evolution: 12, chroma: 0, response: 1 };
const settings = [1, 2, 4, 8].flatMap((size) => [
  { name: `size-${size}`, params: { ...base, size, bandpass: 0 } },
  { name: `size-${size}-band`, params: { ...base, size, bandpass: 0.5 } },
]);
settings.push(
  ...[1, 8].map((size) => ({
    name: `size-${size}-heaviest`,
    params: { ...base, size, bandpass: 0.5, chroma: 0.5, evolution: 12.5 },
  })),
);
const cases = (
  [
    ["1080p", 1920, 1080],
    ["4k", 3840, 2160],
  ] as const
)
  .flatMap(([frame, width, height]) =>
    (["canvas2d", "webgl2"] as const).flatMap((backend) =>
      settings.map(({ name, params }) => ({
        id: `${frame}/${backend}/${name}`,
        input: { backend, width, height, params, runs },
      })),
    ),
  )
  .filter(({ id }) => !only || only.some((part) => id.includes(part)));
if (!cases.length) throw Error(`No case matches --only ${only?.join()}`);

// The pinned renderer uses every core, so other work on the machine distorts it.
const busy = () => loadavg()[0]! / cpus().length;
const loadBefore = busy();
if (loadBefore > 0.4 && !process.argv.includes("--allow-load"))
  throw Error(
    `The machine is busy (load ${loadBefore.toFixed(2)} per core); wait, or pass --allow-load to check output hashes only`,
  );

const cache = await mkdtemp(join(tmpdir(), "film-grain-benchmark-"));
const server = await createServer({
  root,
  configFile: false,
  cacheDir: cache,
  logLevel: "error",
  server: { host: "127.0.0.1", port: 0 },
});
await server.listen();
const browser = await launchRenderBrowser({ profile });
const rows: {
  id: string;
  medianMs: number;
  runsMs: number[];
  path: string;
  hash: string;
}[] = [];
try {
  const page = await browser.newPage();
  await page.addInitScript("window.__name = (fn) => fn;");
  await page.goto(server.resolvedUrls!.local[0]!);
  const environment = await probeRenderEnvironment(page);
  if (profile === "pinned") assertPinnedRenderEnvironment(environment);
  for (const { id, input } of cases) {
    const result = await page.evaluate(async (value) => {
      const path = "/scripts/composition/film-grain-benchmark-page.ts";
      return ((await import(path)) as typeof Page).timeFilmGrain(value);
    }, input);
    const runsMs = result.ms.map((value) => Math.round(value * 10) / 10);
    const medianMs = [...runsMs].sort((a, b) => a - b)[
      Math.floor(runsMs.length / 2)
    ]!;
    rows.push({ id, medianMs, runsMs, path: result.path, hash: result.hash });
    console.log(
      `${id.padEnd(34)} ${medianMs.toFixed(1).padStart(9)} ms  ${result.path.padEnd(8)} ${result.hash}`,
    );
  }
  const output = option("--output");
  if (output) {
    await mkdir(dirname(resolve(output)), { recursive: true });
    await writeFile(
      resolve(output),
      JSON.stringify(
        {
          schemaVersion: "film-grain-benchmark-1",
          date: new Date().toLocaleDateString("sv-SE"),
          profile,
          environment,
          host: { cpu: cpus()[0]?.model ?? "unknown", threads: cpus().length },
          loadPerCoreBefore: Math.round(loadBefore * 100) / 100,
          runs,
          rows,
        },
        null,
        2,
      ) + "\n",
    );
  }
} finally {
  await browser.close();
  await server.close();
  await rm(cache, { recursive: true, force: true });
}
