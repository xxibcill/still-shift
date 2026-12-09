/**
 * CGA CLI commands (`comp color-stats`, `comp look fit|apply`,
 * `comp auto-color`): option handling and output safety on the tracked
 * synthetic fixtures.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CompositionSchema } from "@still-shift/scene-contract";
import {
  AutoColorReportSchema,
  fitColorLook,
} from "@still-shift/animation-engine";
import { runCli } from "../../tools/still-shift-cli/src/cli.ts";
import {
  cgaDegrade,
  cgaDegradeAll,
  cgaHighlightProtectionFrame,
  cgaMirror,
  cgaReferenceFrames,
  cgaTungstenFrame,
  cgaTwoShotFrames,
  writeCgaClip,
} from "../../benchmarks/fixtures/color/cga-synthetic.ts";

let root: string;
const reference = cgaReferenceFrames();
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "cga-color-cli-"));
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});
async function run(args: string[]) {
  let stdout = "",
    stderr = "";
  const code = await runCli(["comp", ...args], {
    stdout: (value) => {
      stdout += value;
    },
    stderr: (value) => {
      stderr += value;
    },
  });
  return { code, stdout, stderr };
}
const failure = (stderr: string) =>
  JSON.parse(stderr.trim().split("\n").at(-1)!) as {
    status: string;
    diagnostics: { code: string; path: string }[];
  };

describe("CGA CLI output safety", () => {
  it("color-stats refuses an existing --output before measuring", async () => {
    const input = join(root, "stats.mkv");
    await writeCgaClip(input, reference.slice(0, 3));
    const output = join(root, "stats.json");
    await writeFile(output, "keep\n");
    const result = await run([
      "color-stats",
      "--input",
      input,
      "--output",
      output,
    ]);
    expect(result.code).not.toBe(0);
    expect(failure(result.stderr).diagnostics[0]).toMatchObject({
      code: "comp-program-output",
      path: "output",
    });
    expect(await readFile(output, "utf8")).toBe("keep\n");
  });
  it("a folder run refuses an existing summary before processing any clip", async () => {
    const folder = join(root, "folder-in");
    await mkdir(folder, { recursive: true });
    await writeCgaClip(
      join(folder, "a.mkv"),
      cgaDegrade(reference.slice(0, 3), { kind: "exposure", stops: -0.6 }),
    );
    const out = join(root, "folder-out");
    await mkdir(out, { recursive: true });
    await writeFile(join(out, "auto-color-summary.json"), "keep\n");
    const result = await run([
      "auto-color",
      "--input",
      folder,
      "--write-composition",
      out,
    ]);
    expect(result.code).not.toBe(0);
    expect(failure(result.stderr).diagnostics[0]!.code).toBe(
      "comp-program-output",
    );
    expect(await readdir(out)).toEqual(["auto-color-summary.json"]);
    expect(await readFile(join(out, "auto-color-summary.json"), "utf8")).toBe(
      "keep\n",
    );
  });
  it("look fit checks --output before reading any clip", async () => {
    const output = join(root, "look.json");
    await writeFile(output, "keep\n");
    const missing = join(root, "no-such-clip.mkv");
    for (const [args, code] of [
      [["--output", output], "comp-program-output"],
      [[], "invalid-scene"], // missing --output, not a media error
    ] as const) {
      const result = await run([
        "look",
        "fit",
        "--before",
        missing,
        "--after",
        missing,
        ...args,
      ]);
      expect(result.code).not.toBe(0);
      expect(failure(result.stderr).diagnostics[0]!.code).toBe(code);
    }
    expect(await readFile(output, "utf8")).toBe("keep\n");
  });
  it("auto-color takes a 0–1 scale per correction and rejects other values", async () => {
    const input = join(root, "scaled.mkv");
    await writeCgaClip(
      input,
      cgaDegrade(reference.slice(0, 3), { kind: "saturation", scale: 0.5 }),
    );
    const bad = await run([
      "auto-color",
      "--input",
      input,
      "--write-composition",
      join(root, "scaled-bad.json"),
      "--saturation",
      "1.5",
    ]);
    expect(bad.code).not.toBe(0);
    expect(failure(bad.stderr).diagnostics[0]).toMatchObject({
      code: "comp-program-option",
      path: "saturation",
    });
    const vibrance = async (scale: string) => {
      const result = await run([
        "auto-color",
        "--input",
        input,
        "--write-composition",
        join(root, `scaled-${scale}.json`),
        "--engine",
        "legacy",
        "--saturation",
        scale,
      ]);
      expect(result.code).toBe(0);
      const effects = JSON.parse(result.stdout).effects as {
        effect: string;
        params: { vibrance: number };
      }[];
      return effects.find((effect) => effect.effect === "color.vibrance")!
        .params.vibrance;
    };
    expect(await vibrance("0.5")).toBeLessThan(await vibrance("true"));
  });
});

describe("CGA2 A2 CLI: --scopes and --diff", () => {
  it("look apply on a folder writes report 2 and a still and sheet per clip", async () => {
    // A look fitted from the fixture's own degradation.
    const before = join(root, "a2-before.mkv"),
      after = join(root, "a2-after.mkv");
    const short = reference.slice(0, 6);
    await writeCgaClip(
      before,
      cgaDegrade(short, { kind: "saturation", scale: 0.5 }),
    );
    await writeCgaClip(after, short);
    const look = join(root, "a2.look.json");
    const fit = await run([
      "look",
      "fit",
      "--before",
      before,
      "--after",
      after,
      "--output",
      look,
      "--engine",
      "legacy",
    ]);
    expect(fit.code, fit.stderr).toBe(0);
    const folder = join(root, "a2-folder");
    await mkdir(folder, { recursive: true });
    for (const name of ["one", "two"])
      await writeCgaClip(
        join(folder, `${name}.mkv`),
        cgaDegrade(short, { kind: "exposure", stops: -0.4 }),
      );
    const out = join(root, "a2-folder-out"),
      diff = join(root, "a2-folder-diff");
    const result = await run([
      "look",
      "apply",
      "--look",
      look,
      "--input",
      folder,
      "--write-composition",
      out,
      "--engine",
      "legacy",
      "--scopes",
      "true",
      "--diff",
      diff,
    ]);
    expect(result.code, result.stderr).toBe(0);
    expect((await readdir(diff)).sort()).toEqual([
      "one.sheet.png",
      "one.still.png",
      "two.sheet.png",
      "two.still.png",
    ]);
    const summary = JSON.parse(
      await readFile(join(out, "auto-color-summary.json"), "utf8"),
    );
    expect(summary.items[0].diff).toEqual({
      still: join(diff, "one.still.png"),
      sheet: join(diff, "one.sheet.png"),
      after: "prediction",
    });
    expect(summary.items[0].scopesChange).toBeDefined();
    const report = JSON.parse(
      await readFile(join(out, "one.composition.auto-color.json"), "utf8"),
    );
    expect(report.schemaVersion).toBe("still-shift-auto-color-report-2");
    expect(report.engine).toBe("legacy");
    // look apply runs no solver, so report 2 names none (PR #80 F12).
    expect("solver" in report).toBe(false);
    expect(report.scopes.predicted.skin.lineDegrees).toBe(123);
    // A rerun refuses the existing diff files (the clip fails, nothing else
    // is overwritten).
    const rerun = await run([
      "look",
      "apply",
      "--look",
      look,
      "--input",
      join(folder, "one.mkv"),
      "--write-composition",
      join(root, "a2-rerun.composition.json"),
      "--diff",
      diff,
    ]);
    expect(rerun.code).not.toBe(0);
    expect(failure(rerun.stderr).diagnostics[0]).toMatchObject({
      code: "comp-auto-color-output",
      path: "diff",
    });
  }, 120_000);
  it("auto-color rejects a non-boolean --scopes", async () => {
    const input = join(root, "a2-scopes.mkv");
    await writeCgaClip(input, reference.slice(0, 3));
    const result = await run([
      "auto-color",
      "--input",
      input,
      "--write-composition",
      join(root, "a2-scopes.json"),
      "--scopes",
      "yes",
    ]);
    expect(result.code).not.toBe(0);
    expect(failure(result.stderr).diagnostics[0]).toMatchObject({
      code: "comp-program-option",
      path: "scopes",
    });
  });
});

describe("CGA2 A4 CLI: highlight protection", () => {
  it("writes the measured highlight roll-off into the editable grade", async () => {
    const input = join(root, "a4-highlights.mkv");
    const composition = join(root, "a4-highlights.composition.json");
    const frame = cgaHighlightProtectionFrame();
    await writeCgaClip(input, [frame, frame, frame]);
    const result = await run([
      "auto-color",
      "--input",
      input,
      "--write-composition",
      composition,
      "--engine",
      "grade",
      "--protect-highlights",
      "true",
      "--exposure",
      "false",
      "--contrast",
      "false",
      "--white-balance",
      "false",
    ]);
    expect(result.code, result.stderr).toBe(0);
    const rollOff = { effect: "grade.tonal", params: { softClipHigh: 0.9 } };
    expect(JSON.parse(result.stdout).effects.at(-1)).toMatchObject(rollOff);
    const saved = JSON.parse(await readFile(composition, "utf8"));
    expect(saved.layers[0].effects.at(-1)).toMatchObject(rollOff);
    const report = JSON.parse(
      await readFile(
        join(root, "a4-highlights.composition.auto-color.json"),
        "utf8",
      ),
    );
    expect(report.change.clippedFraction).toBe(0);
    expect(report.decisions.at(-1)).toMatchObject({
      correction: "clipping",
      applied: true,
      values: { addedClipped: 0 },
    });
  });

  it("rejects highlight protection with the legacy engine before opening media", async () => {
    const result = await run([
      "auto-color",
      "--input",
      join(root, "missing.mkv"),
      "--write-composition",
      join(root, "legacy-highlights.json"),
      "--engine",
      "legacy",
      "--protect-highlights",
      "true",
    ]);
    expect(result.code).not.toBe(0);
    expect(failure(result.stderr).diagnostics[0]).toMatchObject({
      code: "comp-auto-color-highlight-protection",
      path: "protect-highlights",
    });
  });
});

describe("CGA2 A4 CLI: Bradford neutral region", () => {
  it("samples a one-pixel rectangle before solver subsampling and records the white", async () => {
    const input = join(root, "a4-tungsten.mkv");
    const frame = cgaTungstenFrame();
    await writeCgaClip(input, [frame, frame, frame]);
    const out = join(root, "a4-tungsten.json");
    const args = [
      "auto-color",
      "--input",
      input,
      "--write-composition",
      out,
      "--engine",
      "grade",
    ];
    const diff = join(root, "a4-tungsten-diff");
    const invalid = await run([
      ...args,
      "--neutral-region",
      "96,0,1,1",
      "--diff",
      diff,
    ]);
    expect(failure(invalid.stderr).diagnostics[0]).toMatchObject({
      code: "comp-auto-color-neutral-region",
      path: "neutral-region",
      message: expect.stringContaining("inside the 96x"),
    });
    // The region fails from the probe, before the --diff folder is made.
    expect(await readdir(root)).not.toContain("a4-tungsten-diff");
    const result = await run([
      ...args,
      "--neutral-region",
      "1,0,1,1",
      "--exposure",
      "false",
      "--contrast",
      "false",
      "--saturation",
      "false",
    ]);
    expect(result.code, result.stderr).toBe(0);
    const report = JSON.parse(
      await readFile(join(root, "a4-tungsten.auto-color.json"), "utf8"),
    );
    expect(report.effects[0]).toMatchObject({ effect: "grade.white-balance" });
    const balance = report.decisions.find(
      (entry: { correction: string }) => entry.correction === "whiteBalance",
    );
    expect(balance.values).toMatchObject({
      x: 1,
      y: 0,
      width: 1,
      height: 1,
      pixels: 3,
    });
    expect(balance.values.temperature).toBeGreaterThan(3100);
    expect(balance.values.temperature).toBeLessThan(3300);
  });
});

describe("CGA2 A6 CLI defaults", () => {
  const grade = ["--engine", "grade"];
  const legacy = ["--engine", "legacy"];
  const options = [[], grade, legacy];

  it("auto-color defaults to solver 2 and preserves the explicit legacy report", async () => {
    const input = join(root, "a6-auto.mkv");
    await writeCgaClip(
      input,
      cgaDegrade(reference.slice(0, 6), { kind: "exposure", stops: -0.6 }),
    );
    for (const [index, engine] of options.entries()) {
      const reportPath = join(root, `a6-auto-${index}.report.json`);
      const result = await run([
        "auto-color",
        "--input",
        input,
        "--write-composition",
        join(root, `a6-auto-${index}.composition.json`),
        "--report",
        reportPath,
        ...engine,
      ]);
      expect(result.code, result.stderr).toBe(0);
      const report = AutoColorReportSchema.parse(
        JSON.parse(await readFile(reportPath, "utf8")),
      );
      expect(report.effects.map((effect) => effect.effect)).toEqual(
        engine === legacy ? ["color.levels"] : ["grade.cdl"],
      );
      if (engine === legacy) {
        expect(report.schemaVersion).toBe("still-shift-auto-color-report-1");
        expect(report).not.toHaveProperty("solver");
      } else {
        expect(report).toMatchObject({
          schemaVersion: "still-shift-auto-color-report-2",
          engine: "grade",
          solver: "still-shift-color-solver-2",
          scopes: { schema: "still-shift-color-scopes-1" },
        });
      }
    }
  });

  it("fits Look 2 by default and applies both look versions with the selected engine", async () => {
    const before = join(root, "a6-look-before.mkv");
    const after = join(root, "a6-look-after.mkv");
    const short = reference.slice(0, 6);
    await writeCgaClip(
      before,
      cgaDegrade(short, { kind: "contrast", black: 0.1, white: 0.85 }),
    );
    await writeCgaClip(after, short);
    const fits: string[] = [];
    const lookPaths: string[] = [];
    for (const [index, engine] of options.entries()) {
      const lookPath = join(root, `a6-${index}.look.json`);
      const result = await run([
        "look",
        "fit",
        "--before",
        before,
        "--after",
        after,
        "--output",
        lookPath,
        ...engine,
      ]);
      expect(result.code, result.stderr).toBe(0);
      lookPaths.push(lookPath);
      fits.push(await readFile(lookPath, "utf8"));
    }
    expect(fits[0]).toBe(fits[1]);
    expect(JSON.parse(fits[0]!)).toMatchObject({
      schemaVersion: "still-shift-look-2",
      fit: { selection: { requested: "auto" } },
    });
    const look1 = await fitColorLook([before], after);
    expect(look1.schemaVersion).toBe("still-shift-look-1");
    expect(fits[2]).toBe(JSON.stringify(look1, null, 2) + "\n");

    const applications: [string, readonly string[]][] = [
      [lookPaths[0]!, []],
      [lookPaths[0]!, grade],
      [lookPaths[2]!, []],
      [lookPaths[2]!, legacy],
    ];
    for (const [index, [lookPath, engine]] of applications.entries()) {
      const reportPath = join(root, `a6-apply-${index}.report.json`);
      const result = await run([
        "look",
        "apply",
        "--look",
        lookPath,
        "--input",
        before,
        "--write-composition",
        join(root, `a6-apply-${index}.composition.json`),
        "--report",
        reportPath,
        ...engine,
      ]);
      expect(result.code, result.stderr).toBe(0);
      const report = AutoColorReportSchema.parse(
        JSON.parse(await readFile(reportPath, "utf8")),
      );
      expect(report).not.toHaveProperty("solver");
      expect(report.schemaVersion).toBe(
        engine === legacy
          ? "still-shift-auto-color-report-1"
          : "still-shift-auto-color-report-2",
      );
      expect(report.effects.length).toBeGreaterThan(0);
      if (lookPath === lookPaths[2]) {
        expect(report.effects.map((effect) => effect.effect)).toEqual([
          engine === legacy ? "color.matrix" : "grade.rgb-mixer",
        ]);
      } else {
        expect(
          report.effects.every((effect) => effect.effect.startsWith("grade.")),
        ).toBe(true);
      }
    }
  }, 120_000);
});

describe("CGA2 A3 CLI: look 2", () => {
  it("look fit --engine grade writes look 2, look apply uses it, look export writes .cube or refuses CDL", async () => {
    const before = join(root, "a3-before.mkv"),
      after = join(root, "a3-after.mkv");
    const short = reference.slice(0, 6);
    await writeCgaClip(
      before,
      cgaDegrade(short, { kind: "contrast", black: 0.1, white: 0.85 }),
    );
    await writeCgaClip(after, short);
    // --model chooses a look-2 model: it needs the grade engine.
    const legacyModel = await run([
      "look",
      "fit",
      "--before",
      before,
      "--after",
      after,
      "--output",
      join(root, "a3-legacy.look.json"),
      "--engine",
      "legacy",
      "--model",
      "cdl",
    ]);
    expect(legacyModel.code).not.toBe(0);
    expect(failure(legacyModel.stderr).diagnostics[0]).toMatchObject({
      code: "comp-program-option",
      path: "model",
    });
    const look = join(root, "a3.look.json");
    const fit = await run([
      "look",
      "fit",
      "--before",
      before,
      "--after",
      after,
      "--output",
      look,
      "--engine",
      "grade",
      "--model",
      "cdl",
    ]);
    expect(fit.code, fit.stderr).toBe(0);
    const fitted = JSON.parse(fit.stdout);
    expect(fitted).toMatchObject({
      status: "fitted",
      schemaVersion: "still-shift-look-2",
      model: "cdl",
    });
    expect(fitted.candidates).toHaveLength(6);
    const document = JSON.parse(await readFile(look, "utf8"));
    expect(document.fit.selection.requested).toBe("cdl");
    // Applied through the grade engine; the legacy engine refuses a CDL look.
    const applied = await run([
      "look",
      "apply",
      "--look",
      look,
      "--input",
      before,
      "--write-composition",
      join(root, "a3-apply.composition.json"),
      "--engine",
      "grade",
      "--strength",
      "1",
    ]);
    expect(applied.code, applied.stderr).toBe(0);
    expect(
      JSON.parse(applied.stdout).effects.map(
        (e: { effect: string }) => e.effect,
      ),
    ).toEqual(document.effects.map((e: { effect: string }) => e.effect));
    const legacy = await run([
      "look",
      "apply",
      "--look",
      look,
      "--input",
      before,
      "--write-composition",
      join(root, "a3-legacy.composition.json"),
      "--engine",
      "legacy",
    ]);
    expect(legacy.code).not.toBe(0);
    expect(failure(legacy.stderr).diagnostics[0]!.code).toBe(
      "comp-look-engine",
    );
    // Export: a .cube through the CG5 bake, measured against the look.
    const cube = join(root, "a3.cube");
    const exported = await run([
      "look",
      "export",
      "--look",
      look,
      "--cube",
      cube,
    ]);
    expect(exported.code, exported.stderr).toBe(0);
    const report = JSON.parse(exported.stdout);
    expect(report).toMatchObject({
      status: "exported",
      schema: "still-shift.look-export-1",
      format: "cube",
      size: 33,
      strength: 1,
    });
    expect((await readFile(cube, "utf8")).startsWith("LUT_3D_SIZE 33")).toBe(
      true,
    );
    // An existing output is refused; exactly one format is required.
    const again = await run(["look", "export", "--look", look, "--cube", cube]);
    expect(failure(again.stderr).diagnostics[0]).toMatchObject({
      code: "comp-program-output",
      path: "cube",
    });
    const neither = await run(["look", "export", "--look", look]);
    expect(failure(neither.stderr).diagnostics[0]!.code).toBe(
      "comp-program-option",
    );
    // ASC CDL: the fit kept the encoded CDL, one grade.cdl.
    expect(document.space).toBe("encoded-srgb");
    const cc = join(root, "a3.cc");
    const cdl = await run(["look", "export", "--look", look, "--cdl", cc]);
    expect(cdl.code, cdl.stderr).toBe(0);
    expect(await readFile(cc, "utf8")).toContain("<ColorCorrection");
    // A look-1 file exports as a .cube and refuses CDL.
    const look1 = join(root, "a3-look1.json");
    expect(
      (
        await run([
          "look",
          "fit",
          "--before",
          before,
          "--after",
          after,
          "--output",
          look1,
          "--engine",
          "legacy",
        ])
      ).code,
    ).toBe(0);
    expect(
      (
        await run([
          "look",
          "export",
          "--look",
          look1,
          "--cube",
          join(root, "a3-look1.cube"),
          "--size",
          "17",
        ])
      ).code,
    ).toBe(0);
    const refused = await run([
      "look",
      "export",
      "--look",
      look1,
      "--cdl",
      join(root, "a3-look1.cc"),
    ]);
    expect(failure(refused.stderr).diagnostics[0]!.code).toBe(
      "comp-look-export",
    );
  }, 180_000);

  it("look fit --model lut writes the table beside the look and refuses an existing one first", async () => {
    const before = join(root, "a3-lut-before.mkv"),
      after = join(root, "a3-lut-after.mkv");
    const short = reference.slice(0, 6);
    await writeCgaClip(
      before,
      cgaDegrade(short, { kind: "saturation", scale: 0.6 }),
    );
    await writeCgaClip(after, short);
    const folder = join(root, "a3-lut");
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "taken.cube"), "keep\n");
    const refused = await run([
      "look",
      "fit",
      "--before",
      before,
      "--after",
      after,
      "--output",
      join(folder, "taken.json"),
      "--engine",
      "grade",
      "--model",
      "lut",
    ]);
    expect(failure(refused.stderr).diagnostics[0]!.code).toBe(
      "comp-program-output",
    );
    expect(await readdir(folder)).toEqual(["taken.cube"]);
    const fit = await run([
      "look",
      "fit",
      "--before",
      before,
      "--after",
      after,
      "--output",
      join(folder, "graded.json"),
      "--engine",
      "grade",
      "--model",
      "lut",
    ]);
    expect(fit.code, fit.stderr).toBe(0);
    expect(JSON.parse(fit.stdout).lut).toBe(join(folder, "graded.cube"));
    const look = JSON.parse(
      await readFile(join(folder, "graded.json"), "utf8"),
    );
    expect(look.assets[0].path).toBe("graded.cube");
    const applied = await run([
      "look",
      "apply",
      "--look",
      join(folder, "graded.json"),
      "--input",
      before,
      "--write-composition",
      join(root, "a3-lut-apply", "clip.json"),
      "--engine",
      "grade",
    ]);
    expect(applied.code, applied.stderr).toBe(0);
    const composition = JSON.parse(
      await readFile(join(root, "a3-lut-apply", "clip.json"), "utf8"),
    );
    expect(composition.assets[1].path).toBe(
      join("..", "a3-lut", "graded.cube"),
    );
    // A look path that appears during the fit fails the run, and the table
    // written before it is removed so it does not block the retry.
    const raced = join(folder, "raced.json");
    let stderr = "";
    const code = await runCli(
      [
        "comp",
        "look",
        "fit",
        "--before",
        before,
        "--after",
        after,
        "--output",
        raced,
        "--engine",
        "grade",
        "--model",
        "lut",
      ],
      {
        stdout: () => undefined,
        stderr: (value) => {
          stderr += value;
          if (value.includes('"progress"') && value.includes("fitting lut"))
            void writeFile(raced, "taken\n", { flag: "wx" }).catch(
              () => undefined,
            );
        },
      },
    );
    expect(code).not.toBe(0);
    expect(failure(stderr).diagnostics[0]!.code).toBe("comp-program-output");
    expect(await readFile(raced, "utf8")).toBe("taken\n");
    expect((await readdir(folder)).includes("raced.cube")).toBe(false);
  }, 180_000);
});

describe("CGA2 A5 per-shot correction", () => {
  it("requires the adaptive grade engine and a boolean opt-in", async () => {
    const input = join(root, "per-shot-options.mkv");
    await writeCgaClip(input, reference.slice(0, 3));
    for (const [args, code] of [
      [
        ["--per-shot", "true", "--engine", "legacy"],
        "comp-auto-color-per-shot",
      ],
      [
        ["--per-shot", "true", "--engine", "grade", "--adaptive", "false"],
        "comp-auto-color-per-shot",
      ],
      [["--per-shot", "sometimes"], "comp-program-option"],
    ] as const) {
      const result = await run([
        "auto-color",
        "--input",
        input,
        "--write-composition",
        join(root, "unused.json"),
        ...args,
      ]);
      expect(result.code).not.toBe(0);
      expect(failure(result.stderr).diagnostics[0]).toMatchObject({
        code,
        path: "per-shot",
      });
    }
    // One rectangle cannot mark a neutral in every shot.
    const region = await run([
      "auto-color",
      "--input",
      input,
      "--write-composition",
      join(root, "unused.json"),
      "--engine",
      "grade",
      "--per-shot",
      "true",
      "--neutral-region",
      "0,0,1,1",
    ]);
    expect(region.code).not.toBe(0);
    expect(failure(region.stderr).diagnostics[0]).toMatchObject({
      code: "comp-auto-color-neutral-region",
      path: "neutral-region",
      message: expect.stringContaining("--per-shot"),
    });
  });

  it("renders and records held grade parameters at the original cut", async () => {
    const input = join(root, "per-shot.mkv");
    await writeCgaClip(input, cgaTwoShotFrames());
    const destination = join(root, "per-shot.composition.json");
    const output = join(root, "per-shot.mp4");
    const result = await run([
      "auto-color",
      "--input",
      input,
      "--engine",
      "grade",
      "--per-shot",
      "true",
      "--frames",
      "2",
      "--write-composition",
      destination,
      "--output",
      output,
    ]);
    expect(result.code, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ shots: 2 });
    const report = AutoColorReportSchema.parse(
      JSON.parse(
        await readFile(join(root, "per-shot.auto-color.json"), "utf8"),
      ),
    );
    expect(report.schemaVersion).toBe("still-shift-auto-color-report-2");
    if (report.schemaVersion !== "still-shift-auto-color-report-2")
      throw Error("Expected report 2");
    expect(report.output?.frameCount).toBe(12);
    // MP4 subsampling loses chroma on the synthetic patch edges. The
    // lossless browser fixture checks exact parity on both sides of the cut.
    expect(report.output?.predictedRms).toBeLessThan(5);
    expect(report.sampledOrdinals).toEqual([0, 2, 4, 5, 8, 11]);
    expect(
      report.temporal?.shots.map(({ start, endExclusive }) => [
        start,
        endExclusive,
      ]),
    ).toEqual([
      [0, 5],
      [5, 12],
    ]);
    const { layers } = CompositionSchema.parse(
      JSON.parse(await readFile(destination, "utf8")),
    );
    expect(layers[0]!.effects).toEqual(report.temporal?.tracks);
    const keys = JSON.stringify(layers[0]!.effects);
    expect(keys).toContain('"frame":5');
    expect(keys).toContain('"interpolation":"hold"');
  }, 30_000);
});

describe("CGT T4 hero-shot tone matching", () => {
  const matchArgs = (input: string, name: string, extra: string[] = []) => [
    "auto-color",
    "--input",
    input,
    "--engine",
    "grade",
    "--per-shot",
    "true",
    "--write-composition",
    join(root, `${name}.composition.json`),
    ...extra,
  ];

  it("refuses --match-frame without per-shot, past the clip or on a folder", async () => {
    const input = join(root, "match-options.mkv");
    await writeCgaClip(input, reference.slice(0, 3));
    const perShot = ["--per-shot", "true"];
    for (const [args, code] of [
      [["--match-frame", "0", "--engine", "grade"], "comp-auto-color-match"],
      [
        ["--match-frame", "0", "--engine", "legacy", ...perShot],
        "comp-auto-color-match",
      ],
      [
        ["--match-frame", "3", "--engine", "grade", ...perShot],
        "comp-auto-color-match",
      ],
      [
        ["--match-frame", "-1", "--engine", "grade", ...perShot],
        "comp-program-option",
      ],
    ] as const) {
      const result = await run([
        "auto-color",
        "--input",
        input,
        "--write-composition",
        join(root, "unused-match.json"),
        ...args,
      ]);
      expect(result.code, args.join(" ")).not.toBe(0);
      expect(failure(result.stderr).diagnostics[0]).toMatchObject({
        code,
        path: "match-frame",
      });
    }
    const folder = join(root, "match-folder");
    await mkdir(folder);
    await writeCgaClip(join(folder, "a.mkv"), reference.slice(0, 3));
    const result = await run([
      "auto-color",
      "--input",
      folder,
      "--write-composition",
      join(root, "match-folder-out"),
      "--engine",
      "grade",
      "--per-shot",
      "true",
      "--match-frame",
      "0",
    ]);
    expect(result.code).not.toBe(0);
    expect(failure(result.stderr).diagnostics[0]).toMatchObject({
      code: "comp-program-option",
      path: "match-frame",
    });
  });

  it("matches the second shot to the hero with a held grade.cdl and renders", async () => {
    // Shot 2 is the hero's own pixels, mirrored (another layout, so a cut),
    // darker and warmer by known amounts.
    const input = join(root, "match.mkv");
    await writeCgaClip(input, [
      ...reference.slice(0, 5),
      ...cgaDegradeAll(cgaMirror(reference.slice(5, 12)), [
        { kind: "exposure", stops: -0.35 },
        { kind: "white-balance", temperature: 12, tint: 4 },
      ]),
    ]);
    const output = join(root, "match.mp4");
    const result = await run([
      ...matchArgs(input, "match", ["--output", output]),
      "--match-frame",
      "1",
      "--frames",
      "6",
    ]);
    expect(result.code, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      shots: 2,
      strengthScale: 1,
      match: { heroShot: 0, outside: [[], []] },
    });
    const report = AutoColorReportSchema.parse(
      JSON.parse(await readFile(join(root, "match.auto-color.json"), "utf8")),
    );
    if (report.schemaVersion !== "still-shift-auto-color-report-2")
      throw Error("Expected report 2");
    expect(report.solver).toBe("still-shift-shot-match-1");
    const match = report.temporal!.match!;
    expect(match.shots[0]).toMatchObject({ hero: true, matched: [] });
    // The warm cast also moved saturation, so all three are matched.
    expect(match.shots[1]!.matched).toEqual(
      expect.arrayContaining(["luma", "neutral"]),
    );
    const { predicted, target, before } = match.shots[1]!;
    expect(Math.abs(before.luma[1] - target.luma[1])).toBeGreaterThan(0.03);
    expect(Math.abs(predicted.luma[1] - target.luma[1])).toBeLessThanOrEqual(
      0.01,
    );
    predicted.neutral!.forEach((value, i) =>
      expect(Math.abs(Math.log(value / target.neutral![i]!))).toBeLessThan(
        0.01,
      ),
    );
    // The hero keeps no correction; the match is held from the cut.
    expect(report.temporal!.shots[0]!.effects).toEqual([]);
    expect(report.temporal!.shots[1]!.effects).toMatchObject([
      { id: "auto-shot-match", effect: "grade.cdl" },
    ]);
    const { layers } = CompositionSchema.parse(
      JSON.parse(await readFile(join(root, "match.composition.json"), "utf8")),
    );
    expect(layers[0]!.effects).toEqual(report.temporal!.tracks);
    const keys = JSON.stringify(layers[0]!.effects);
    expect(keys).toContain('"frame":5');
    expect(keys).toContain('"interpolation":"hold"');
    expect(report.output?.frameCount).toBe(12);
    expect(report.output?.predictedRms).toBeLessThan(5);
  }, 60_000);

  it("scales the match with --adaptive-strength and the correction settings, and refuses A4-only options", async () => {
    // PR #100 review: these options were accepted and ignored.
    const input = join(root, "match-settings.mkv");
    await writeCgaClip(input, [
      ...reference.slice(0, 5),
      ...cgaDegradeAll(cgaMirror(reference.slice(5, 12)), [
        { kind: "exposure", stops: -0.35 },
        { kind: "white-balance", temperature: 12, tint: 4 },
      ]),
    ]);
    const cdlOf = async (name: string, extra: string[]) => {
      const result = await run([
        ...matchArgs(input, name),
        "--match-frame",
        "1",
        "--frames",
        "6",
        ...extra,
      ]);
      expect(result.code, result.stderr).toBe(0);
      const report = AutoColorReportSchema.parse(
        JSON.parse(
          await readFile(
            join(root, `${name}.composition.auto-color.json`),
            "utf8",
          ),
        ),
      );
      if (report.schemaVersion !== "still-shift-auto-color-report-2")
        throw Error("Expected report 2");
      return {
        params: (report.temporal!.shots[1]!.effects[0]?.params ?? {}) as Record<
          string,
          number
        >,
        decisions: report.temporal!.shots[1]!.decisions,
        match: report.temporal!.match!.shots[1]!,
      };
    };
    const full = await cdlOf("match-full", []);
    const weak = await cdlOf("match-weak", ["--adaptive-strength", "0.4"]);
    // Geometric scaling: each factor's log shrinks with the strength.
    expect(Math.log(weak.params.powerG!)).toBeCloseTo(
      Math.log(full.params.powerG!) * 0.4,
      2,
    );
    const noBalance = await cdlOf("match-no-wb", ["--white-balance", "false"]);
    expect(noBalance.params).not.toHaveProperty("slopeR");
    expect(noBalance.params).not.toHaveProperty("slopeB");
    expect(noBalance.params.powerG).toBeDefined();
    expect(noBalance.match.matched).not.toContain("neutral");
    expect(
      noBalance.decisions.find((d) => d.correction === "whiteBalance"),
    ).toMatchObject({
      applied: false,
      reason: expect.stringContaining("--white-balance"),
    });
    const noExposure = await cdlOf("match-no-exposure", ["--exposure", "0"]);
    expect(noExposure.params).not.toHaveProperty("powerG");
    expect(noExposure.match.matched).not.toContain("luma");
    for (const args of [
      ["--contrast", "true"],
      ["--protect-highlights", "true"],
      ["--white-balance-model", "adaptation"],
      ["--luma-contrast", "true"],
      ["--zone-exposure", "true"],
    ]) {
      const result = await run([
        ...matchArgs(input, "match-refused"),
        "--match-frame",
        "1",
        ...args,
      ]);
      expect(result.code, args.join(" ")).not.toBe(0);
      expect(failure(result.stderr).diagnostics[0]).toMatchObject({
        code: "comp-auto-color-match",
        path: args[0]!.slice(2),
      });
    }
  }, 60_000);

  it("matches an earlier shot to a later hero, and measures both after a look", async () => {
    // PR #100 review: every other test used shot 0 as the hero and no look.
    const reportOf = async (name: string) => {
      const report = AutoColorReportSchema.parse(
        JSON.parse(
          await readFile(
            join(root, `${name}.composition.auto-color.json`),
            "utf8",
          ),
        ),
      );
      if (report.schemaVersion !== "still-shift-auto-color-report-2")
        throw Error("Expected report 2");
      return report;
    };
    // Shot 0 is darker and warmer; the hero is shot 1 (frame 7).
    const later = join(root, "match-later.mkv");
    await writeCgaClip(later, [
      ...cgaDegradeAll(cgaMirror(reference.slice(0, 5)), [
        { kind: "exposure", stops: -0.35 },
        { kind: "white-balance", temperature: 12, tint: 4 },
      ]),
      ...reference.slice(5, 12),
    ]);
    const result = await run([
      ...matchArgs(later, "match-later"),
      "--match-frame",
      "7",
      "--frames",
      "6",
    ]);
    expect(result.code, result.stderr).toBe(0);
    const report = await reportOf("match-later");
    const match = report.temporal!.match!;
    expect(match).toMatchObject({ heroFrame: 7, heroShot: 1 });
    expect(match.shots.map(({ hero }) => hero)).toEqual([false, true]);
    expect(match.shots[0]!.matched).toEqual(
      expect.arrayContaining(["luma", "neutral"]),
    );
    expect(
      Math.abs(
        match.shots[0]!.predicted.luma[1] - match.shots[0]!.target.luma[1],
      ),
    ).toBeLessThanOrEqual(0.01);
    expect(report.temporal!.shots[0]!.effects).toMatchObject([
      { id: "auto-shot-match", effect: "grade.cdl" },
    ]);
    expect(report.temporal!.shots[1]!.effects).toEqual([]);

    // With a look, the hero is measured look-then-reduce and other shots
    // reduce-then-look. A shot of the hero's own pixels must still need no
    // correction, so the two measurements agree.
    const before = join(root, "match-look-before.mkv");
    const after = join(root, "match-look-after.mkv");
    const contrast = { kind: "contrast", black: 0.1, white: 0.85 } as const;
    await writeCgaClip(before, cgaDegrade(reference.slice(0, 6), contrast));
    await writeCgaClip(after, reference.slice(0, 6));
    const look = join(root, "match.look.json");
    const fit = await run([
      "look",
      "fit",
      "--before",
      before,
      "--after",
      after,
      "--output",
      look,
    ]);
    expect(fit.code, fit.stderr).toBe(0);
    const graded = join(root, "match-look.mkv");
    await writeCgaClip(graded, [
      ...cgaDegrade(reference.slice(0, 5), contrast),
      ...cgaMirror(cgaDegrade(reference.slice(5, 12), contrast)),
    ]);
    const withLook = await run([
      ...matchArgs(graded, "match-look"),
      "--look",
      look,
      "--adaptive",
      "true",
      "--match-frame",
      "7",
      "--frames",
      "6",
    ]);
    expect(withLook.code, withLook.stderr).toBe(0);
    const lookReport = await reportOf("match-look");
    expect(lookReport.effects.length).toBeGreaterThan(0);
    expect(lookReport.temporal!.match!.heroShot).toBe(1);
    expect(lookReport.temporal!.shots.map(({ effects }) => effects)).toEqual([
      [],
      [],
    ]);
    const [shot, hero] = lookReport.temporal!.match!.shots;
    expect(Math.abs(shot!.before.luma[1] - hero!.before.luma[1])).toBeLessThan(
      0.004,
    );
  }, 60_000);

  it("leaves a single-shot clip unchanged: its one shot is the hero", async () => {
    const input = join(root, "match-single.mkv");
    await writeCgaClip(input, reference);
    const result = await run([
      ...matchArgs(input, "match-single"),
      "--match-frame",
      "4",
    ]);
    expect(result.code, result.stderr).toBe(0);
    const report = AutoColorReportSchema.parse(
      JSON.parse(
        await readFile(
          join(root, "match-single.composition.auto-color.json"),
          "utf8",
        ),
      ),
    );
    if (report.schemaVersion !== "still-shift-auto-color-report-2")
      throw Error("Expected report 2");
    expect(report.effects).toEqual([]);
    expect(report.temporal?.tracks).toEqual([]);
    expect(report.temporal?.match?.shots).toMatchObject([
      { hero: true, matched: [], outside: [] },
    ]);
    expect(report.change.medianLuma).toBe(0);
  }, 30_000);
});
