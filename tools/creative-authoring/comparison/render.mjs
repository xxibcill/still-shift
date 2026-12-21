import process from "node:process";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { copyFileSync, renameSync, existsSync, mkdtempSync } from "node:fs";
import { load, digest, read, write, run } from "../runtime.mjs";
import { renderFrames } from "../native-frames.mjs";
import { validateChart, frames, beats } from "./model.mjs";

const [vault, out] = process.argv.slice(2),
  root = resolve(out);
const rt = await load(vault),
  plan = read(join(root, "plan.json"));
assert.deepEqual(plan.pin, rt.pin);
validateChart(plan.sample, plan.model);
assert.deepEqual(plan.beats, beats);
const shots = {};
for (const id of ["control", "comparison"]) {
  const dir = join(root, id),
    path = join(dir, "composition.json");
  assert.equal(digest(path), plan.jobs[id]);
  renderFrames(rt, dir, id);
  const files = read(join(dir, "frames/input.json")).files;
  assert.equal(files.length, id === "control" ? 1 : frames);
  shots[id] = files.map(([name, sum], i) => {
    assert.equal(name, "frame_" + String(i).padStart(6, "0") + ".png");
    const path = join(dir, "frames", name);
    assert.equal(digest(path), sum);
    return sum;
  });
}
assert.ok(
  shots.comparison.slice(beats.settled).every((h) => h === shots.control[0]),
  "static endpoint mismatch",
);
const done = join(root, "rendered.json");
if (existsSync(done)) {
  for (const [file, sum] of Object.entries(read(done).outputs))
    assert.equal(digest(join(root, file)), sum);
} else {
  const stage = mkdtempSync(join(root, "encode-"));
  const picture = join(stage, "comparison.mp4");
  copyFileSync(
    join(root, "control/frames/frame_000000.png"),
    join(stage, "control.png"),
  );
  run(
    "ffmpeg",
    "-v",
    "error",
    "-xerror",
    "-n",
    "-framerate",
    "30",
    "-i",
    join(root, "comparison/frames/frame_%06d.png"),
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
    picture,
  );
  const [stream] = JSON.parse(
    run("ffprobe", "-v", "error", "-show_streams", "-of", "json", picture),
  ).streams;
  assert.equal(+stream.nb_frames, frames);
  assert.equal(stream.r_frame_rate, "30/1");
  run("ffmpeg", "-v", "error", "-xerror", "-i", picture, "-f", "null", "-");
  const outputs = {};
  for (const file of ["control.png", "comparison.mp4"]) {
    const target = join(root, file);
    if (existsSync(target))
      assert.equal(digest(target), digest(join(stage, file)));
    else renameSync(join(stage, file), target);
    outputs[file] = digest(target);
  }
  write(done, {
    outputs,
    frames,
    settled: beats.settled,
    identicalHold: frames - beats.settled,
  });
}
