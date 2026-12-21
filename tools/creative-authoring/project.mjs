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
import { frameSample } from "./timing.mjs";
import { layerRanges } from "./ranges.mjs";

function fields(value, allowed) {
  assert.ok(
    value && typeof value === "object" && !Array.isArray(value),
    "expected object",
  );
  for (const k of Object.keys(value))
    assert.ok(allowed.includes(k), "unknown field " + k);
}
function identifier(id) {
  assert.ok(
    typeof id === "string" && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(id),
    "invalid ID " + id,
  );
}
function probe(file) {
  return JSON.parse(
    run("ffprobe", "-v", "error", "-show_streams", "-of", "json", file),
  ).streams;
}
function checkAudio(path, first, count) {
  const streams = probe(path);
  const [s] = streams;
  assert.ok(
    streams.length === 1 &&
      s.codec_name === "pcm_s16le" &&
      s.sample_rate === "48000" &&
      [1, 2].includes(s.channels) &&
      s.time_base === "1/48000",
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
    l?.type === "solid" && !l.parent && !l.effects?.length,
    "expected an unparented solid without effects",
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
    const get = (k) =>
      renderer.evaluateProperty(doc, l.id + ".transform." + k, f);
    const [x, y] = get("position"),
      [ax, ay] = get("anchor"),
      [sx, sy] = get("scale");
    const radians = (get("rotation") * Math.PI) / 180;
    const cos = Math.cos(radians),
      sin = Math.sin(radians);
    for (const u of [-ax, l.size[0] - ax])
      for (const v of [-ay, l.size[1] - ay]) {
        const px = x + u * sx * cos - v * sy * sin,
          py = y + u * sx * sin + v * sy * cos;
        assert.ok(
          px >= rect[0] - 1e-6 &&
            py >= rect[1] - 1e-6 &&
            px <= rect[2] + 1e-6 &&
            py <= rect[3] + 1e-6,
          l.id + " outside bounds at frame " + f + " (" + px + ", " + py + ")",
        );
      }
  }
}
export function projectInputs(root, pin, renderer) {
  const files = {},
    maps = {},
    jobs = [],
    outputs = [];
  const project = read(join(root, "project.json"));
  fields(project, ["version", "pin", "jobs"]);
  assert.equal(project.version, 1);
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
      [24, 30, 60].includes(fps) &&
        doc.fps === fps &&
        doc.frameCount === frames,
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
    for (const rule of bounds) checkBounds(doc, rule, renderer);
    maps[id] = { first, frames, fps, cues, layers, format, audio };
    outputs.push(id + "/proof/preview." + format, id + "/proof/verified.json");
  }
  return { kind: "project", jobs, files, maps, outputs };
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
  if (format === "png") copyFileSync(join(frames, "frame_000000.png"), file);
  else {
    const audioArgs = audio
      ? [
          "-i",
          join(root, audio.file),
          "-map",
          "0:v:0",
          "-map",
          "1:a:0",
          "-af",
          "atrim=start_sample=" +
            audio.firstSample +
            ":end_sample=" +
            (audio.firstSample + frameSample(map.frames, fps)) +
            ",asetpts=PTS-STARTPTS",
          "-c:a",
          "aac",
          "-b:a",
          "192k",
        ]
      : ["-an"];
    run(
      "ffmpeg",
      "-v",
      "error",
      "-nostdin",
      "-xerror",
      "-n",
      "-framerate",
      String(fps),
      "-i",
      join(frames, "frame_%06d.png"),
      ...audioArgs,
      "-vf",
      "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
      "-colorspace",
      "bt709",
      "-color_primaries",
      "bt709",
      "-color_trc",
      "bt709",
      "-c:v",
      "libx264",
      "-threads",
      "2",
      "-crf",
      "15",
      "-movflags",
      "+faststart",
      file,
    );
    const streams = probe(file);
    assert.equal(streams.length, audio ? 2 : 1);
    assert.equal(+streams[0].nb_frames, map.frames);
    assert.equal(streams[0].r_frame_rate, fps + "/1");
    if (audio) assert.equal(streams[1].sample_rate, "48000");
    assert.ok(
      streams.every(
        (s) =>
          +s.start_time === 0 &&
          Math.abs(+s.duration - map.frames / fps) <= 0.001,
      ),
      "delivery clock mismatch",
    );
  }
  run("ffmpeg", "-v", "error", "-xerror", "-i", file, "-f", "null", "-");
  write(join(stage, "verified.json"), { ...key, output: digest(file) });
  renameSync(stage, proof);
}
