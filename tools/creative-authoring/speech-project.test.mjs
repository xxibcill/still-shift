import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { digest, read } from "./runtime.mjs";
import { assembleSpeech, checkSources } from "./speech-audio.mjs";
import { prepareSpeech } from "./speech-project.mjs";

const dir = mkdtempSync(join(tmpdir(), "speech-project-"));
test.after(() => rmSync(dir, { recursive: true }));
const tone = (name, hz, seconds, rate = 48000) => {
  const file = join(dir, name);
  execFileSync("ffmpeg", [
    ..."-v error -n -f lavfi -i".split(" "),
    `sine=frequency=${hz}:duration=${seconds}:sample_rate=${rate}`,
    ..."-ac 1 -c:a pcm_s16le".split(" "),
    file,
  ]);
  return file;
};
const files = { one: tone("one.wav", 220, 2), two: tone("two.wav", 660, 1) };
const spec = {
  version: 2,
  ticksPerSecond: 1000,
  fps: 24,
  sampleRate: 48000,
  locale: "en",
  visualEvent: "first-readable",
  duration: 3000,
  sources: [
    { id: "one", sha256: digest(files.one), duration: 2000 },
    { id: "two", sha256: digest(files.two), duration: 1000 },
  ],
  editMap: [
    { id: "a", sourceId: "one", edit: [0, 1000], source: [500, 1500] },
    { id: "gap", silence: true, edit: [1000, 1500] },
    { id: "b", sourceId: "two", edit: [1500, 2500], source: [0, 1000] },
    { id: "tail", silence: true, edit: [2500, 3000] },
  ],
  passages: { whole: [0, 3000] },
  cues: [
    { id: "hi", text: "Hello", edit: [100, 900] },
    { id: "bye", text: "Bye", edit: [1600, 2400] },
  ],
};
// A minimal stand-in for artwork. Core validation is covered by the example.
const draw = (plan) => ({
  schemaVersion: "composition-1",
  fps: plan.fps,
  frameCount: plan.frames,
  layers: plan.map.map((c) => ({
    id: c.layer,
    type: "text",
    text: spec.cues.find((x) => x.id === c.id).text,
    inPoint: c.local[0],
    outPoint: c.local[1],
  })),
});

test("assembled speech copies each cut to its exact sample", () => {
  const out = join(dir, "mix.wav");
  const receipt = assembleSpeech(spec, files, out);
  assert.equal(receipt.samples, 144000);
  assert.equal(receipt.sha256, digest(out));
  const pcm = (file) =>
    execFileSync("ffmpeg", ["-v", "error", "-i", file, "-f", "s16le", "-"]);
  const mix = pcm(out);
  assert.ok(
    mix.subarray(0, 96000).equals(pcm(files.one).subarray(48000, 144000)),
  );
  assert.ok(mix.subarray(96000, 144000).every((x) => x === 0));
  assert.ok(mix.subarray(144000, 240000).equals(pcm(files.two)));
  assert.ok(mix.subarray(240000).every((x) => x === 0));
});

test("audio always covers the rounded last frame", () => {
  // 1480 ms is 35.52 frames at 24 fps, so the picture lasts 36.
  const short = {
    ...spec,
    duration: 1480,
    editMap: [{ ...spec.editMap[0], edit: [0, 1480], source: [0, 1480] }],
    passages: { whole: [0, 1480] },
    cues: [spec.cues[0]],
  };
  const { root, audio } = prepareSpeech({
    folder: join(dir, "short"),
    spec: short,
    files,
    draw,
  });
  assert.equal(read(join(root, "whole/map.json")).frames, 36);
  assert.equal(audio.samples, 72000);
});

test("a wrong recording stops before any project folder exists", () => {
  const target = join(dir, "bad");
  const run = (extra, given = files) =>
    prepareSpeech({
      folder: target,
      spec: { ...spec, ...extra },
      files: given,
      draw,
    });
  assert.throws(() => run({}, { ...files, two: files.one }), {
    code: "stale-source",
  });
  assert.throws(() => run({}, { one: files.one }), { code: "missing-source" });
  const slow = tone("slow.wav", 220, 2, 44100);
  const swap = (file, duration) => ({
    sources: [{ id: "one", sha256: digest(file), duration }, spec.sources[1]],
  });
  assert.throws(() => run(swap(slow, 2000), { ...files, one: slow }), {
    code: "unsupported-audio",
  });
  assert.throws(
    () => checkSources({ ...spec, ...swap(files.one, 9000) }, files),
    {
      code: "source-overrun",
    },
  );
  assert.ok(!existsSync(target));
});

test("a spec and artwork produce runner jobs without compiler changes", () => {
  const { root } = prepareSpeech({
    folder: join(dir, "ok"),
    spec,
    files,
    draw,
  });
  assert.deepEqual(read(join(root, "jobs.json")), [
    {
      id: "whole",
      first: 0,
      audio: { file: "speech.wav", firstSample: 0 },
      cues: [
        { id: "hi", layers: ["hi"], local: [3, 22], text: "Hello" },
        { id: "bye", layers: ["bye"], local: [39, 58], text: "Bye" },
      ],
    },
  ]);
  assert.equal(readFileSync(join(root, "speech.wav")).length, 44 + 288000);
  const moved = (plan) => {
    const doc = draw(plan);
    doc.layers[0].inPoint = 0;
    return doc;
  };
  assert.throws(
    () =>
      prepareSpeech({ folder: join(dir, "moved"), spec, files, draw: moved }),
    /layer hi must cover/,
  );
  assert.ok(!readdirSync(dir).some((f) => /moved|bad/.test(f)));
});

test("declared sound needs a finished mix, never a silent omission", () => {
  const sfx = [{ id: "click", bind: "speech", samples: 480, hit: 0 }];
  const buses = { bed: "music" };
  const music = [{ id: "bed-drop", bus: "bed", drop: 0, resume: 500 }];
  const [hi, bye] = spec.cues;
  const prepare = (name, extra) =>
    prepareSpeech({ folder: join(dir, name), spec, files, draw, ...extra });
  for (const extra of [{ cues: [{ ...hi, sfx }, bye] }, { buses, music }])
    assert.throws(() => prepare("silent", { spec: { ...spec, ...extra } }), {
      code: "missing-mix",
    });
  const loud = { ...spec, cues: [{ ...hi, sfx }, bye] };
  assert.throws(() => prepare("silent", { spec: loud, mix: files.one }), {
    code: "invalid-mix",
  });
  assert.ok(!existsSync(join(dir, "silent")));
  const mix = tone("full-mix.wav", 330, 3);
  const { root, audio } = prepare("mixed", { spec: loud, mix });
  assert.equal(audio.sha256, digest(mix));
  assert.equal(digest(join(root, "mix.wav")), digest(mix));
  assert.equal(read(join(root, "jobs.json"))[0].audio.file, "mix.wav");
  // The joined speech stays beside it for checks against the mix.
  assert.ok(existsSync(join(root, "speech.wav")));
});

test("artwork must show the words of its cue", () => {
  const shows = (text) => (plan) => {
    const doc = draw(plan);
    doc.layers[0].text = text;
    return doc;
  };
  const prepare = (name, text) =>
    prepareSpeech({ folder: join(dir, name), spec, files, draw: shows(text) });
  assert.throws(() => prepare("wrong", "WRONG WORDS"), {
    code: "changed-copy",
    cue: "hi",
  });
  assert.ok(!existsSync(join(dir, "wrong")));
  // A line break is layout. The runner still pins the exact drawn text.
  const { root } = prepare("broken", "Hel\nlo");
  assert.equal(read(join(root, "jobs.json"))[0].cues[0].text, "Hel\nlo");
});
