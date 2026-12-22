import { encodePreview } from "../preview.mjs";
import process from "node:process";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { copyFileSync, renameSync, existsSync, mkdtempSync } from "node:fs";
import { digest, read, write } from "../runtime.mjs";
import { frames, beats } from "./model.mjs";

const root = resolve(process.argv[2]);
const shots = {},
  sources = {};
for (const id of ["control", "comparison"]) {
  const dir = join(root, id);
  const manifest = join(dir, "frames/input.json");
  sources[id] = digest(manifest);
  const files = read(manifest).files;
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
  const receipt = read(done);
  assert.deepEqual(receipt.sources, sources, "stale comparison sources");
  const { outputs } = receipt;
  assert.equal(outputs["control.png"], shots.control[0], "stale control");
  assert.deepEqual(Object.keys(outputs), ["control.png", "comparison.mp4"]);
  for (const [file, sum] of Object.entries(outputs))
    assert.equal(digest(join(root, file)), sum);
} else {
  const stage = mkdtempSync(join(root, "encode-"));
  const picture = join(stage, "comparison.mp4");
  copyFileSync(
    join(root, "control/frames/frame_000000.png"),
    join(stage, "control.png"),
  );
  encodePreview(join(root, "comparison/frames"), picture, { fps: 30, frames });
  const outputs = {};
  for (const file of ["control.png", "comparison.mp4"]) {
    const target = join(root, file);
    if (existsSync(target))
      assert.equal(digest(target), digest(join(stage, file)));
    else renameSync(join(stage, file), target);
    outputs[file] = digest(target);
  }
  const receipt = join(stage, "rendered.json");
  write(receipt, {
    sources,
    outputs,
    frames,
    settled: beats.settled,
    identicalHold: frames - beats.settled,
  });
  renameSync(receipt, done);
}
