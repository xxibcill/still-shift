import { checkTurnVideo } from "./clearance.mjs";
import { checkEdit, checkPassageProof } from "./checks.mjs";
import process from "node:process";
import { join, resolve } from "node:path";
import { copyFileSync, existsSync, mkdtempSync, renameSync } from "node:fs";
import { read, run, write, digest, hash } from "./runtime.mjs";
import { revision } from "./compiler.mjs";
import assert from "node:assert/strict";
const root = resolve(process.argv[2]);
const audio = read(join(root, "audio.json"));
const reports = {},
  pictures = {};
const ff = (...args) =>
  run("ffmpeg", "-nostdin", "-v", "error", "-xerror", "-n", ...args);
for (const id of read(join(root, "ready.json")).jobs) {
  const dir = join(root, id),
    frames = join(dir, "frames"),
    plan = read(join(dir, "map.json"));
  const input = read(join(frames, "input.json"));
  assert.equal(plan.revision, revision(read(join(dir, "spec.json"))));
  assert.equal(input.hash, digest(join(dir, "composition.json")));
  assert.equal(input.files.length, plan.frames);
  const start = Number(input.files[0][0].match(/(\d+)\.png$/)[1]);
  pictures[id] = input.files.map(([name, sha], i) => {
    assert.equal(name, "frame_" + String(i + start).padStart(6, "0") + ".png");
    assert.equal(digest(join(frames, name)), sha);
    return sha;
  });
  const radio = id === "step",
    mix = id === "timing" ? "timing" : "loop";
  const sound = join(root, radio ? "step.wav" : mix + ".f32");
  const soundHash = radio ? audio.radio : audio.receipts[mix].sha256;
  assert.equal(digest(sound), soundHash);
  const key = hash(JSON.stringify([input.hash, pictures[id], soundHash, plan]));
  const delivery = join(dir, "proof");
  if (existsSync(delivery)) {
    const receipt = checkPassageProof(delivery);
    assert.equal(key, receipt.key);
    reports[id] = receipt;
    continue;
  }
  const tmp = mkdtempSync(join(dir, "encode-")),
    file = join(tmp, "preview.mp4");
  const pcm = radio ? [] : ["-f", "f32le", "-ar", "48000", "-ac", "2"];
  const trim =
    "atrim=start_sample=" +
    plan.first * 1600 +
    ":end_sample=" +
    (plan.first + plan.frames) * 1600 +
    ",asetpts=PTS-STARTPTS";
  ff(
    "-framerate",
    "30",
    "-start_number",
    String(start),
    "-i",
    join(frames, "frame_%06d.png"),
    ...pcm,
    "-i",
    sound,
    "-map",
    "0:v:0",
    "-map",
    "1:a:0",
    "-af",
    trim,
    "-vf",
    "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
    "-c:v",
    "libx264",
    "-threads",
    "2",
    "-crf",
    "16",
    "-preset",
    "veryfast",
    "-colorspace",
    "bt709",
    "-color_primaries",
    "bt709",
    "-color_trc",
    "bt709",
    "-c:a",
    "aac",
    "-b:a",
    "256k",
    "-movflags",
    "+faststart",
    file,
  );
  const streams = JSON.parse(
    run("ffprobe", "-v", "error", "-show_streams", "-of", "json", file),
  ).streams;
  const [v, a] = streams;
  assert.equal(v.nb_frames, String(plan.frames));
  assert.equal(v.r_frame_rate, "30/1");
  assert.equal(a.sample_rate, "48000");
  assert.ok(
    streams.every(
      (s) =>
        Number(s.start_time) === 0 &&
        Math.abs(Number(s.duration) - plan.frames / 30) < 0.001,
    ),
  );
  ff("-i", file, "-f", "null", "-");
  const decoded = ff(
    "-i",
    file,
    "-map",
    "0:a",
    "-f",
    "hash",
    "-hash",
    "sha256",
    "-",
  ).trim();
  const ids = [
    ...new Set(
      plan.map
        .flatMap((c) => [c.start, c.peak, c.settle])
        .filter((f) => f !== null)
        .map((f) => f - plan.first)
        .filter((f) => f >= 0),
    ),
  ].sort((a, b) => a - b);
  const select = ids.map((f) => "eq(n\\," + f + ")").join("+");
  ff(
    "-i",
    file,
    "-vf",
    "select=" + select + ",scale=360:-2,tile=3x" + Math.ceil(ids.length / 3),
    "-frames:v",
    "1",
    join(tmp, "mobile.png"),
  );
  reports[id] = {
    key,
    mp4: digest(file),
    mobile: digest(join(tmp, "mobile.png")),
    decoded,
    frames: plan.frames,
    ids,
    visual: null,
    listening: null,
  };
  write(join(tmp, "verified.json"), reports[id]);
  renameSync(tmp, delivery);
}
assert.equal(reports.loop.decoded, reports.color.decoded);
assert.notEqual(reports.loop.decoded, reports.timing.decoded);
for (const id of ["color", "timing"]) {
  reports[id].changed = checkEdit(
    id,
    pictures.loop,
    pictures[id],
    read(join(root, "loop/map.json")).first,
  );
}
// A conservative envelope encloses the rotated ink at its maximum scale.
// Mask it out and compare every remaining RGBA pixel before encoding.
function outsideStress(id) {
  const path = join(root, id, "frames");
  const first = read(join(path, "input.json")).files[0][0];
  return ff(
    "-start_number",
    String(Number(first.match(/(\d+)\.png$/)[1])),
    "-i",
    join(path, "frame_%06d.png"),
    "-vf",
    "format=rgba,drawbox=x=145:y=214:w=1630:h=660:color=black@1:t=fill",
    "-pix_fmt",
    "rgba",
    "-f",
    "hash",
    "-hash",
    "sha256",
    "-",
  ).trim();
}
assert.equal(outsideStress("loop"), outsideStress("color"));
checkTurnVideo(join(root, "turn/proof/preview.mp4"));
copyFileSync(
  join(import.meta.dirname, "review.html"),
  join(root, "review.html"),
);
const done = join(root, "verified.json");
if (existsSync(done)) assert.deepEqual(read(done), reports);
else {
  const receipt = join(mkdtempSync(join(root, "verified-")), "verified.json");
  write(receipt, reports);
  renameSync(receipt, done);
}
