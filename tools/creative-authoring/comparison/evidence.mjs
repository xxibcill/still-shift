import { copyFileSync, existsSync } from "node:fs";
import process from "node:process";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { read, write, load, hash, digest, run } from "../runtime.mjs";
import { checkClicks } from "./clicks.mjs";
import { bounces, seekOrder, checkChart } from "./checks.mjs";
import { frames, beats, sample, validateChart } from "./model.mjs";

const [vault, out] = process.argv.slice(2),
  root = resolve(out);
const mg = join(vault, "Knowledge Base/Motion Graphics");
const path = (f) => join(root, f);
const { renderer, pin } = await load(vault);
const plan = read(path("plan.json"));
assert.deepEqual(plan.pin, pin);
assert.deepEqual(plan.sample, sample);
validateChart(sample, plan.model);
const manifest = read(path("rendered.json"));
for (const [name, h] of Object.entries(manifest.outputs))
  assert.equal(digest(path(name)), h);
const movie = path("comparison.mp4"),
  control = path("control.png");
const doc = read(path("comparison/composition.json"));
checkChart(doc);
checkChart(read(path("control/composition.json")), true);
for (const [id, h] of Object.entries(plan.jobs))
  assert.equal(digest(path(id + "/composition.json")), h);
function decode(file, filter, args = []) {
  return execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-xerror",
      ...args,
      "-i",
      file,
      "-vf",
      filter,
      "-f",
      "rawvideo",
      "-",
    ],
    { maxBuffer: 24 * 1024 * 1024 },
  );
}
const gray = (file, w, h) => decode(file, `scale=${w}:${h},format=gray`);
const frameInfo = JSON.parse(
  run(
    "ffprobe",
    "-v",
    "error",
    "-show_entries",
    "frame=best_effort_timestamp_time",
    "-select_streams",
    "v",
    "-of",
    "json",
    movie,
  ),
).frames;
assert.equal(frameInfo.length, frames);
assert.ok(
  frameInfo.every(
    (x, i) => Math.abs(Number(x.best_effort_timestamp_time) - i / 30) < 1e-6,
  ),
  "frame dropped or reordered",
);

// Scan dark pixels over clear portions of each bar and the zero axis.
// The six-pixel axis sits outside both quantities.
function extents(row) {
  const start = row.findIndex((v) => v < 135);
  return [start, row.findLastIndex((v) => v < 135) + 1];
}
const still = gray(control, 1920, 1080);
const row = (y) => still.subarray(y * 1920, (y + 1) * 1920);
assert.deepEqual(extents(row(520)), [354, 360]);
assert.deepEqual(extents(row(302)), [354, 1224]);
assert.deepEqual(extents(row(552)), [354, 1656]);
assert.deepEqual(extents(row(850).subarray(1000)), [220, 661]);
const bars = decode(movie, "format=gray,crop=1920:2:0:302");
assert.equal(bars.length, frames * 3840);
const after = decode(movie, "format=gray,crop=1920:2:0:552");
const bracket = decode(movie, "format=gray,crop=1920:2:0:850");
const checkRow = (data, i, want) => {
  const offset = data === bracket ? 1000 : 300;
  const measured = extents(
    data.subarray(i * 3840 + offset, i * 3840 + 1920),
  ).map((x) => x + offset);
  assert.ok(
    want.every((x, k) => Math.abs(measured[k] - x) <= 1),
    `row ${i}: ${measured} expected ${want}`,
  );
};
for (let i = 0; i < frames; i++) {
  checkRow(bars, i, [354, 1224]);
  checkRow(after, i, [354, i < beats.after ? 360 : 1656]);
  if (i >= beats.answer) checkRow(bracket, i, [1220, 1661]);
}
const state = (i) =>
  doc.layers
    .filter((l) => l.inPoint <= i && i < (l.outPoint ?? frames))
    .map((l) => [
      l.id,
      l.color,
      ...["position", "scale"].map((k) =>
        renderer.evaluateProperty(doc, l.id + ".transform." + k, i),
      ),
    ]);
const forward = Array.from({ length: frames }, (_, i) => state(i));
const seed = 195;
for (const order of [
  Array.from(forward.keys()).reverse(),
  seekOrder(frames, seed),
]) {
  for (const i of order) assert.deepEqual(state(i), forward[i]);
}

// Compare exact decoded seeks with sequential decoding, including both sides
// of cuts. Compare against the unencoded source separately with a lossy bound.
const w = 192,
  h = 108,
  size = w * h;
const pixels = gray(movie, w, h);
assert.equal(pixels.length, frames * size);
const images = forward.map((_, i) =>
  pixels.subarray(i * size, i * size + size),
);
const selected = [0, 35, 36, 48, 71, 72, 89, 90, 105, 164];
const mae = [];
for (const k of seekOrder(selected.length, seed)) {
  const i = selected[k];
  const seek = decode(movie, "trim=end_frame=1,scale=192:108,format=gray", [
    "-ss",
    String(i / 30),
  ]);
  assert.equal(hash(seek), hash(images[i]), "seek mismatch " + i);
  const png = gray(
    path("comparison/frames/frame_" + String(i).padStart(6, "0") + ".png"),
    w,
    h,
  );
  const error = png.reduce((s, v, n) => s + Math.abs(v - seek[n]), 0) / size;
  assert.ok(error < 4, "decoded mean absolute error");
  mae.push(error);
}
const reversed = images.slice();
reversed[36] = images[35];
assert.notEqual(hash(reversed[36]), hash(images[36]));
const flash = images.slice();
flash[56] = images[56].map((v) => 255 - v);
const seeded = bounces(flash, w, h);
assert.ok(seeded.some((x) => x.frame === 56));
const flags = bounces(images, w, h);

// English-only fixture: measure the clear columns at the known word break
// between "the" and "change". This threshold does not apply to Thai.
function englishGap(file, w, h) {
  const pixels = gray(file, w, h);
  const empty = (x) => {
    for (let y = Math.round(h * 0.33); y < Math.round(h * 0.49); y++)
      if (pixels[y * w + x] < 160) return false;
    return true;
  };
  let left = Math.round((w * 504) / 1280),
    right = left;
  while (left > 0 && empty(left - 1)) left--;
  while (right < w && empty(right)) right++;
  return right - left;
}
const spacing = [1, 2].map((version) => {
  const file = join(
    mg,
    `typography/experiments/2026-10-08-typography/render-v00${version}/KT02/static-endpoint.png`,
  );
  return {
    version,
    sha256: digest(file),
    full: englishGap(file, 1280, 720),
    mobile: englishGap(file, 360, 202),
  };
});
assert.ok(spacing[0].full < 21 && spacing[0].mobile < 6);
assert.ok(spacing[1].full >= 21 && spacing[1].mobile >= 6);

// Project the actual mark in ชิ้น vertically. Simulate thick outline dilation
// on the silhouette and verify it closes the mark's negative space.
function markGaps(w, h) {
  const p = gray(control, w, h);
  const rows = [];
  for (
    let y = Math.floor((295 * h) / 1080);
    y < Math.round((475 * h) / 1080);
    y++
  ) {
    rows.push(
      p
        .subarray(
          y * w + Math.round((570 * w) / 1920),
          y * w + Math.round((676 * w) / 1920),
        )
        .some((v) => v > 155),
    );
  }
  const gaps = (mask) =>
    mask
      .slice(mask.indexOf(true), mask.lastIndexOf(true) + 1)
      .map((v) => (v ? "x" : "_"))
      .join("")
      .match(/_+/g)
      ?.map((s) => s.length) ?? [];
  const radius = Math.ceil((5 * w) / 1920);
  const outlined = rows.map((_, i) =>
    rows.slice(Math.max(0, i - radius), i + radius + 1).some(Boolean),
  );
  assert.equal(gaps(rows).length, 2);
  assert.equal(gaps(outlined).length, 0);
  return { w, clear: gaps(rows), radius, outlined: gaps(outlined) };
}
const evidence = {
  render: manifest,
  composition: plan.jobs,
  unit: plan.sample.before.unit,
  lengths: [302, 552].map((y) => extents(row(y))[1] - extents(row(520))[1]),
  difference: plan.model.delta,
  measuredBracket: extents(row(850).subarray(1000)).map(
    (v, i) => v + 1000 + (i === 0 ? 4 : -5),
  ),
  timestamps: frames,
  seed,
  orderChecks: frames * 3,
  decodedSeeks: selected,
  maxGrayMAE: Math.max(...mae),
  flags,
  seeded,
  spacing,
  marks: [markGaps(1920, 1080), markGaps(360, 202)],
  clicks: checkClicks(mg),
  comprehension: null,
  acceptance: null,
};
const receipt = path("evidence.json");
if (existsSync(receipt)) assert.deepEqual(read(receipt), evidence);
else write(receipt, evidence);
copyFileSync(join(import.meta.dirname, "review.html"), path("review.html"));
