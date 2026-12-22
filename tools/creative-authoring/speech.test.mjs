import { test } from "node:test";
import assert from "node:assert/strict";
import { compile } from "./compiler.mjs";
import { passages, pilotSpeech } from "./passages.mjs";
import { revision } from "./patch.mjs";
import { compileSpeech, patchSpeech } from "./speech.mjs";

const sha = (c) => c.repeat(64);
const source = (id, duration, c = "a") => ({ id, sha256: sha(c), duration });
const cue = (id, a, b, extra = {}) => ({
  id,
  text: "คำ",
  edit: [a, b],
  ...extra,
});
const spec = (extra = {}) => ({
  version: 2,
  ticksPerSecond: 1000,
  fps: 30,
  sampleRate: 48000,
  locale: "th",
  visualEvent: "peak",
  duration: 18402,
  sources: [source("radio", 31000)],
  editMap: [
    { id: "cut-a", sourceId: "radio", edit: [0, 7400], source: [960, 8360] },
    {
      id: "cut-b",
      sourceId: "radio",
      edit: [7400, 18402],
      source: [19000, 30002],
    },
  ],
  cues: [cue("a", 200, 800)],
  ...extra,
});
const one = (plan, id) => plan.map.find((c) => c.id === id);
const code = (value) => (error) => error.code === value;

test("language never selects a source or a cut", () => {
  const th = compileSpeech(spec()),
    en = compileSpeech(spec({ locale: "en" }));
  assert.deepEqual(th.map[0].sourceSpans, en.map[0].sourceSpans);
  assert.deepEqual(th.edit, en.edit);
  assert.equal(en.map[0].locale, "en");
  assert.throws(() => compileSpeech(spec({ locale: "not a tag" })), {
    code: "invalid-locale",
  });
});

test("cuts are half-open and keep full provenance", () => {
  const plan = compileSpeech(
    spec({ cues: [cue("on-cut", 7400, 7600), cue("across", 5840, 7840)] }),
  );
  assert.deepEqual(
    one(plan, "on-cut").sourceSpans.map((s) => s.segmentId),
    ["cut-b"],
  );
  assert.deepEqual(
    one(plan, "across").sourceSpans.map((s) => [s.source, s.sourceId]),
    [
      [[6800, 8360], "radio"],
      [[19000, 19440], "radio"],
    ],
  );
});

test("speech without a complete recording fails, even with a partial match", () => {
  const late = [cue("late", 20200, 21000)];
  // A map that simply stops is an undeclared gap. Declared silence has no voice.
  assert.throws(
    () => compileSpeech(spec({ duration: 22000, cues: late })),
    code("edit-map-gap"),
  );
  const quiet = { id: "rest", silence: true, edit: [18402, 22000] };
  assert.throws(
    () =>
      compileSpeech(
        spec({
          duration: 22000,
          cues: late,
          editMap: [...spec().editMap, quiet],
        }),
      ),
    (e) =>
      e.code === "source-gap" &&
      e.cue === "late" &&
      assert.deepEqual(e.missing, [20200, 21000]) === undefined,
  );
  const covered = spec({
    duration: 22000,
    cues: late,
    sources: [source("radio", 40000)],
    editMap: [
      { id: "all", sourceId: "radio", edit: [0, 22000], source: [0, 22000] },
    ],
  });
  assert.equal(compileSpeech(covered).map[0].peak, 606);
  // The pilot adapter no longer reports an empty source for the same cue.
  assert.throws(
    () =>
      compile({
        from: 20000,
        to: 22000,
        locale: "th",
        cues: [{ id: "x", text: "ดี", ms: 20200, end: 21000 }],
      }),
    code("source-gap"),
  );
  const silent = [
    { id: "a", sourceId: "radio", edit: [0, 1000], source: [0, 1000] },
    { id: "rest", silence: true, edit: [1000, 1500] },
    { id: "b", sourceId: "radio", edit: [1500, 3000], source: [0, 1500] },
  ];
  const hole = (cues) => spec({ duration: 3000, editMap: silent, cues });
  assert.throws(
    () => compileSpeech(hole([cue("over", 900, 1700)])),
    code("source-gap"),
  );
  // The same source may be reused by a later cut.
  assert.deepEqual(
    compileSpeech(hole([cue("again", 1600, 1700)])).map[0].sourceSpans[0]
      .source,
    [100, 200],
  );
});

test("edit maps reject gaps, overlaps, retiming and bad sources", () => {
  const cut = (id, edit, src, extra) => ({
    id,
    sourceId: "radio",
    edit,
    source: src,
    ...extra,
  });
  for (const [expected, editMap] of [
    [
      "edit-map-gap",
      [cut("a", [0, 900], [0, 900]), cut("b", [1000, 2000], [0, 1000])],
    ],
    [
      "edit-map-gap",
      [cut("a", [0, 1100], [0, 1100]), cut("b", [1000, 2000], [0, 1000])],
    ],
    [
      "edit-map-gap",
      [cut("b", [1000, 2000], [0, 1000]), cut("a", [0, 1000], [0, 1000])],
    ],
    // Silence before the first cut or after the last must be declared too.
    ["edit-map-gap", [cut("a", [500, 18402], [500, 18402])]],
    ["edit-map-gap", [cut("a", [0, 18000], [0, 18000])]],
    ["speed-change", [cut("a", [0, 1000], [0, 900])]],
    ["source-overrun", [cut("a", [0, 1000], [30500, 31500])]],
    ["unknown-source", [cut("a", [0, 1000], [0, 1000], { sourceId: "gone" })]],
    ["invalid-range", [cut("a", [5, 5], [5, 5])]],
    ["invalid-clock", [cut("a", [0, 10.5], [0, 10.5])]],
    ["invalid-silence", [cut("a", [0, 1000], [0, 1000], { silence: true })]],
    ["missing-edit-map", []],
  ])
    assert.throws(
      () => compileSpeech(spec({ editMap })),
      code(expected),
      expected,
    );
});

test("clocks are explicit and unsupported rates fail before compilation", () => {
  for (const field of [
    "fps",
    "sampleRate",
    "ticksPerSecond",
    "visualEvent",
    "editMap",
  ]) {
    const missing = spec();
    delete missing[field];
    assert.throws(() => compileSpeech(missing), code("missing-field"), field);
  }
  for (const extra of [
    { fps: 29.97 },
    { fps: "30000/1001" },
    { fps: 25 },
    { sampleRate: 44100 },
    { ticksPerSecond: 44100 },
    { ticksPerSecond: 0 },
  ])
    assert.throws(() => compileSpeech(spec(extra)), code("unsupported-clock"));
  assert.throws(
    () => compileSpeech(spec({ frameRate: 30 })),
    code("unknown-field"),
  );
  for (const [fps, peak] of [
    [24, 5],
    [30, 6],
    [60, 12],
  ]) {
    const plan = compileSpeech(spec({ fps }));
    assert.equal(plan.map[0].peak, peak);
    assert.equal(plan.map[0].speechSample, 9600);
  }
  // Sample-accurate authoring uses the sample clock as its timebase.
  const exact = spec({
    ticksPerSecond: 48000,
    duration: 96000,
    sources: [source("radio", 96000)],
    editMap: [
      { id: "all", sourceId: "radio", edit: [0, 96000], source: [0, 96000] },
    ],
    cues: [cue("a", 10321, 20000)],
  });
  assert.equal(compileSpeech(exact).map[0].speechSample, 10321);
});

test("a passage clips local ranges and marks carry-in", () => {
  const project = spec({
    passages: { mid: [4400, 9800] },
    cues: [
      cue("before", 100, 900),
      cue("held", 2105, 4565, { visual: { offset: 2 } }),
      cue("inside", 5095, 5840, { visual: { pre: 4 } }),
      cue("after", 12000, 13000),
    ],
  });
  const plan = compileSpeech(project, "mid");
  assert.deepEqual(
    plan.map.map((c) => c.id),
    ["held", "inside"],
  );
  const held = one(plan, "held");
  assert.deepEqual(
    [held.carryIn, held.sourcePeak, held.peak, held.local, held.full],
    [true, 65, null, [0, 5], [65, 137]],
  );
  assert.deepEqual(one(plan, "inside").local, [17, 43]);
  assert.equal(plan.firstSample, 132 * 1600);
  assert.equal(compileSpeech(project).map.length, 4);
  // An offset cannot drag an earlier beat over the cut into this passage.
  const dragged = spec({
    passages: project.passages,
    cues: [cue("held", 2105, 4965, { visual: { offset: 70 } })],
  });
  assert.throws(() => compileSpeech(dragged, "mid"), code("carry-in-offset"));
  assert.throws(() => compileSpeech(project, "gone"), code("unknown-passage"));
});

test("a beat moved before its shot is refused, a pre-roll is only cut", () => {
  const project = (visual) =>
    spec({
      passages: { early: [0, 1000], late: [1000, 3000] },
      cues: [cue("first", 200, 800), cue("next", 1033, 2000, { visual })],
    });
  // Onset 31 and offset -6 put the beat on frame 25 of the earlier passage.
  const moved = project({ offset: -6 });
  assert.equal(one(compileSpeech(moved), "next").start, 25);
  for (const passage of ["early", "late"])
    assert.throws(
      () => compileSpeech(moved, passage),
      code("peak-outside-passage"),
    );
  const rolled = project({ pre: 6 });
  assert.deepEqual(
    compileSpeech(rolled, "early").map.map((c) => c.id),
    ["first"],
  );
  assert.equal(one(compileSpeech(rolled, "late"), "next").start, 30);
});

test("words, repeats, parts and phrase timing stay distinct", () => {
  const word = (id, text, a, b) => ({ id, text, edit: [a, b] });
  const plan = compileSpeech(
    spec({
      cues: [
        cue("shout", 1000, 2000, {
          text: "รอหน่อย รอหน่อย",
          words: [
            word("w1", "รอหน่อย", 1000, 1400),
            word("w2", "รอหน่อย", 1500, 2000),
          ],
        }),
        cue("phrase", 2500, 3000, {
          text: "กินเหล้า",
          parts: ["กิน", "เหล้า"],
        }),
      ],
    }),
  );
  const shout = one(plan, "shout"),
    phrase = one(plan, "phrase");
  assert.deepEqual(shout.wordIds, ["w1", "w2"]);
  assert.deepEqual(
    shout.words.map((w) => w.samples[0]),
    [48000, 72000],
  );
  assert.equal(phrase.timing, "phrase");
  assert.deepEqual(phrase.wordIds, []);
  assert.ok(!("words" in phrase));
  const bad = (extra, expected) =>
    assert.throws(
      () =>
        compileSpeech(
          spec({ cues: [cue("x", 1000, 2000, { text: "น้ำใจ", ...extra })] }),
        ),
      code(expected),
    );
  bad({ parts: ["น", "้ำใจ"] }, "split-cluster");
  bad({ parts: ["น้ำ"] }, "changed-text");
  bad({ words: [word("w", "น้ำใจ", 900, 1500)] }, "word-outside-cue");
  bad(
    { words: [word("w", "น้ำ", 1000, 1500), word("w", "ใจ", 1500, 2000)] },
    "invalid-id",
  );
  bad(
    { words: [word("a", "น้ำ", 1000, 1500), word("b", "ใจ", 1400, 2000)] },
    "word-outside-cue",
  );
});

test("word frames move with their cue", () => {
  const build = (offset) =>
    compileSpeech(
      spec({
        cues: [
          cue("a", 500, 1500, {
            text: "one two",
            visual: { offset },
            words: [
              { id: "one", text: "one", edit: [500, 900] },
              { id: "two", text: "two", edit: [900, 1500] },
            ],
          }),
        ],
      }),
    ).map[0];
  for (const offset of [0, 6, -3]) {
    const { start, words } = build(offset);
    assert.deepEqual(
      words.map((w) => w.frame),
      [15 + offset, 27 + offset],
    );
    assert.equal(words[0].frame, start);
    // The recording itself never moves.
    assert.deepEqual(words[1].samples, [43200, 72000]);
  }
  // The cue ends on frame 45, so its second word would never be seen.
  assert.throws(() => build(18), code("word-outside-cue"));
});

test("speakers may overlap on separate recordings", () => {
  const plan = compileSpeech(
    spec({
      speakers: ["host", "guest"],
      sources: [source("radio", 31000), source("guest", 5000, "b")],
      editMap: [
        ...spec().editMap,
        { id: "wait", silence: true, track: "guest", edit: [0, 1000] },
        {
          id: "guest-a",
          sourceId: "guest",
          track: "guest",
          edit: [1000, 4000],
          source: [500, 3500],
        },
        { id: "gone", silence: true, track: "guest", edit: [4000, 18402] },
      ],
      cues: [
        cue("ask", 900, 2000, { speaker: "host" }),
        cue("reply", 1500, 2500, { speaker: "guest", track: "guest" }),
      ],
    }),
  );
  assert.deepEqual(one(plan, "reply").sourceSpans[0].source, [1000, 2000]);
  assert.equal(
    plan.map.filter((c) => c.start <= 50 && c.holdUntil > 50).length,
    2,
  );
  assert.throws(
    () => compileSpeech(spec({ speakers: ["host"] })),
    code("unknown-speaker"),
  );
});

test("sounds follow speech or picture explicitly", () => {
  const sfx = (bind) => ({ id: bind, bind, samples: 9600, hit: 2400 });
  const build = (visual) =>
    spec({
      passages: { cut: [1040, 3000] },
      cues: [
        cue("a", 1000, 2000, { visual, sfx: [sfx("speech"), sfx("visual")] }),
      ],
    });
  const at = (visual) =>
    Object.fromEntries(
      compileSpeech(build(visual)).sounds.map((s) => [s.id, s.sample]),
    );
  assert.deepEqual(at({}), { speech: 48000, visual: 48000 });
  assert.deepEqual(at({ offset: 3 }), { speech: 48000, visual: 52800 });
  // The hit was before this cut. Only its tail remains.
  const tail = compileSpeech(build({}), "cut").sounds;
  assert.ok(tail.length === 2 && tail.every((s) => s.trigger === false));
  assert.throws(
    () =>
      compileSpeech(
        spec({
          cues: [
            cue("a", 10, 800, {
              sfx: [{ id: "s", bind: "speech", samples: 4800, hit: 4800 }],
            }),
          ],
        }),
      ),
    code("sfx-outside-project"),
  );
});

test("music drops never touch speech and pauses contain no cue", () => {
  const events = (extra) =>
    spec({
      passages: { p: [1000, 3000] },
      buses: { beat: "music", voice: "speech" },
      ...extra,
    });
  const plan = compileSpeech(
    events({
      music: [{ id: "drop", bus: "beat", drop: 500, resume: 2000 }],
      pauses: [{ id: "breath", edit: [900, 1500] }],
    }),
    "p",
  );
  assert.deepEqual(plan.music[0].samples, [24000, 96000]);
  assert.deepEqual(plan.music[0].local, [0, 30]);
  assert.deepEqual(plan.pauses[0].local, [0, 15]);
  assert.throws(
    () =>
      compileSpeech(
        events({ music: [{ id: "d", bus: "voice", drop: 0, resume: 9 }] }),
      ),
    code("protected-bus"),
  );
  assert.throws(
    () => compileSpeech(events({ pauses: [{ id: "b", edit: [700, 1500] }] })),
    code("invalid-pause"),
  );
});

test("patches change picture only and are checked in every passage", () => {
  const base = spec({
    passages: { a: [0, 1000], b: [150, 1000] },
    cues: [cue("a", 200, 800)],
  });
  const send = (field, value) =>
    patchSpeech(base, {
      revision: revision(base),
      edits: [{ id: "a", field, value }],
    });
  const moved = compileSpeech(
    send("visual", { offset: 3, why: "late glance" }),
  );
  assert.deepEqual([moved.map[0].peak, moved.map[0].speechSample], [9, 9600]);
  assert.throws(() => send("edit", [300, 800]), /invalid patch field/);
  assert.throws(() => send("text", "x"), /invalid patch field/);
  // Frame 3 is visible in the project but outside passage b.
  assert.throws(
    () => send("visual", { offset: -3 }),
    code("peak-outside-passage"),
  );
  assert.throws(() => send("visual", { offset: 0.5 }), code("invalid-clock"));
});

test("first-readable text cannot arrive before the voice", () => {
  const at = (visual) =>
    compileSpeech(
      spec({
        visualEvent: "first-readable",
        cues: [cue("a", 215, 800, { visual })],
      }),
    ).map[0];
  assert.equal(at({}).peak, 7);
  assert.throws(() => at({ pre: 2 }), code("early-reveal"));
  assert.throws(() => at({ offset: -1 }), code("early-reveal"));
});

test("pilot passages compile identically through the general contract", () => {
  for (const [name, passage] of Object.entries(passages)) {
    const old = compile(passage);
    const plan = compileSpeech(
      pilotSpeech(name, source(passage.locale, 31000)),
      name,
    );
    assert.deepEqual([plan.first, plan.frames], [old.first, old.frames]);
    assert.deepEqual(
      plan.map.map((c) => [
        c.id,
        c.start,
        c.peak,
        c.settle,
        c.holdUntil,
        c.speechSample,
        c.sourceSpans.map(({ edit, source }) => ({ edit, source })),
      ]),
      old.map.map((c) => [
        c.id,
        c.start,
        c.peak,
        c.settle,
        c.holdUntil,
        c.speechSample,
        c.sourceSpans,
      ]),
    );
    assert.deepEqual(
      plan.sounds.map((s) => s.range[1]),
      old.map.flatMap((c) => c.sfxEndSample ?? []),
    );
    if (passage.mute)
      assert.deepEqual(
        plan.music[0].samples,
        [passage.mute.start, passage.mute.resume].map((ms) => ms * 48),
      );
  }
});
