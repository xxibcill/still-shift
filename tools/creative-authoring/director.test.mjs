import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import test from "node:test";
import {
  directorOffset,
  directorPlan,
  purposeGate,
  roundTrip,
} from "./director.mjs";
import { read } from "./runtime.mjs";
import { compileSpeech } from "./speech.mjs";
import { frameSample, tickSample, visualFrame } from "./timing.mjs";

const vault = process.env.V;
const reference = join(vault, "tools/motion-director/kt003.json");
const anchors = Object.values(
  JSON.parse(
    execFileSync(
      "python3",
      [
        "-B",
        join(vault, "tools/motion-director/director.py"),
        "compile",
        reference,
      ],
      { encoding: "utf8" },
    ),
  ).cues,
);
const speech = (cues, extra = {}) => ({
  version: 2,
  ticksPerSecond: 1000,
  fps: 30,
  sampleRate: 48000,
  locale: "th",
  visualEvent: "first-readable",
  duration: 20000,
  sources: [{ id: "s", sha256: "a".repeat(64), duration: 20000 }],
  editMap: [{ id: "all", sourceId: "s", edit: [0, 20000], source: [0, 20000] }],
  cues,
  ...extra,
});
const notes = (cues) => ({
  id: "DEMO",
  intent: "follow the reply",
  benchmark: "synthetic clock check",
  width: 1920,
  height: 1080,
  cues,
});

test("the 11 of 18 one-frame differences come only from the event type", () => {
  assert.equal(anchors.length, 18);
  const nearest = anchors.filter(
    (c) => c.frame !== visualFrame(c.ms, 1000, 30, "peak"),
  );
  assert.equal(nearest.length, 11);
  assert.ok(
    nearest.every((c) => c.frame - visualFrame(c.ms, 1000, 30, "peak") === 1),
  );
  // Asking both tools for the same kind of event leaves nothing unexplained.
  for (const c of anchors) {
    assert.equal(c.frame, visualFrame(c.ms, 1000, 30, "first-readable"), c.key);
    // Two anchors carry an authored sound offset with a written reason.
    if (c.sample !== null)
      assert.equal(
        c.sample,
        tickSample(c.ms + (c.sound_offset_ms ?? 0), 1000),
        c.key,
      );
  }
});
test("215 ms separates voice, first readable frame, peak and frame-locked sound", () => {
  const build = (event) =>
    compileSpeech(
      speech([
        {
          id: "word",
          text: "จน",
          edit: [215, 900],
          visual: { event },
          sfx: [
            { id: "hit", bind: "visual", samples: 480, hit: 0 },
            { id: "voice", bind: "speech", samples: 480, hit: 0 },
          ],
        },
      ]),
    );
  const first = build("first-readable"),
    peak = build("peak");
  assert.equal(first.map[0].speechSample, 10320);
  assert.equal(first.map[0].peak, 7);
  assert.deepEqual(
    first.sounds.map((s) => s.sample),
    [11200, 10320],
  );
  assert.equal(peak.map[0].peak, 6);
  assert.equal(peak.map[0].speechSample, 10320);
});
test("exact halves, ends and frame rates follow one rule", () => {
  // 50 ms is exactly 1.5 frames at 30 fps.
  assert.equal(visualFrame(50, 1000, 30, "peak"), 2);
  assert.equal(visualFrame(50, 1000, 30, "first-readable"), 2);
  assert.equal(visualFrame(0, 1000, 30, "first-readable"), 0);
  assert.equal(visualFrame(100, 1000, 30, "first-readable"), 3);
  for (const fps of [24, 30, 60])
    for (let ms = 0; ms < 2000; ms += 7) {
      const early = visualFrame(ms, 1000, fps, "first-readable");
      assert.ok(frameSample(early, fps) >= tickSample(ms, 1000));
      const near = visualFrame(ms, 1000, fps, "peak");
      assert.ok(
        Math.abs(frameSample(near, fps) - tickSample(ms, 1000)) <= 24000 / fps,
      );
    }
});
test("whole-millisecond offsets can name any frame for the Director", () => {
  for (const fps of [24, 30, 60])
    for (let frame = 0; frame < 300; frame++)
      for (const ms of [0, 215, 1333, 4999]) {
        const at = ms + directorOffset(ms, frame, fps);
        assert.equal(Math.ceil((at * fps) / 1000), frame);
      }
});
test("the Director compiles our clock back to the same frames and samples", () => {
  const spec = speech(
    anchors.map((c, i) => ({
      id: c.key,
      text: c.beat,
      edit: [c.ms, (anchors[i + 1]?.ms ?? 19000) + 200],
      visual: { event: i % 2 ? "peak" : "first-readable" },
      ...(i % 3 === 0 && {
        sfx: [{ id: c.key + ".s", bind: "speech", samples: 480, hit: 0 }],
      }),
    })),
  );
  const words = Object.fromEntries(
    anchors.map((c, i) => [
      c.key,
      { visual: c.visual, sound: i % 3 === 0 ? "tick" : "none" },
    ]),
  );
  const { plan, limits } = directorPlan(spec, notes(words));
  assert.deepEqual(limits, []);
  assert.deepEqual(roundTrip(vault, plan).differences, []);
  assert.throws(
    () => directorPlan(spec, notes({ ...words, shout: { sound: "tick" } })),
    { code: "missing-direction", cue: "shout" },
  );
});
test("a sample that milliseconds cannot express is reported, not moved", () => {
  const spec = speech([
    {
      id: "word",
      text: "จน",
      edit: [215, 900],
      sfx: [{ id: "hit", bind: "visual", samples: 480, hit: 0 }],
    },
  ]);
  const { plan, limits } = directorPlan(
    spec,
    notes({ word: { visual: "snap", sound: "tick" } }),
  );
  assert.deepEqual(limits, [
    {
      cue: "word",
      limit: "sound sample is not on a millisecond",
      sample: 11200,
      nearest: 11184,
    },
  ]);
  assert.equal(plan.cues[0].ms, 215);
  assert.deepEqual(roundTrip(vault, plan).differences, [
    { cue: "word", frame: [7, 7], sample: [11200, 11184] },
  ]);
});
test("sounds after the first are listed, not lost", () => {
  const hit = (id, offset) => ({
    id,
    bind: "speech",
    samples: 480,
    hit: 0,
    offset,
  });
  const spec = speech([
    {
      id: "word",
      text: "จน",
      edit: [200, 900],
      sfx: [hit("tick", 0), hit("tail", 4800), hit("ring", 9600)],
    },
  ]);
  const { plan, limits } = directorPlan(
    spec,
    notes({ word: { visual: "snap", sound: "tick" } }),
  );
  assert.equal(plan.cues[0].exact.soundSample, 9600);
  assert.deepEqual(
    limits.map((l) => [l.cue, l.sound, l.sample]),
    [
      ["word", "tail", 14400],
      ["word", "ring", 19200],
    ],
  );
});
test("production work stops without real stage evidence", (t) => {
  const root = mkdtempSync(join(tmpdir(), "gate-"));
  t.after(() => rmSync(root, { recursive: true }));
  assert.deepEqual(purposeGate(vault, root, { kind: "fixture" }), {
    kind: "fixture",
    review: "not reviewed",
  });
  assert.throws(() => purposeGate(vault, root, { kind: "final" }), {
    code: "invalid-purpose",
  });
  assert.throws(() => purposeGate(vault, root, { kind: "production" }), {
    code: "missing-evidence",
  });
  mkdirSync(join(root, "stages"));
  const { id, width, height, fps, frames } = read(reference);
  const purpose = {
    kind: "production",
    id,
    plan: reference,
    stages: "stages",
  };
  const whole = { id: "master", width, height, fps, first: 0, frames };
  // The installed Director refuses an empty evidence folder.
  assert.throws(() => purposeGate(vault, root, purpose, [whole]), {
    code: "production-gate",
    decision: "BLOCKED",
  });
  // Test double: only the pass-through of a recorded chain is under test.
  const stub = join(root, "vault/tools/motion-director");
  mkdirSync(stub, { recursive: true });
  writeFileSync(
    join(stub, "director.py"),
    'print(\'{"decision": "PASS", "sha256": "chain-1"}\')\n',
  );
  const passes = (...jobs) =>
    purposeGate(join(root, "vault"), root, purpose, jobs);
  const gate = passes(whole);
  assert.equal(gate.chain, "chain-1");
  assert.match(gate.review, /not reviewed/);
  // Passages in any order are fine when they add up to the whole video.
  const cut = 200;
  passes(
    { ...whole, id: "b", first: cut, frames: frames - cut },
    { ...whole, id: "a", frames: cut },
  );
  // A passing chain for one video cannot release another.
  for (const jobs of [
    [{ ...whole, width: 320, height: 180 }],
    [{ ...whole, fps: 24 }],
    [{ ...whole, frames: 1 }],
    [{ ...whole, first: 1, frames: frames - 1 }],
    [{ ...whole, frames: frames + 1 }],
    [whole, { ...whole, id: "extra", width: 320 }],
  ])
    assert.throws(() => passes(...jobs), { code: "other-evidence" });
  assert.throws(
    () =>
      purposeGate(join(root, "vault"), root, { ...purpose, id: "OTHER" }, [
        whole,
      ]),
    { code: "other-evidence" },
  );
});
