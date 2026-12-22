// P5 regression cases T01-T06 from Creative Authoring Plan v2.3.
import { test } from "node:test";
import assert from "node:assert/strict";
import { passages } from "./passages.mjs";
import { compile, patch, revision } from "./compiler.mjs";
import { applyPatch, color } from "./patch.mjs";

const { loop } = passages;
const rev = revision(loop);
const cue = (plan, id) => plan.map.find((c) => c.id === id);
const withOffset = (id, offset) => ({
  ...loop,
  cues: loop.cues.map((c) => (c.id === id ? { ...c, offset } : c)),
});
const lone = (extra, from = 0, to = 2000) => ({
  from,
  to,
  locale: "th",
  cues: [{ id: "a", text: "ดี", role: "test", ms: 200, end: 800, ...extra }],
});

test("T01 a peak before the visible passage fails directly and as a patch", () => {
  for (const offset of [-30, -22]) {
    const expected = (error) =>
      error.code === "peak-outside-passage" &&
      error.cue === "stress-2" &&
      error.peak === 153 + offset &&
      /stress-2/.test(error.message) &&
      error.message.includes(String(153 + offset)) &&
      error.allowed[0] === 132 &&
      error.allowed[1] === 175;
    assert.throws(() => compile(withOffset("stress-2", offset)), expected);
    assert.throws(() => patch(loop, rev, "stress-2", { offset }), expected);
  }
});

test("T02 the visible interval is closed on the left and open on the right", () => {
  const at = (offset) =>
    cue(compile(patch(loop, rev, "stress-2", { offset })), "stress-2");
  assert.equal(at(-21).peak, 132);
  assert.equal(at(-21).start, 132);
  assert.deepEqual(
    [at(21).peak, at(21).settle, at(21).holdUntil],
    [174, 174, 175],
  );
  for (const run of [
    () => compile(withOffset("stress-2", 22)),
    () => patch(loop, rev, "stress-2", { offset: 22 }),
  ])
    assert.throws(
      run,
      (e) => e.code === "peak-outside-passage" && e.peak === 175,
    );
});

test("T03 direct compilation accepts integer clocks only", () => {
  const bad = [0.5, "3", null, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1];
  for (const offset of bad)
    for (const sweep of [false, true])
      assert.throws(
        () => compile(lone({ offset, sweep })),
        (e) =>
          e.code === "invalid-clock" && e.cue === "a" && e.field === "offset",
        String(offset),
      );
  for (const field of ["ms", "end", "pre"])
    for (const value of bad)
      assert.throws(
        () => compile(lone({ [field]: value })),
        (e) => e.code === "invalid-clock" && e.field === field,
        field + " " + value,
      );
  assert.throws(() => compile(lone({ pre: -1 })), { code: "invalid-clock" });
  assert.throws(() => compile(lone({ ms: -5 })), { code: "invalid-clock" });
  // A sum outside the safe range is as wrong as an unsafe operand.
  assert.throws(() => compile(lone({ offset: Number.MAX_SAFE_INTEGER })), {
    code: "invalid-clock",
  });
  assert.throws(() => compile(lone({ end: Number.MAX_SAFE_INTEGER })), {
    code: "invalid-clock",
  });
  for (const from of bad)
    assert.throws(() => compile({ ...lone({}), from }), {
      code: "invalid-clock",
    });
  // 200-210 ms both round to frame 6.
  assert.throws(() => compile(lone({ end: 210 })), { code: "empty-cue" });
  assert.throws(() => compile(lone({ ms: 3000, end: 3500 })), {
    code: "cue-outside-passage",
  });
  assert.throws(() => compile(lone({ id: "" })), { code: "invalid-id" });
});

test("T04 a phrase already on screen carries in without replaying its peak", () => {
  const plan = compile(loop),
    reply = cue(plan, "reply-1");
  assert.deepEqual(reply.local, [0, 5]);
  assert.equal(reply.carryIn, true);
  assert.equal(reply.sourcePeak, 63);
  assert.equal(reply.peak, null);
  assert.equal(reply.speechSample, 2105 * 48);
  // The original onset decides. A sweep on that cue belongs to the prior shot.
  const swept = {
    ...loop,
    cues: loop.cues.map((c, i) => (i ? c : { ...c, sweep: true })),
  };
  assert.equal(cue(compile(swept), "reply-1").sfxEndSample, null);
  for (const offset of [-1, 1, 70])
    for (const run of [
      () => compile(withOffset("reply-1", offset)),
      () => patch(loop, rev, "reply-1", { offset }),
    ])
      assert.throws(run, { code: "carry-in-offset", cue: "reply-1" });
  assert.ok(plan.map.slice(1).every((c) => !("carryIn" in c) && c.peak >= 132));
});

test("T05 a three-frame move keeps speech and every other cue", () => {
  const before = compile(loop).map;
  const after = compile(patch(loop, rev, "stress-2", { offset: 3 })).map;
  const moved = after.find((c) => c.id === "stress-2");
  assert.deepEqual(
    [moved.start, moved.peak, moved.speechSample, moved.sfxEndSample],
    [152, 156, 244560, 249600],
  );
  assert.deepEqual(
    after.filter((c) => c !== moved),
    before.filter((c) => c.id !== "stress-2"),
  );
});

test("T06 one invalid field rejects the whole patch and leaves the source", () => {
  const validators = { color, offset: () => true };
  const send = (edits, revisionId = rev) =>
    applyPatch(loop, { revision: revisionId, edits }, validators, compile);
  const edit = (field, value, id = "stress-2") => ({ id, field, value });
  assert.throws(() => send([edit("color", "#4be4db"), edit("offset", -22)]), {
    code: "peak-outside-passage",
  });
  assert.throws(
    () => patch(loop, rev, "stress-2", { color: "#4be4db", offset: 0.5 }),
    /invalid patch field/,
  );
  assert.throws(() => send([edit("offset", 3)], "old"), /stale/);
  assert.throws(() => send([edit("offset", 3, "gone")]), /unknown/);
  assert.throws(
    () => send([edit("offset", 3), edit("offset", 4)]),
    /duplicate edit/,
  );
  assert.throws(
    () => compile({ ...loop, cues: [...loop.cues, loop.cues[2]] }),
    /duplicate/,
  );
  assert.equal(revision(loop), rev);
});
