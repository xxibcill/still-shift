import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { format } from "prettier";
import type { Page } from "playwright";
import {
  compositionEffectDefinition,
  GRADE_EFFECT_IDS,
  type Composition,
} from "@still-shift/scene-contract";
import {
  loadComposition,
  renderComposition,
} from "@still-shift/animation-engine";
import {
  assertPinnedRenderEnvironment,
  probeRenderEnvironment,
} from "@still-shift/execution-runtime";
import { ffmpegArguments } from "@still-shift/execution-runtime/export";
import type * as Render from "../../packages/renderer-core/src/index.ts";
import type * as Luts from "../../packages/renderer-core/src/composition/render/luts.ts";
import { shapeHardwarePreview } from "./shape-hardware.ts";
import {
  CE6_NATIVE_FIXTURES,
  CG2_FLOAT_GRADE_EFFECTS,
  CG4_CURVE_GRADE_EFFECTS,
  CG5_LUT_GRADE_EFFECTS,
  CG6_KEY_GRADE_EFFECTS,
  CG7_MANAGED_GRADE_EFFECTS,
  CGT_CHROMA_GRADE_EFFECTS,
  CG13_DETAIL_GRADE_EFFECTS,
} from "../../benchmarks/fixtures/composition/ce6/catalogue.ts";

const digest = (bytes: Uint8Array | string) =>
  createHash("sha256").update(bytes).digest("hex");

/** New CE6 hashes have a separate write flag and directory; frozen baselines are read-only. */
export async function runEffectCatalogueAcceptance(
  page: Page,
  root: string,
  proof: string,
) {
  const environment = await probeRenderEnvironment(page);
  assertPinnedRenderEnvironment(environment);
  const baselineDirectory = join(
      root,
      "tests/visual/composition-effect-catalogue",
    ),
    baselinePath = join(
      baselineDirectory,
      `${environment.platform}-${environment.arch}.json`,
    ),
    writing = process.argv.includes("--write-ce6-baseline"),
    /** CGA grade effects have their own baseline file; the CE6 files stay frozen. */
    writingGrade = process.argv.includes("--write-grade-baseline"),
    /** CG2 float grade effects: their own baseline file, written once. */
    writingFloatGrade = process.argv.includes("--write-float-grade-baseline"),
    /** CG4 curve and tonal grade effects: their own baseline file. */
    writingCurveGrade = process.argv.includes("--write-curve-grade-baseline"),
    /** CG5 grade.lut (a pinned LUT asset): its own baseline file. */
    writingLutGrade = process.argv.includes("--write-lut-grade-baseline"),
    writingKeyGrade = process.argv.includes("--write-key-grade-baseline"),
    writingManagedGrade = process.argv.includes(
      "--write-managed-grade-baseline",
    ),
    /** CGT T3 grade.chroma: its own baseline file. */
    writingChromaGrade = process.argv.includes("--write-chroma-grade-baseline"),
    /** CG13a grade.midtone-detail: its own baseline file. */
    writingDetailGrade = process.argv.includes("--write-detail-grade-baseline"),
    /** stylize.grain 2.0.0 replaced the CE6 grain: its own file for that fixture. */
    writingGrain = process.argv.includes("--write-grain-baseline"),
    directory = await mkdtemp(join(tmpdir(), "ce6-native-export-"));
  const fixtures: [string, Composition][] = [];
  const fixtureLuts = new Map<
    string,
    readonly (readonly [string, string, string])[]
  >();
  const items: Record<
      string,
      { source: string; canvas2d: string[]; webgl2: string[] }
    > = {},
    reports: unknown[] = [];
  await mkdir(proof, { recursive: true });
  try {
    for (const name of CE6_NATIVE_FIXTURES) {
      console.log(`CE6 native acceptance ${name}`);
      const sourcePath = join(
          root,
          `benchmarks/fixtures/composition/ce6/${name}.json`,
        ),
        doc = JSON.parse(await readFile(sourcePath, "utf8")) as Composition;
      fixtures.push([name, doc]);
      // CG5: LUT assets are read here and prepared in the page.
      const lutTexts = await Promise.all(
        doc.assets.flatMap((asset) =>
          asset.type === "lut"
            ? [
                readFile(join(dirname(sourcePath), asset.path), "utf8").then(
                  (text) => [asset.id, asset.sha256, text] as const,
                ),
              ]
            : [],
        ),
      );
      fixtureLuts.set(name, lutTexts);
      const result = await page.evaluate(
        async ([json, lutTexts]) => {
          const doc = JSON.parse(json) as Composition,
            url = "/packages/renderer-core/src/index.ts",
            m = (await import(url)) as typeof Render,
            lutModule = (await import(
              String("/packages/renderer-core/src/composition/render/luts.ts")
            )) as typeof Luts,
            luts = new Map(
              lutTexts.map(([id, sha, text]) => [
                id,
                lutModule.prepareLut(sha, text),
              ]),
            ),
            canvases = [
              document.createElement("canvas"),
              document.createElement("canvas"),
            ],
            previews = canvases.map((canvas, i) =>
              m.createCompositionPreview(
                canvas,
                doc,
                { images: new Map(), fonts: new Map(), luts },
                { backend: i ? "webgl2" : "canvas2d" },
              ),
            ),
            hashes: [string[], string[]] = [[], []],
            pngs: [string[], string[]] = [[], []],
            samples: Record<string, string> = {},
            sampleCounts: Record<string, number> = {};
          let maxDelta = 0;
          const hash = async (bytes: Uint8ClampedArray) =>
            Array.from(
              new Uint8Array(
                await crypto.subtle.digest("SHA-256", bytes.slice().buffer),
              ),
            )
              .map((byte) => byte.toString(16).padStart(2, "0"))
              .join("");
          try {
            const forward = Array.from({ length: doc.frameCount }, (_, i) => i);
            for (const [pass, frames] of [
              forward,
              [...forward].reverse(),
              [16, 0, 31, 7, 8, 15, 16, 1, 14, 30, 0],
            ].entries())
              for (const frame of frames) {
                const rendered = previews.map((preview) =>
                    preview.renderFrame(frame),
                  ),
                  pixels = previews.map((preview) => preview.readPixels()),
                  comparison = m.compareFrames(
                    pixels[0]!,
                    pixels[1]!,
                    doc.width,
                    doc.height,
                  );
                if (!m.meetsTier(comparison, "near"))
                  throw Error(
                    `${doc.id}/${frame}: backend ${JSON.stringify(comparison)}`,
                  );
                maxDelta = Math.max(maxDelta, comparison.maxChannelDelta);
                for (const i of [0, 1]) {
                  const value = await hash(pixels[i]!);
                  if (pass && hashes[i]![frame] !== value)
                    throw Error(
                      `${doc.id}/${frame}/${i}: seek history changed pixels`,
                    );
                  if (!pass) {
                    hashes[i]!.push(value);
                    pngs[i]!.push(
                      canvases[i]!.toDataURL("image/png").split(",")[1]!,
                    );
                  }
                }
                if (!pass) {
                  sampleCounts[String(frame)] = rendered[0]!.samples;
                  if ([0, 8, 16, 31].includes(frame))
                    samples[String(frame)] = pngs[0]![frame]!;
                }
              }
          } finally {
            previews.forEach((preview) => preview.dispose());
          }
          return {
            hashes,
            pngs,
            samples,
            sampleCounts,
            maxDelta,
          };
        },
        [JSON.stringify(doc), lutTexts] as const,
      );
      items[name] = {
        source: digest(JSON.stringify(doc)),
        canvas2d: result.hashes[0],
        webgl2: result.hashes[1],
      };
      if (name === "catalogue-grade")
        assert.equal(
          result.maxDelta,
          0,
          "CGA grade effects: exact Canvas/WebGL byte parity",
        );
      reports.push({
        fixture: name,
        frames: doc.frameCount,
        reverseFrames: doc.frameCount,
        randomSeeks: 11,
        maxDelta: result.maxDelta,
        sampleCounts: result.sampleCounts,
      });
      if (writing) {
        await mkdir(baselineDirectory, { recursive: true });
        for (const [frame, png] of Object.entries(result.samples))
          await writeFile(
            join(baselineDirectory, `${name}-${frame}.png`),
            Buffer.from(png, "base64"),
          );
      }
      for (const [index, backend] of (
        ["canvas2d", "webgl2"] as const
      ).entries()) {
        const output = join(directory, `${name}-${backend}.mp4`),
          exported = await renderComposition({
            compositionPath: sourcePath,
            outputPath: output,
            backend,
          }),
          raw = await renderComposition({
            compositionPath: sourcePath,
            outputPath: join(directory, `${name}-${backend}-raw.mp4`),
            backend,
            transport: "raw_rgba",
          }),
          loaded = await loadComposition(sourcePath, backend),
          previewOutput = join(directory, `${name}-${backend}-preview.mp4`);
        assert.equal(
          raw.checksums.output,
          exported.checksums.output,
          `${name}/${backend}: repeated raw/PNG exports`,
        );
        assert.deepEqual(exported.systemFontLayers, []);
        await new Promise<void>((accept, reject) => {
          const encoder = spawn(
            "ffmpeg",
            ffmpegArguments(loaded.scene, previewOutput, "libx264", "png_pipe"),
            { stdio: ["pipe", "ignore", "pipe"] },
          );
          let errors = "";
          encoder.stderr.on("data", (chunk) => {
            errors += String(chunk);
          });
          encoder.on("error", reject);
          encoder.stdin.on("error", reject);
          encoder.on("close", (code) =>
            code === 0 ? accept() : reject(Error(`ffmpeg ${code}: ${errors}`)),
          );
          for (const png of result.pngs[index]!)
            encoder.stdin.write(Buffer.from(png, "base64"));
          encoder.stdin.end();
        });
        assert.equal(
          digest(await readFile(previewOutput)),
          digest(await readFile(output)),
          `${name}/${backend}: independent preview/export`,
        );
        reports.push({
          fixture: name,
          backend,
          frames: exported.frameCount,
          repeatedMp4: "byte-identical",
          independentPreviewMp4: "byte-identical",
          rawPngTransport: "byte-identical",
        });
      }
    }
    if (writing) {
      await writeFile(
        baselinePath,
        await format(
          JSON.stringify({
            version: "composition-effect-catalogue-baseline-1",
            environment,
            items: Object.fromEntries(
              Object.entries(items).filter(
                ([id]) =>
                  id !== "catalogue-mesh" &&
                  id !== "catalogue-grade" &&
                  id !== "catalogue-float-grade" &&
                  id !== "catalogue-curve-grade" &&
                  id !== "catalogue-lut-grade" &&
                  id !== "catalogue-key-grade" &&
                  id !== "catalogue-managed-grade" &&
                  id !== "catalogue-chroma-grade" &&
                  id !== "catalogue-detail-grade",
              ),
            ),
          }),
          { parser: "json" },
        ),
      );
      await writeFile(
        join(
          baselineDirectory,
          `${environment.platform}-${environment.arch}-mesh-1.json`,
        ),
        await format(
          JSON.stringify({
            version: "composition-mesh-catalogue-baseline-1",
            environment,
            effectVersions: Object.fromEntries(
              ["distort.mesh-warp", "distort.puppet"].map((id) => [
                id,
                compositionEffectDefinition(id)!.version,
              ]),
            ),
            items: { "catalogue-mesh": items["catalogue-mesh"] },
          }),
          { parser: "json" },
        ),
      );
    } else {
      const stored = JSON.parse(await readFile(baselinePath, "utf8"));
      assert.equal(
        stored.environment.rasterFingerprint,
        environment.rasterFingerprint,
        "CE6 raster fingerprint",
      );
      // Keep the original catalogue intact; corrected coverage has a versioned Canvas oracle.
      const transitionIds = [
        "transition.linear-wipe",
        "transition.radial-wipe",
        "transition.venetian-blinds",
        "transition.block-dissolve",
      ];
      const transitionVersion = compositionEffectDefinition(
        transitionIds[0]!,
      )!.version;
      const corrected = JSON.parse(
        await readFile(
          join(
            baselineDirectory,
            `${environment.platform}-${environment.arch}-transition-coverage-${transitionVersion}.json`,
          ),
          "utf8",
        ),
      );
      assert.equal(
        corrected.version,
        "composition-transition-coverage-baseline-1",
      );
      assert.equal(
        corrected.environment.rasterFingerprint,
        environment.rasterFingerprint,
        "Transition coverage raster fingerprint",
      );
      assert.deepEqual(
        corrected.effectVersions,
        Object.fromEntries(
          transitionIds.map((id) => [
            id,
            compositionEffectDefinition(id)!.version,
          ]),
        ),
        "Transition coverage effect versions",
      );
      assert.equal(corrected.fixture, "catalogue-transition");
      assert.equal(
        corrected.source,
        stored.items[corrected.fixture].source,
        "Transition coverage source fingerprint",
      );
      const expected = structuredClone(stored.items);
      expected[corrected.fixture].canvas2d = corrected.canvas2d;
      const grainId = "stylize.grain",
        grainFixture = "catalogue-stylize-light",
        grainVersion = compositionEffectDefinition(grainId)!.version,
        grainPath = join(
          baselineDirectory,
          `${environment.platform}-${environment.arch}-grain-${grainVersion}.json`,
        );
      if (writingGrain)
        await writeFile(
          grainPath,
          await format(
            JSON.stringify({
              version: "composition-grain-catalogue-baseline-1",
              environment,
              effectVersions: { [grainId]: grainVersion },
              items: { [grainFixture]: items[grainFixture] },
            }),
            { parser: "json" },
          ),
        );
      const grain = JSON.parse(await readFile(grainPath, "utf8"));
      assert.equal(grain.version, "composition-grain-catalogue-baseline-1");
      assert.equal(
        grain.environment.rasterFingerprint,
        environment.rasterFingerprint,
        "Grain raster fingerprint",
      );
      assert.deepEqual(grain.effectVersions, { [grainId]: grainVersion });
      assert.deepEqual(Object.keys(grain.items), [grainFixture]);
      assert.equal(
        grain.items[grainFixture].source,
        stored.items[grainFixture].source,
        "Grain source fingerprint",
      );
      expected[grainFixture] = grain.items[grainFixture];
      const mesh = JSON.parse(
        await readFile(
          join(
            baselineDirectory,
            `${environment.platform}-${environment.arch}-mesh-1.json`,
          ),
          "utf8",
        ),
      );
      assert.equal(mesh.version, "composition-mesh-catalogue-baseline-1");
      assert.equal(
        mesh.environment.rasterFingerprint,
        environment.rasterFingerprint,
      );
      assert.deepEqual(Object.keys(mesh.items), ["catalogue-mesh"]);
      assert.deepEqual(
        mesh.effectVersions,
        Object.fromEntries(
          ["distort.mesh-warp", "distort.puppet"].map((id) => [
            id,
            compositionEffectDefinition(id)!.version,
          ]),
        ),
      );
      assert.equal(
        Object.hasOwn(expected, "catalogue-mesh"),
        false,
        "Keep the original CE6 catalogue frozen",
      );
      expected["catalogue-mesh"] = mesh.items["catalogue-mesh"];
      assert.equal(Object.hasOwn(expected, "catalogue-grade"), false);
      const gradePath = join(
        baselineDirectory,
        `${environment.platform}-${environment.arch}-grade-1.json`,
      );
      const gradeVersions = Object.fromEntries(
        GRADE_EFFECT_IDS.map((id) => [
          id,
          compositionEffectDefinition(id)!.version,
        ]),
      );
      if (writingGrade)
        await writeFile(
          gradePath,
          await format(
            JSON.stringify({
              version: "composition-grade-catalogue-baseline-1",
              environment,
              effectVersions: gradeVersions,
              items: { "catalogue-grade": items["catalogue-grade"] },
            }),
            { parser: "json" },
          ),
        );
      const grade = JSON.parse(await readFile(gradePath, "utf8"));
      assert.equal(grade.version, "composition-grade-catalogue-baseline-1");
      assert.equal(
        grade.environment.rasterFingerprint,
        environment.rasterFingerprint,
      );
      assert.deepEqual(Object.keys(grade.items), ["catalogue-grade"]);
      assert.deepEqual(grade.effectVersions, gradeVersions);
      expected["catalogue-grade"] = grade.items["catalogue-grade"];
      assert.equal(Object.hasOwn(expected, "catalogue-float-grade"), false);
      const floatGradePath = join(
        baselineDirectory,
        `${environment.platform}-${environment.arch}-float-grade-1.json`,
      );
      const floatGradeVersions = Object.fromEntries(
        CG2_FLOAT_GRADE_EFFECTS.map((id) => [
          id,
          compositionEffectDefinition(id)!.version,
        ]),
      );
      if (writingFloatGrade)
        await writeFile(
          floatGradePath,
          await format(
            JSON.stringify({
              version: "composition-float-grade-catalogue-baseline-1",
              environment,
              effectVersions: floatGradeVersions,
              items: {
                "catalogue-float-grade": items["catalogue-float-grade"],
              },
            }),
            { parser: "json" },
          ),
        );
      const floatGrade = JSON.parse(await readFile(floatGradePath, "utf8"));
      assert.equal(
        floatGrade.version,
        "composition-float-grade-catalogue-baseline-1",
      );
      assert.equal(
        floatGrade.environment.rasterFingerprint,
        environment.rasterFingerprint,
      );
      assert.deepEqual(Object.keys(floatGrade.items), [
        "catalogue-float-grade",
      ]);
      assert.deepEqual(floatGrade.effectVersions, floatGradeVersions);
      expected["catalogue-float-grade"] =
        floatGrade.items["catalogue-float-grade"];
      // CG4: curve and tonal grade effects, their own cell and baseline file.
      assert.equal(Object.hasOwn(expected, "catalogue-curve-grade"), false);
      const curveGradePath = join(
        baselineDirectory,
        `${environment.platform}-${environment.arch}-curve-grade-1.json`,
      );
      const curveGradeVersions = Object.fromEntries(
        CG4_CURVE_GRADE_EFFECTS.map((id) => [
          id,
          compositionEffectDefinition(id)!.version,
        ]),
      );
      if (writingCurveGrade)
        await writeFile(
          curveGradePath,
          await format(
            JSON.stringify({
              version: "composition-curve-grade-catalogue-baseline-1",
              environment,
              effectVersions: curveGradeVersions,
              items: {
                "catalogue-curve-grade": items["catalogue-curve-grade"],
              },
            }),
            { parser: "json" },
          ),
        );
      const curveGrade = JSON.parse(await readFile(curveGradePath, "utf8"));
      assert.equal(
        curveGrade.version,
        "composition-curve-grade-catalogue-baseline-1",
      );
      assert.equal(
        curveGrade.environment.rasterFingerprint,
        environment.rasterFingerprint,
      );
      assert.deepEqual(Object.keys(curveGrade.items), [
        "catalogue-curve-grade",
      ]);
      assert.deepEqual(curveGrade.effectVersions, curveGradeVersions);
      expected["catalogue-curve-grade"] =
        curveGrade.items["catalogue-curve-grade"];
      // CG5: grade.lut, its own cell and baseline file.
      assert.equal(Object.hasOwn(expected, "catalogue-lut-grade"), false);
      const lutGradePath = join(
        baselineDirectory,
        `${environment.platform}-${environment.arch}-lut-grade-1.json`,
      );
      const lutGradeVersions = Object.fromEntries(
        CG5_LUT_GRADE_EFFECTS.map((id) => [
          id,
          compositionEffectDefinition(id)!.version,
        ]),
      );
      if (writingLutGrade)
        await writeFile(
          lutGradePath,
          await format(
            JSON.stringify({
              version: "composition-lut-grade-catalogue-baseline-1",
              environment,
              effectVersions: lutGradeVersions,
              items: { "catalogue-lut-grade": items["catalogue-lut-grade"] },
            }),
            { parser: "json" },
          ),
        );
      const lutGrade = JSON.parse(await readFile(lutGradePath, "utf8"));
      assert.equal(
        lutGrade.version,
        "composition-lut-grade-catalogue-baseline-1",
      );
      assert.equal(
        lutGrade.environment.rasterFingerprint,
        environment.rasterFingerprint,
      );
      assert.deepEqual(Object.keys(lutGrade.items), ["catalogue-lut-grade"]);
      assert.deepEqual(lutGrade.effectVersions, lutGradeVersions);
      expected["catalogue-lut-grade"] = lutGrade.items["catalogue-lut-grade"];
      // CG6: grade.key, its own cell and baseline file.
      assert.equal(Object.hasOwn(expected, "catalogue-key-grade"), false);
      const keyGradePath = join(
        baselineDirectory,
        `${environment.platform}-${environment.arch}-key-grade-1.json`,
      );
      const keyGradeVersions = Object.fromEntries(
        [...CG6_KEY_GRADE_EFFECTS, "grade.primary"].map((id) => [
          id,
          compositionEffectDefinition(id)!.version,
        ]),
      );
      if (writingKeyGrade)
        await writeFile(
          keyGradePath,
          await format(
            JSON.stringify({
              version: "composition-key-grade-catalogue-baseline-1",
              environment,
              effectVersions: keyGradeVersions,
              items: { "catalogue-key-grade": items["catalogue-key-grade"] },
            }),
            { parser: "json" },
          ),
        );
      const keyGrade = JSON.parse(await readFile(keyGradePath, "utf8"));
      assert.equal(
        keyGrade.version,
        "composition-key-grade-catalogue-baseline-1",
      );
      assert.equal(
        keyGrade.environment.rasterFingerprint,
        environment.rasterFingerprint,
      );
      assert.deepEqual(Object.keys(keyGrade.items), ["catalogue-key-grade"]);
      assert.deepEqual(keyGrade.effectVersions, keyGradeVersions);
      expected["catalogue-key-grade"] = keyGrade.items["catalogue-key-grade"];
      // CG7: a color-managed composition (ACEScct), its own cell and file.
      assert.equal(Object.hasOwn(expected, "catalogue-managed-grade"), false);
      const managedGradePath = join(
        baselineDirectory,
        `${environment.platform}-${environment.arch}-managed-grade-1.json`,
      );
      const managedGradeVersions = Object.fromEntries(
        CG7_MANAGED_GRADE_EFFECTS.map((id) => [
          id,
          compositionEffectDefinition(id)!.version,
        ]),
      );
      if (writingManagedGrade)
        await writeFile(
          managedGradePath,
          await format(
            JSON.stringify({
              version: "composition-managed-grade-catalogue-baseline-1",
              environment,
              effectVersions: managedGradeVersions,
              items: {
                "catalogue-managed-grade": items["catalogue-managed-grade"],
              },
            }),
            { parser: "json" },
          ),
        );
      const managedGrade = JSON.parse(await readFile(managedGradePath, "utf8"));
      assert.equal(
        managedGrade.version,
        "composition-managed-grade-catalogue-baseline-1",
      );
      assert.equal(
        managedGrade.environment.rasterFingerprint,
        environment.rasterFingerprint,
      );
      assert.deepEqual(Object.keys(managedGrade.items), [
        "catalogue-managed-grade",
      ]);
      assert.deepEqual(managedGrade.effectVersions, managedGradeVersions);
      expected["catalogue-managed-grade"] =
        managedGrade.items["catalogue-managed-grade"];
      // CGT T3: grade.chroma, its own cell and baseline file.
      assert.equal(Object.hasOwn(expected, "catalogue-chroma-grade"), false);
      const chromaGradePath = join(
        baselineDirectory,
        `${environment.platform}-${environment.arch}-chroma-grade-1.json`,
      );
      const chromaGradeVersions = Object.fromEntries(
        CGT_CHROMA_GRADE_EFFECTS.map((id) => [
          id,
          compositionEffectDefinition(id)!.version,
        ]),
      );
      if (writingChromaGrade)
        await writeFile(
          chromaGradePath,
          await format(
            JSON.stringify({
              version: "composition-chroma-grade-catalogue-baseline-1",
              environment,
              effectVersions: chromaGradeVersions,
              items: {
                "catalogue-chroma-grade": items["catalogue-chroma-grade"],
              },
            }),
            { parser: "json" },
          ),
        );
      const chromaGrade = JSON.parse(await readFile(chromaGradePath, "utf8"));
      assert.equal(
        chromaGrade.version,
        "composition-chroma-grade-catalogue-baseline-1",
      );
      assert.equal(
        chromaGrade.environment.rasterFingerprint,
        environment.rasterFingerprint,
      );
      assert.deepEqual(Object.keys(chromaGrade.items), [
        "catalogue-chroma-grade",
      ]);
      assert.deepEqual(chromaGrade.effectVersions, chromaGradeVersions);
      expected["catalogue-chroma-grade"] =
        chromaGrade.items["catalogue-chroma-grade"];
      // CG13a: grade.midtone-detail, its own cell and baseline file.
      assert.equal(Object.hasOwn(expected, "catalogue-detail-grade"), false);
      const detailGradePath = join(
        baselineDirectory,
        `${environment.platform}-${environment.arch}-detail-grade-1.json`,
      );
      const detailGradeVersions = Object.fromEntries(
        CG13_DETAIL_GRADE_EFFECTS.map((id) => [
          id,
          compositionEffectDefinition(id)!.version,
        ]),
      );
      if (writingDetailGrade)
        await writeFile(
          detailGradePath,
          await format(
            JSON.stringify({
              version: "composition-detail-grade-catalogue-baseline-1",
              environment,
              effectVersions: detailGradeVersions,
              items: {
                "catalogue-detail-grade": items["catalogue-detail-grade"],
              },
            }),
            { parser: "json" },
          ),
        );
      const detailGrade = JSON.parse(await readFile(detailGradePath, "utf8"));
      assert.equal(
        detailGrade.version,
        "composition-detail-grade-catalogue-baseline-1",
      );
      assert.equal(
        detailGrade.environment.rasterFingerprint,
        environment.rasterFingerprint,
      );
      assert.deepEqual(Object.keys(detailGrade.items), [
        "catalogue-detail-grade",
      ]);
      assert.deepEqual(detailGrade.effectVersions, detailGradeVersions);
      expected["catalogue-detail-grade"] =
        detailGrade.items["catalogue-detail-grade"];
      assert.deepEqual(items, expected, "CE6 full-frame hashes");
    }
    const hardware = await shapeHardwarePreview(root, fixtures, fixtureLuts);
    await writeFile(
      join(proof, "native-acceptance.json"),
      JSON.stringify(
        {
          environment,
          reports,
          hardware,
          baseline: writing ? "created new CE6 baseline" : "exact",
        },
        null,
        2,
      ) + "\n",
    );
    console.log(
      "Native CE6 acceptance:",
      JSON.stringify({
        reports,
        hardware,
        baseline: writing ? "created CE6" : "exact",
      }),
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
