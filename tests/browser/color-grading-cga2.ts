/**
 * CGA2 A1: solver 2's prediction equals what the renderer draws. Synthetic
 * clips (a flat, warm, desaturated one; a narrow-range one that needs the
 * S-curve; a look alone; and a look followed by the solver) are corrected
 * with `auto-color --engine grade --write-composition`, rendered losslessly
 * (`comp render --format png8`) with Canvas and WebGL2, and every frame is
 * compared with `applyColorEffects` on the media path's frames:
 * Canvas exactly, WebGL2 within one code value (A1's check: the CG2 parity
 * bound).
 * CGA2 A3: the same for look 2 — a matrix-curves look at 60% (a strength key
 * over a mixer and curves) and a LUT look (a pinned `lut` asset).
 * CGA2 A4: highlight roll-off after a skin-keyed vibrance correction.
 * CGA2 A5: held shot grades at an exact cut and single-shot A4 parity.
 * CGT T4: skin matching through a matte sequence, hard and feathered: the
 * prediction reads the matte the renderer draws.
 *
 *   pnpm test:browser:color-grading-cga2
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  applyColorEffects,
  autoColorClip,
  fitColorLook2,
  loadColorLook,
  openColorClip,
  parseColorLook,
  readColorFrames,
  type AutoColorReport,
} from "@still-shift/animation-engine";
import { decodeCompositionRgbaPng } from "../../packages/animation-engine/src/composition-media-color.ts";
import { encodeColorPng } from "../../packages/animation-engine/src/composition-color-png.ts";
import { readSkinMatte } from "../../packages/animation-engine/src/composition-color-skin.ts";
import {
  CGA_FLAT_COMBINED,
  CGA_SYNTHETIC,
  cgaDegrade,
  cgaDegradeAll,
  cgaHighlightProtectionFrame,
  cgaLookDocument,
  cgaReferenceFrames,
  cgaTungstenFrame,
  cgaTwoShotFrames,
  writeCgaClip,
  type CgaDegradation,
} from "../../benchmarks/fixtures/color/cga-synthetic.ts";

const root = resolve(import.meta.dirname, "../..");
type Fixture = {
  changes: readonly CgaDegradation[];
  /** Apply CGA_LOOK_MATRIX at the default strength first. */
  look?: boolean;
  /** Run the solver (default: true, or false with a look, as the CLI). */
  adaptive?: boolean;
  /** Effects the run must contain. */
  expect: readonly string[];
};
const FIXTURES: Record<string, Fixture> = {
  // A warm, desaturated clip with lifted blacks: white balance, levels and a
  // skin-keyed vibrance boost.
  flat: {
    changes: CGA_FLAT_COMBINED,
    expect: ["grade.curves", "grade.cdl", "grade.key", "grade.primary"],
  },
  // A narrow tonal range: levels and the kink-guarded S-curve as well.
  narrow: {
    changes: [{ kind: "contrast", black: 0.2, white: 0.75 }],
    expect: ["grade.cdl", "grade.curves"],
  },
  // `look apply`: the look alone, as grade.rgb-mixer.
  look: { changes: [], look: true, expect: ["grade.rgb-mixer"] },
  // look+auto: the look's out-of-range values carried into the keyed run
  // (the mode with the row outside the A0 bound).
  "look-auto": {
    changes: CGA_FLAT_COMBINED,
    look: true,
    adaptive: true,
    expect: ["grade.rgb-mixer", "grade.cdl", "grade.key", "grade.primary"],
  },
};

const work = await mkdtemp(join(tmpdir(), "cga2-render-"));
const cacheDirectory = join(work, "media-cache");
try {
  for (const [name, fixture] of Object.entries(FIXTURES))
    await fixtureParity(name, fixture);
  await highlightParity();
  await adaptiveGradeParity();
  await perShotParity();
  await lookParity();
  await skinParity("skin-near", [212, 160, 150]);
  await skinParity("skin-far", [196, 170, 112]);
  console.log("CGA2 render parity: ok");
} finally {
  await rm(work, { recursive: true, force: true });
}

async function fixtureParity(name: string, fixture: Fixture) {
  const frames = cgaDegradeAll(cgaReferenceFrames(), fixture.changes);
  const input = join(work, `${name}.mkv`);
  await writeCgaClip(input, frames);
  const composition = join(work, `${name}.composition.json`);
  const report = await autoColorClip({
    input,
    writeComposition: composition,
    cacheDirectory,
    ...(fixture.look ? { look: parseColorLook(cgaLookDocument()) } : {}),
    ...(fixture.adaptive !== undefined ? { adaptive: fixture.adaptive } : {}),
  });
  const ids: string[] = report.effects.map((effect) => effect.effect);
  for (const id of fixture.expect)
    assert.ok(ids.includes(id), `${name}: ${id} in ${ids.join(", ")}`);
  assert.ok(
    ids.every((id) => id.startsWith("grade.")),
    `${name}: one grade.* run`,
  );
  if (name === "narrow")
    assert.ok(
      report.effects.some((effect) => "master" in effect.params),
      "the S-curve is rendered",
    );
  await renderParity(name, input, composition, report);
}

async function highlightParity() {
  const name = "highlight-roll-off";
  const frame = cgaHighlightProtectionFrame();
  const input = join(work, `${name}.mkv`);
  await writeCgaClip(
    input,
    Array<Uint8Array>(CGA_SYNTHETIC.frameCount).fill(frame),
  );
  const composition = join(work, `${name}.composition.json`);
  const report = await autoColorClip({
    input,
    writeComposition: composition,
    engine: "grade",
    cacheDirectory,
    protectHighlights: true,
    toggles: { exposure: false, contrast: false, whiteBalance: false },
  });
  assert.equal(report.effects.at(-1)?.effect, "grade.tonal");
  assert.equal(report.change.clippedFraction, 0);
  await renderParity(name, input, composition, report);
}

async function adaptiveGradeParity() {
  const name = "bradford-luma-zones";
  const input = join(work, `${name}.mkv`);
  await writeCgaClip(
    input,
    Array<Uint8Array>(CGA_SYNTHETIC.frameCount).fill(cgaTungstenFrame()),
  );
  const composition = join(work, `${name}.composition.json`);
  const options = {
    input,
    engine: "grade" as const,
    cacheDirectory,
    whiteBalanceModel: "adaptation" as const,
    zoneExposure: true,
    lumaContrast: true,
    toggles: { saturation: false },
  };
  const report = await autoColorClip({
    ...options,
    neutralRegion: { x: 1, y: 0, width: 1, height: 160 },
    writeComposition: composition,
  });
  assert.ok(
    report.effects.some(({ effect }) => effect === "grade.white-balance"),
  );
  assert.ok(report.effects.some(({ id }) => id === "auto-zone-exposure"));
  assert.ok(report.effects.some(({ params }) => params.lumaMix === 1));
  await renderParity(name, input, composition, report);

  // Per-shot mode rejects --neutral-region, so the single-shot comparison
  // relies on automatic Bradford white balance. The tungsten frame has no
  // pixels the automatic near-neutral mask trusts, so it uses the flat clip,
  // whose cast the automatic estimate does correct.
  const flat = join(work, "single-shot-flat.mkv");
  await writeCgaClip(
    flat,
    cgaDegradeAll(cgaReferenceFrames(), CGA_FLAT_COMBINED),
  );
  const automatic = { ...options, input: flat };
  const baseline = join(work, "single-shot-static.composition.json");
  const baselineReport = await autoColorClip({
    ...automatic,
    writeComposition: baseline,
  });
  // Without these, a run whose automatic corrections vanished would still
  // match its per-shot twin and the comparison would test nothing.
  assert.ok(
    baselineReport.effects.some(
      ({ effect }) => effect === "grade.white-balance",
    ),
  );
  assert.ok(
    baselineReport.effects.some(({ id }) => id === "auto-zone-exposure"),
  );
  await renderParity("single-shot-static", flat, baseline, baselineReport);
  const single = join(work, "single-shot.composition.json");
  const singleReport = await autoColorClip({
    ...automatic,
    writeComposition: single,
    perShot: true,
  });
  assert.equal(singleReport.temporal?.shots.length, 1);
  assert.deepEqual(singleReport.effects, baselineReport.effects);
  assert.deepEqual(singleReport.decisions, baselineReport.decisions);
  assert.deepEqual(singleReport.predicted, baselineReport.predicted);
  assert.deepEqual(await readFile(single), await readFile(baseline));
  await renderParity(
    "single-shot",
    flat,
    single,
    singleReport,
    "single-shot-static",
  );
}

async function perShotParity() {
  const input = join(work, "two-shots.mkv");
  await writeCgaClip(input, cgaTwoShotFrames());
  const composition = join(work, "two-shots.composition.json");
  const report = await autoColorClip({
    input,
    writeComposition: composition,
    engine: "grade",
    perShot: true,
    cacheDirectory,
    look: parseColorLook(cgaLookDocument()),
    adaptive: true,
    protectHighlights: true,
    zoneExposure: true,
    lumaContrast: true,
  });
  const temporal = report.temporal;
  assert.ok(temporal);
  assert.deepEqual(
    temporal.shots.map(({ start, endExclusive }) => [start, endExclusive]),
    [
      [0, 5],
      [5, 12],
    ],
  );
  const whiteBalance = temporal.shots.map(({ effects }) =>
    effects.find(({ id }) => id === "auto-white-balance"),
  );
  assert.ok(whiteBalance.every(Boolean));
  assert.notDeepEqual(whiteBalance[0]!.params, whiteBalance[1]!.params);
  const keyed = temporal.tracks
    .flatMap(({ params }) => Object.values(params ?? {}))
    .filter(
      (value) =>
        value &&
        typeof value === "object" &&
        "keys" in value &&
        !Array.isArray(value),
    );
  assert.ok(keyed.length);
  for (const value of keyed) {
    const { keys } = value as {
      keys: { frame: number; interpolation: string }[];
    };
    assert.deepEqual(
      keys.map(({ frame, interpolation }) => [frame, interpolation]),
      [
        [0, "hold"],
        [5, "hold"],
      ],
    );
  }
  await renderParity("two-shots", input, composition, report);
}

/** A3: look 2 fitted on a toned edit, as a keyed matrix-curves run and a LUT. */
async function lookParity() {
  const raw = cgaDegrade(cgaReferenceFrames(), {
    kind: "contrast",
    black: 0.1,
    white: 0.85,
  });
  const second = cgaDegrade(cgaReferenceFrames(1), {
    kind: "contrast",
    black: 0.1,
    white: 0.85,
  });
  const before = [join(work, "look-a.mkv"), join(work, "look-b.mkv")];
  await writeCgaClip(before[0]!, raw);
  await writeCgaClip(before[1]!, second);
  const after = join(work, "look-after.mkv");
  await writeCgaClip(after, [
    ...cgaReferenceFrames(1).slice(5, 12),
    ...cgaReferenceFrames().slice(0, 8),
  ]);
  for (const model of ["matrix-curves", "lut"] as const) {
    const { look, cube } = await fitColorLook2(before, after, {
      cacheDirectory,
      step: 4,
      model,
      lutPath: "look.cube",
    });
    const lookPath = join(work, `${model}.look.json`);
    if (cube) await writeFile(join(work, "look.cube"), cube);
    await writeFile(lookPath, JSON.stringify(look));
    const composition = join(work, `look-${model}.composition.json`);
    const report = await autoColorClip({
      input: before[0]!,
      look: await loadColorLook(look, lookPath),
      engine: "grade",
      writeComposition: composition,
      cacheDirectory,
    });
    const ids = report.effects.map((effect) => effect.effect);
    assert.deepEqual(
      ids,
      model === "lut"
        ? ["grade.lut"]
        : ["grade.key", "grade.rgb-mixer", "grade.curves"],
    );
    await renderParity(`look-${model}`, before[0]!, composition, report);
  }
}

async function renderParity(
  name: string,
  input: string,
  composition: string,
  report: AutoColorReport,
  equalTo?: string,
  /** T4: the skin key's matte by ordinal, as the composition reads it. */
  skinMattes?: ReadonlyMap<number, Uint8Array>,
) {
  const ids = [...report.effects, ...(report.temporal?.tracks ?? [])].map(
    (effect) => effect.effect,
  );

  const clip = await openColorClip(input, { cacheDirectory });
  const source = await readColorFrames(
    clip,
    Array.from({ length: CGA_SYNTHETIC.frameCount }, (_, i) => i),
    { cacheDirectory },
  );
  const expected = source.map((frame) => {
    const shot = report.temporal?.tracks.length
      ? report.temporal.shots.find(
          ({ start, endExclusive }) =>
            start <= frame.ordinal && frame.ordinal < endExclusive,
        )
      : undefined;
    return applyColorEffects(
      [...report.effects, ...(shot?.effects ?? [])],
      frame.rgba,
      skinMattes
        ? new Map([["auto-skin-match-key", skinMattes.get(frame.ordinal)!]])
        : undefined,
    );
  });

  const results: Record<string, { max: number; channelsOff: number }> = {};
  for (const backend of ["canvas2d", "webgl2"] as const) {
    const out = join(work, `${name}-${backend}`);
    const run = spawnSync(
      "pnpm",
      [
        "--silent",
        "still-shift",
        "comp",
        "render",
        "--input",
        composition,
        "--output",
        join(out, "frame.%06d.png"),
        "--format",
        "png8",
        "--backend",
        backend,
      ],
      { cwd: root, encoding: "utf8" },
    );
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const files = (await readdir(out))
      .filter((file) => file.endsWith(".png"))
      .sort();
    assert.equal(files.length, CGA_SYNTHETIC.frameCount);
    let max = 0,
      channelsOff = 0;
    for (const [i, file] of files.entries()) {
      const { rgba } = decodeCompositionRgbaPng(
        await readFile(join(out, file)),
      );
      if (equalTo) {
        const reference = decodeCompositionRgbaPng(
          await readFile(join(work, `${equalTo}-${backend}`, file)),
        );
        assert.deepEqual(
          rgba,
          reference.rgba,
          `${backend} A4 pixels at frame ${i}`,
        );
      }
      const want = expected[i]!;
      for (let p = 0; p < want.length; p += 4)
        for (let c = 0; c < 3; c++) {
          const d = Math.abs(rgba[p + c]! - want[p + c]!);
          if (d) channelsOff++;
          if (d > max) max = d;
        }
    }
    results[backend] = { max, channelsOff };
  }
  console.log(JSON.stringify({ fixture: name, effects: ids, results }));
  assert.equal(
    results.canvas2d!.max,
    0,
    `${name}: Canvas equals the prediction`,
  );
  assert.ok(results.webgl2!.max <= 1, `${name}: WebGL2 within one code value`);
}

/** T4: a two-shot clip with a skin square, its matte and a reference still. */
async function skinParity(name: string, referenceSkin: number[]) {
  const { width: W, height: H } = CGA_SYNTHETIC;
  const inSkin = (x: number, y: number) =>
    x >= 18 && x < 78 && y >= 40 && y < 120;
  const picture = (background: number[], skin: number[]) => {
    const rgba = new Uint8Array(W * H * 4);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const t = ((x * 7 + y * 3) % 23) - 11;
        const base = inSkin(x, y) ? skin : background;
        rgba.set(
          [...base.map((v) => Math.max(0, Math.min(255, v + t))), 255],
          (y * W + x) * 4,
        );
      }
    return rgba;
  };
  const matte = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const v = inSkin(x, y) ? 255 : 0;
      matte.set([v, v, v, 255], (y * W + x) * 4);
    }
  const dir = join(work, name);
  await mkdir(join(dir, "matte"), { recursive: true });
  const input = join(dir, "clip.mkv");
  await writeCgaClip(input, [
    ...Array.from({ length: 6 }, () => picture([70, 80, 95], [214, 160, 150])),
    ...Array.from({ length: 6 }, () =>
      picture([170, 175, 165], [200, 166, 134]),
    ),
  ]);
  for (let i = 0; i < 12; i++)
    await writeFile(
      join(dir, "matte", `m.${String(i).padStart(6, "0")}.png`),
      encodeColorPng(W, H, matte),
    );
  const still = join(dir, "reference.png"),
    mask = join(dir, "mask.png");
  await writeFile(
    still,
    encodeColorPng(W, H, picture([120, 120, 120], referenceSkin)),
  );
  await writeFile(mask, encodeColorPng(W, H, matte));
  const composition = join(dir, "skin.composition.json");
  const report = await autoColorClip({
    input,
    writeComposition: composition,
    engine: "grade",
    perShot: true,
    sampleFrames: 6,
    cacheDirectory,
    skinMatte: join(dir, "matte", "m.%06d.png"),
    skinReference: still,
    skinReferenceMatte: mask,
  });
  const skin = report.temporal?.skin;
  assert.ok(skin);
  if (name === "skin-far") assert.ok(skin.matte.feathered);
  // The matte the composition binds (the feathered copy when there is one),
  // read through the media path.
  const parsed = JSON.parse(await readFile(composition, "utf8")) as {
    assets: { id: string; path: string; manifestPath: string }[];
  };
  const asset = parsed.assets.find(({ id }) => id === "skin-matte")!;
  const absolute = {
    ...asset,
    path: resolve(dirname(composition), asset.path),
    manifestPath: resolve(dirname(composition), asset.manifestPath),
  } as Parameters<typeof readSkinMatte>[0];
  const mattes = await readSkinMatte(
    absolute,
    Array.from({ length: CGA_SYNTHETIC.frameCount }, (_, i) => i),
    { cacheDirectory },
  );
  await renderParity(name, input, composition, report, undefined, mattes);
}
