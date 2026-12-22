import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import test from "node:test";
import {
  contactSheet,
  findOutliers,
  reviewFrames,
  wordGaps,
} from "./diagnose.mjs";

const root = mkdtempSync(join(tmpdir(), "diagnose-"));
test.after(() => rmSync(root, { recursive: true }));
// A bar slides steadily for 24 frames. Variants replace single frames.
function clip(name, patch = {}) {
  const dir = join(root, name);
  mkdirSync(dir);
  execFileSync("ffmpeg", [
    ..."-v error -f lavfi -i color=0x203040:size=320x180:rate=24:duration=1".split(
      " ",
    ),
    ..."-f lavfi -i color=0xffcc33:size=40x60:rate=24:duration=1".split(" "),
    "-filter_complex",
    "[0][1]overlay=x=8*n:y=60",
    ..."-start_number 0".split(" "),
    join(dir, "frame_%06d.png"),
  ]);
  const frame = (n) => join(dir, `frame_${String(n).padStart(6, "0")}.png`);
  for (const [n, color] of Object.entries(patch))
    execFileSync("ffmpeg", [
      ..."-v error -y -f lavfi -i".split(" "),
      `color=${color}:size=320x180`,
      ..."-frames:v 1".split(" "),
      frame(n),
    ]);
  return { dir, frame };
}
test("steady motion raises nothing and a one-frame flash is located", () => {
  assert.deepEqual(findOutliers(clip("steady").dir).outliers, []);
  const { dir } = clip("flash", { 12: "white" });
  const found = findOutliers(dir);
  assert.deepEqual(found.outliers[0].frames, [12, 13]);
  assert.equal(found.outliers[0].rule, "bounce");
  assert.deepEqual(
    reviewFrames(found).frames.map((f) => f.frame),
    [11, 12, 13],
  );
});
test("a declared impact is accepted, an undeclared one stays open", () => {
  const { dir } = clip("impact", { 6: "red", 7: "red", 18: "white" });
  const found = findOutliers(dir);
  const review = reviewFrames(found, {
    intended: [{ frames: [6, 8], reason: "hit on the shouted word" }],
  });
  assert.deepEqual([review.accepted, review.open], [1, 1]);
  assert.deepEqual(
    review.frames.map((f) => f.frame),
    [17, 18, 19],
  );
  assert.throws(
    () => reviewFrames(found, { intended: [{ frames: [6, 8], reason: " " }] }),
    /reason/,
  );
});
test("a persistent change is a cut, not an outlier", () => {
  const { dir, frame } = clip("cut", { 12: "white" });
  for (let n = 13; n < 24; n++) copyFileSync(frame(12), frame(n));
  const found = findOutliers(dir);
  assert.deepEqual(found.cuts, [12]);
  assert.deepEqual(found.outliers, []);
});
test("layout findings and cue peaks join one small review sheet", () => {
  const { dir } = clip("sheet");
  const { frames } = reviewFrames(findOutliers(dir), {
    layout: [
      { status: "fail", subject: "bar", inspect: [22, 23] },
      { status: "pass", subject: "axis", inspect: [3] },
    ],
    cues: [
      { id: "hit", peak: 105, first: 100 },
      { id: "carried", peak: null },
    ],
  });
  assert.deepEqual(frames, [
    { frame: 5, why: ["peak hit"] },
    { frame: 22, why: ["layout bar"] },
    { frame: 23, why: ["layout bar"] },
  ]);
  const sheet = join(root, "sheet.png");
  contactSheet(
    dir,
    frames.map((f) => f.frame),
    sheet,
  );
  assert.ok(existsSync(sheet));
});
test("the recorded KT02 spacing defect fails and its repair passes", (t) => {
  const still = (version) =>
    join(
      process.env.V,
      "Knowledge Base/Motion Graphics/typography/experiments/2026-10-08-typography",
      `render-${version}/KT02/static-endpoint.png`,
    );
  if (!existsSync(still("v001")))
    return t.skip("KT02 stills are not installed");
  const check = (version) =>
    wordGaps(still(version), [90, 250, 870, 360], ["Make", "the", "change"]);
  const [bad, good] = [check("v001"), check("v002")];
  assert.equal(bad.status, "fail", JSON.stringify(bad));
  assert.equal(good.status, "pass", JSON.stringify(good));
  assert.equal(
    wordGaps(still("v001"), [0, 0, 9, 9], ["จน"]).status,
    "unsupported",
  );
});
test("a small sheet keeps the strongest outliers, not the earliest", () => {
  const outlier = (at, area) => ({
    rule: "bounce",
    frames: [at, at + 1],
    area,
  });
  const found = {
    frames: 180,
    outliers: [
      outlier(150, 1),
      ...[20, 40, 60, 80].map((at) => outlier(at, 0.1)),
    ],
  };
  const review = reviewFrames(found, { most: 12 });
  const frames = review.frames.map((f) => f.frame);
  assert.deepEqual(frames, [19, 20, 21, 39, 40, 41, 59, 60, 61, 149, 150, 151]);
  assert.deepEqual([review.open, review.notShown], [5, 1]);
  // Without a cap every outlier within the limit is listed.
  assert.equal(reviewFrames(found).notShown, 0);
  assert.equal(reviewFrames(found, { limit: 2 }).notShown, 3);
});
