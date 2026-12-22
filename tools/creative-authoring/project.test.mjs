import assert from "node:assert/strict";
import test from "node:test";
import process from "node:process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { digest, write, load, read } from "./runtime.mjs";
import { checkBounds, deliver } from "./project.mjs";
import { inputs } from "./manifest.mjs";

const { motion: m, renderer, pin } = await load(process.env.V);
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "project-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const id = "chapter-09",
    dir = join(root, id),
    path = join(root, "project.json");
  mkdirSync(dir);
  const doc = m.comp(
    { id, width: 320, height: 180, fps: 60, frames: 12 },
    (c) => {
      c.add(
        m
          .solid("square", {
            size: [20, 20],
            color: "#345678",
            inPoint: 2,
            outPoint: 11,
          })
          .at(10, 10),
      );
    },
  );
  const file = join(dir, "composition.json");
  write(file, doc);
  const job = {
    id,
    composition: digest(file),
    first: 240,
    frames: 12,
    fps: 60,
    format: "mp4",
    audio: null,
    cues: [{ id: "appearance", layers: ["square"], local: [2, 11] }],
    bounds: [{ layer: "square", rect: [0, 0, 30, 30] }],
  };
  const project = { version: 1, pin, jobs: [job] };
  function inspect(value = project) {
    writeFileSync(path, JSON.stringify(value));
    return inputs(root, pin, renderer);
  }
  return { job, project, inspect, doc, file, root, dir };
}
test("an arbitrary job maps full and local ranges and declares its proofs", (t) => {
  const { inspect, job } = fixture(t);
  const s = inspect();
  assert.deepEqual(s.jobs, [job.id]);
  assert.deepEqual(s.maps[job.id].layers[0].full, [242, 251]);
  assert.deepEqual(s.outputs, [
    "chapter-09/proof/preview.mp4",
    "chapter-09/proof/verified.json",
  ]);
});
test("reject stale composition, unknown options, paths and ambiguous inputs", (t) => {
  const { job, project, inspect, file, root } = fixture(t);
  const wrong = (delta) =>
    inspect({ ...project, jobs: [{ ...job, ...delta }] });
  assert.throws(() => wrong({ id: "../other" }), /invalid ID/);
  assert.throws(() => wrong({ fps: 30 }), /clock/);
  assert.throws(() => wrong({ offset: 2 }), /unknown field/);
  assert.throws(() => wrong({ audio: { file: "../mix.wav" } }), /root WAV/);
  assert.throws(() => wrong({ format: "png" }), /silent frame/);
  assert.throws(
    () => inspect({ ...project, jobs: [job, job] }),
    /duplicate job/,
  );
  assert.throws(() => inspect({ ...project, pin: {} }), /stale pin/);
  writeFileSync(file, "{}");
  assert.throws(() => inspect(), /stale input/);
  write(join(root, "ready.json"), {});
  assert.throws(() => inspect(), /ambiguous/);
});
test("catch deleted cue bindings, shifted spans and changed copy", (t) => {
  const { job, inspect } = fixture(t);
  const cue = job.cues[0];
  cue.local = [2, 10];
  assert.throws(() => inspect(), /stale span/);
  cue.local = [2, 11];
  cue.layers = ["missing"];
  assert.throws(() => inspect(), /missing layer/);
  cue.layers = ["square"];
  cue.text = "retained";
  assert.throws(() => inspect(), /changed copy/);
});
test("check the entire motion and allow explicit overscan", (t) => {
  const { doc } = fixture(t);
  const layer = doc.layers[0];
  layer.transform.position = {
    keys: [
      { frame: 2, value: [10, 10] },
      { frame: 3, value: [301, 10] },
      { frame: 4, value: [10, 10] },
    ],
  };
  const rule = { layer: layer.id, rect: [0, 0, 320, 180] };
  assert.throws(() => checkBounds(doc, rule, renderer), /frame 3/);
  checkBounds(doc, { ...rule, rect: [0, 0, 340, 180] }, renderer);
  layer.transform.position = [10, 10];
  layer.transform.rotation = 90;
  assert.throws(() => checkBounds(doc, rule, renderer), /frame 2/);
});
test("audio must cover the requested sample range and match its digest", (t) => {
  const { root, job, inspect } = fixture(t);
  const file = join(root, "speech.wav");
  const pcm = globalThis.Buffer.alloc(44 + 2 * 9600);
  pcm.write("RIFF", 0);
  pcm.writeUInt32LE(pcm.length - 8, 4);
  pcm.write("WAVEfmt ", 8);
  for (const [p, v] of [
    [16, 16],
    [24, 48000],
    [28, 96000],
    [40, 19200],
  ])
    pcm.writeUInt32LE(v, p);
  for (const [p, v] of [
    [20, 1],
    [22, 1],
    [32, 2],
    [34, 16],
  ])
    pcm.writeUInt16LE(v, p);
  pcm.write("data", 36);
  writeFileSync(file, pcm);
  job.audio = { file: "speech.wav", sha256: digest(file), firstSample: 0 };
  inspect();
  job.audio.firstSample = 1;
  assert.throws(() => inspect(), /audio window/);
  writeFileSync(file, "broken");
  assert.throws(() => inspect(), /stale input/);
});
test("reject a damaged partial proof before reuse", (t) => {
  const { root, dir, job, inspect } = fixture(t);
  const map = inspect().maps[job.id];
  mkdirSync(join(dir, "frames"));
  mkdirSync(join(dir, "proof"));
  const input = join(dir, "frames/input.json"),
    movie = join(dir, "proof/preview.mp4");
  write(input, {});
  writeFileSync(movie, "stand-in");
  const receipt = join(dir, "proof/verified.json");
  write(receipt, {
    fingerprint: "expected",
    frames: digest(input),
    output: digest(movie),
  });
  deliver(root, job.id, map, "expected", true);
  writeFileSync(movie, "altered");
  assert.throws(
    () => deliver(root, job.id, map, "expected", true),
    /stale delivery/,
  );
  assert.equal(read(receipt).fingerprint, "expected");
});

test("bind a fresh composition list once and reject drift after sealing", async (t) => {
  const { execFileSync } = await import("node:child_process");
  const { copyFileSync } = await import("node:fs");
  const { root, file } = fixture(t);
  const dir = join(root, "alternate");
  mkdirSync(dir);
  const copy = join(dir, "composition.json");
  copyFileSync(file, copy);
  write(join(root, "jobs.json"), [
    {
      id: "alternate",
      first: 60,
      cues: [{ id: "demo", layers: ["square"], local: [2, 11] }],
    },
  ]);
  const run = (script, ...args) =>
    execFileSync(
      process.execPath,
      [join(import.meta.dirname, script), ...args],
      { encoding: "utf8", stdio: "pipe" },
    );
  const bind = () => run("bind.mjs", process.env.V, root);
  const check = (...args) =>
    JSON.parse(run("runner.mjs", "check", process.env.V, root, ...args));
  bind();
  assert.throws(bind, (e) => e.stderr.includes("fresh project"));
  const status = check();
  assert.equal(status.kind, "project");
  assert.equal(status.complete, false);
  assert.deepEqual(check(status.fingerprint), status);
  assert.throws(
    () => check("wrong"),
    (e) => e.stderr.includes("stale queued input"),
  );
  writeFileSync(copy, "{}");
  assert.throws(
    () => check(),
    (e) => e.stderr.includes("stale input alternate"),
  );
});

test("bounds include renderer skew and reject projected solids", (t) => {
  const { doc } = fixture(t);
  const layer = doc.layers[0];
  const rule = { layer: layer.id, rect: [10, 10, 30, 30] };
  for (const axis of ["skewX", "skewY"]) {
    layer.transform[axis] = 45;
    assert.throws(() => checkBounds(doc, rule, renderer), /frame 2/);
    checkBounds(doc, { ...rule, rect: [10, 10, 50, 50] }, renderer);
    delete layer.transform[axis];
  }
  layer.threeD = true;
  assert.throws(() => checkBounds(doc, rule, renderer), /2D solid/);
});
