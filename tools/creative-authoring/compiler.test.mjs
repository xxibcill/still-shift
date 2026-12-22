import { test } from "node:test";
import assert from "node:assert/strict";
import { passages } from "./passages.mjs";
import { compile, revision, patch } from "./compiler.mjs";
const { loop, turn, step } = passages;
const rev = revision(loop);
test("stable occurrence, grouped edit across cut, simultaneous speakers", () => {
  const { map, first } = compile(loop);
  assert.equal(first, 132);
  const stress = map.find((c) => c.id === "stress-2");
  assert.deepEqual(
    [stress.start, stress.peak, stress.local[0]],
    [149, 153, 17],
  );
  assert.deepEqual(
    map.find((c) => c.id === "reply-2").sourceSpans.map((s) => s.source),
    [
      [6800, 8360],
      [19000, 19440],
    ],
  );
  assert.equal(
    map.filter((c) => c.start <= 261 && c.holdUntil > 261).length,
    3,
  );
  assert.equal(compile(turn).frames, 129);
  assert.equal(compile(step).map.find((c) => c.id === "step").peak, 163);
});
test("patch binds revision and changes only one cue", () => {
  const changed = patch(loop, rev, "stress-2", { offset: 3 });
  const a = compile(loop).map,
    b = compile(changed).map;
  assert.deepEqual(
    b.filter((x, i) => x.peak === a[i].peak),
    a.filter((c) => c.id !== "stress-2"),
  );
  assert.deepEqual(
    [b[2].start, b[2].peak, b[2].speechSample, b[2].sfxEndSample],
    [152, 156, 244560, 249600],
  );
  assert.throws(
    () => patch(changed, rev, "stress-2", { color: "#ffffff" }),
    /stale/,
  );
  assert.throws(() => patch(loop, rev, "เครียด", { offset: 3 }));
  assert.throws(() => compile(patch(loop, rev, "stress-2", { offset: 50 })));
});
test("no split group or duplicate cue", () => {
  const copy = globalThis.structuredClone(loop);
  copy.cues[0].together = false;
  assert.throws(() => compile(copy), /broken group/);
  assert.throws(
    () => compile({ ...loop, cues: [...loop.cues, loop.cues[0]] }),
    /duplicate/,
  );
});
test("color edit preserves the full clock and sound plan", () => {
  const color = patch(loop, rev, "stress-2", { color: "#4be4db" });
  assert.deepEqual(compile(color).map, compile(loop).map);
  assert.notEqual(revision(color), rev);
  assert.deepEqual(
    color.cues.filter((c) => c.id !== "stress-2"),
    loop.cues.filter((c) => c.id !== "stress-2"),
  );
});
test("the first frame clamps pre-roll without moving speech", () => {
  const first = compile({ ...loop, from: 5100, cues: loop.cues.slice(2) });
  // Only cues intersecting this excerpt should be supplied.
  assert.equal(first.first, 153);
  assert.equal(first.map[0].start, 153);
  assert.equal(first.map[0].speechSample, 244560);
});
