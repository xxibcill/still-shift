import { encodePreview, isPcm48, jobSound, probe } from "./preview.mjs";
import assert from "node:assert/strict";
import { join } from "node:path";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  renameSync,
  lstatSync,
} from "node:fs";
import { digest, read, run, write } from "./runtime.mjs";
import { onlyFields } from "./cue-window.mjs";
import { fpsRates, frameSample } from "./timing.mjs";
import { checkLayout, requireLayout, textBounds } from "./bounds.mjs";
import { inspectMedia } from "./media.mjs";
import { layerRanges } from "./ranges.mjs";
import { revision } from "./patch.mjs";

// What each project version can do. Every other file asks here.
const versions = {
  1: { media: false, purpose: false, stages: false },
  2: { media: true, purpose: true, stages: true },
};
export const supports = (version, feature) =>
  Boolean(versions[version]?.[feature]);
// The oldest version that covers a draft keeps older contracts in use.
export const versionFor = (needed) =>
  Number(
    Object.keys(versions).find((v) => needed.every((f) => versions[v][f])),
  );

function fields(value, allowed) {
  assert.ok(
    value && typeof value === "object" && !Array.isArray(value),
    "expected object",
  );
  onlyFields(value, allowed, "unknown field");
}
function identifier(id) {
  assert.ok(
    typeof id === "string" && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(id),
    "invalid ID " + id,
  );
}
function checkAudio(path, first, count) {
  const streams = probe(path);
  const [s] = streams;
  assert.ok(
    isPcm48(streams) && s.time_base === "1/48000",
    "expected mono or stereo PCM16 WAV at 48 kHz",
  );
  assert.ok(
    Number.isSafeInteger(first) &&
      first >= 0 &&
      first + count <= Number(s.duration_ts),
    "audio window outside source",
  );
}

// Only explicitly constrained flat solids are tested. A larger rectangle
// allows directed travel off screen. Unsupported transforms fail closed.
export function checkBounds(doc, rule, renderer) {
  fields(rule, ["layer", "rect"]);
  const l = doc.layers.find((x) => x.id === rule.layer);
  assert.ok(
    l?.type === "solid" && !l.threeD && !l.parent && !l.effects?.length,
    "expected an unparented 2D solid without effects",
  );
  const { rect } = rule;
  assert.ok(
    Array.isArray(rect) &&
      rect.length === 4 &&
      rect.every(Number.isFinite) &&
      rect[2] > rect[0] &&
      rect[3] > rect[1],
    "invalid rectangle",
  );
  for (let f = l.inPoint ?? 0; f < (l.outPoint ?? doc.frameCount); f++) {
    const state = renderer
      .evaluateComp(doc, f)
      .layers.find((x) => x.id === l.id);
    const { left, top, right, bottom } = state.bounds;
    assert.ok(
      left >= rect[0] - 1e-6 &&
        top >= rect[1] - 1e-6 &&
        right <= rect[2] + 1e-6 &&
        bottom <= rect[3] + 1e-6,
      l.id +
        " outside bounds at frame " +
        f +
        " " +
        JSON.stringify(state.bounds),
    );
  }
}
export function projectInputs(root, pin, renderer) {
  const files = {},
    maps = {},
    jobs = [],
    outputs = [];
  const project = read(join(root, "project.json"));
  fields(project, ["version", "pin", "jobs", "purpose"]);
  assert.ok(
    Object.hasOwn(versions, project.version),
    "unsupported project version",
  );
  const media = supports(project.version, "media");
  assert.ok(
    supports(project.version, "purpose") || project.purpose === undefined,
    "purpose needs version 2",
  );
  // A purpose written or edited after binding must not be ignored.
  if (existsSync(join(root, "purpose.json")))
    assert.deepEqual(
      project.purpose,
      read(join(root, "purpose.json")),
      "stale purpose, bind a fresh folder",
    );
  assert.deepEqual(project.pin, pin, "stale pin");
  assert.ok(
    Array.isArray(project.jobs) && project.jobs.length,
    "empty project",
  );
  files["project.json"] = digest(join(root, "project.json"));
  function bind(file, sum) {
    const path = join(root, file);
    assert.ok(lstatSync(path).isFile(), "expected local file " + file);
    assert.equal(digest(path), sum, "stale input " + file);
    files[file] = sum;
    return path;
  }
  for (const job of project.jobs) {
    fields(job, [
      "id",
      "composition",
      "first",
      "frames",
      "fps",
      "format",
      "audio",
      "cues",
      "bounds",
      ...(media ? ["media", "measure"] : []),
    ]);
    const {
      id,
      composition,
      first,
      frames,
      fps,
      format,
      audio,
      cues,
      bounds = [],
    } = job;
    identifier(id);
    assert.ok(!jobs.includes(id), "duplicate job " + id);
    jobs.push(id);
    assert.ok(lstatSync(join(root, id)).isDirectory(), "expected job folder");
    for (const sub of ["frames", "proof"]) {
      const p = join(root, id, sub);
      if (existsSync(p))
        assert.ok(lstatSync(p).isDirectory(), "invalid stage folder");
    }
    const doc = read(bind(id + "/composition.json", composition));
    assert.equal(doc.schemaVersion, "composition-1");
    assert.ok(
      Number.isSafeInteger(first) &&
        first >= 0 &&
        Number.isSafeInteger(frames) &&
        frames > 0 &&
        Number.isSafeInteger(first + frames),
      "invalid frame window",
    );
    assert.ok(
      fpsRates.includes(fps) && doc.fps === fps && doc.frameCount === frames,
      "clock mismatch",
    );
    assert.ok(format === "mp4" || format === "png", "unsupported format");
    if (format === "png")
      assert.ok(
        frames === 1 && audio === null,
        "PNG requires one silent frame",
      );
    else
      assert.ok(
        [doc.width, doc.height].every(
          (n) => Number.isSafeInteger(n) && n > 0 && n % 2 === 0,
        ),
        "MP4 requires even dimensions",
      );
    let assets;
    if (media) {
      assert.ok(
        ![doc, ...(doc.precomps ?? [])].some((c) =>
          c.layers.some((l) => l.type === "audio"),
        ),
        "the job WAV owns all sound. Remove native audio layers",
      );
      assets = inspectMedia(doc, job.media ?? {}, join(root, id));
      for (const a of assets) files[id + "/" + a.id] = a.sha256;
    } else
      for (const asset of doc.assets ?? []) {
        assert.equal(asset.type, "font", "only bound font assets supported");
        assert.equal(
          "sha256:" + digest(asset.path),
          asset.sha256,
          "stale font " + asset.id,
        );
      }
    if (audio !== null) {
      fields(audio, ["file", "sha256", "firstSample"]);
      assert.ok(
        typeof audio.file === "string" &&
          /^[a-zA-Z0-9_-]+\.wav$/.test(audio.file),
        "expected root WAV",
      );
      checkAudio(
        bind(audio.file, audio.sha256),
        audio.firstSample,
        frameSample(frames, fps),
      );
    }
    const layers = layerRanges(doc, first);
    assert.ok(
      Array.isArray(cues) &&
        new Set(cues.map((c) => c.id)).size === cues.length,
      "invalid or duplicate cues",
    );
    for (const cue of cues) {
      fields(cue, ["id", "layers", "local", "text"]);
      identifier(cue.id);
      assert.ok(
        Array.isArray(cue.layers) &&
          cue.layers.length &&
          new Set(cue.layers).size === cue.layers.length,
        "invalid cue layers",
      );
      for (const name of cue.layers) {
        const layer = layers.find((l) => l.id === name);
        assert.ok(layer, "missing layer " + name);
        assert.deepEqual(layer.local, cue.local, "stale span " + cue.id);
      }
      if (Object.hasOwn(cue, "text")) {
        assert.ok(cue.layers.length === 1 && typeof cue.text === "string");
        assert.equal(
          doc.layers.find((l) => l.id === cue.layers[0]).text,
          cue.text,
          "changed copy " + cue.id,
        );
      }
    }
    assert.ok(Array.isArray(bounds));
    let layout;
    if (media) {
      // Text rules use the measurement bound with this composition.
      const measured =
        job.measure === undefined
          ? null
          : read(bind(id + "/measure.json", job.measure));
      layout = requireLayout(
        checkLayout(doc, bounds, renderer, {
          textBounds: textBounds(doc, measured),
        }),
      );
    } else for (const rule of bounds) checkBounds(doc, rule, renderer);
    maps[id] = {
      first,
      frames,
      fps,
      cues,
      layers,
      format,
      audio,
      ...(media && { composition, assets, layout }),
    };
    outputs.push(id + "/proof/preview." + format, id + "/proof/verified.json");
  }
  return {
    kind: "project",
    jobs,
    files,
    maps,
    outputs,
    ...(media && {
      version: project.version,
      purpose: project.purpose ?? { kind: "experiment" },
    }),
  };
}

// Version 2 keys each stage by what it actually depends on. New sound leaves
// picture valid. A changed plate invalidates its jobs and everything after.
export function stageKeys(spec, tools, id, fingerprint) {
  if (!supports(spec.version, "stages"))
    return { frames: fingerprint, proof: fingerprint };
  const { composition, assets, audio, format, frames, fps } = spec.maps[id];
  const picture = revision([composition, assets, tools.pin, tools.picture]);
  return {
    frames: picture,
    proof: revision([picture, audio, format, frames, fps, tools.delivery]),
  };
}

export function deliver(root, id, map, fingerprint, checkOnly = false) {
  const dir = join(root, id),
    proof = join(dir, "proof"),
    frames = join(dir, "frames");
  const { format, audio, fps } = map;
  const name = "preview." + format;
  const key = { fingerprint, frames: digest(join(frames, "input.json")) };
  if (existsSync(proof)) {
    assert.deepEqual(
      read(join(proof, "verified.json")),
      { ...key, output: digest(join(proof, name)) },
      "stale delivery " + id,
    );
    return;
  }
  if (checkOnly) return;
  const stage = mkdtempSync(join(dir, "encode-")),
    file = join(stage, name);
  if (format === "png") {
    copyFileSync(join(frames, "frame_000000.png"), file);
    run("ffmpeg", "-v", "error", "-xerror", "-i", file, "-f", "null", "-");
  } else {
    encodePreview(frames, file, {
      fps,
      frames: map.frames,
      audio:
        audio &&
        jobSound(
          join(root, audio.file),
          audio.firstSample,
          frameSample(map.frames, fps),
        ),
    });
  }
  write(join(stage, "verified.json"), { ...key, output: digest(file) });
  renameSync(stage, proof);
}
