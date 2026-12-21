import { frames } from "./comparison/model.mjs";
import { execFileSync } from "node:child_process";
import process from "node:process";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyPatch, revision, color } from "./patch.mjs";
import { style } from "./comparison/layout.mjs";
import { sourceMap, inputs } from "./manifest.mjs";
import { checkFrames } from "./native-frames.mjs";
import { write, digest } from "./runtime.mjs";
import { passages } from "./passages.mjs";
import { compile } from "./compiler.mjs";

const edit = { id: "difference", field: "color", value: "#123456" };
const change = (spec, edits) =>
  applyPatch(spec, { revision: revision(style), edits }, { color }, (s) =>
    assert.ok(s.cues.length),
  );
test("annotation patch is local, immutable and revision-bound", () => {
  const updated = change(style, [edit]);
  assert.equal(updated.cues[0].color, edit.value);
  assert.notEqual(style.cues[0].color, edit.value);
  assert.throws(() => change(updated, [edit]), /stale patch/);
});
test("reject conflicting, malformed, missing and unsafe targets", () => {
  assert.throws(() => change(style, [edit, edit]), /duplicate/);
  for (const delta of [
    { field: "__proto__" },
    { field: "offset" },
    { value: ["#112233"] },
    { id: "other" },
    { extra: true },
  ])
    assert.throws(() => change(style, [{ ...edit, ...delta }]));
});
test("validate the whole transaction before accepting any fields", () => {
  const spec = passages.loop;
  const revisionBefore = revision(spec);
  const patch = (value) =>
    applyPatch(
      spec,
      {
        revision: revisionBefore,
        edits: [
          { ...edit, id: "reply-2" },
          { id: "stress-2", field: "offset", value },
        ],
      },
      { color, offset: Number.isSafeInteger },
      compile,
    );
  assert.throws(() => patch(500), /outside cue/);
  assert.equal(revision(spec), revisionBefore);
  const result = patch(3);
  assert.equal(result.cues.find((c) => c.id === "reply-2").color, edit.value);
  assert.equal(compile(result).map.find((c) => c.id === "stress-2").peak, 156);
});
test("map cue occurrences to local and full ranges across a cut", () => {
  const plan = compile(passages.loop);
  const doc = {
    fps: 30,
    frameCount: plan.frames,
    layers: plan.map.map(({ id, local }) => ({
      id,
      inPoint: local[0],
      outPoint: local[1],
    })),
  };
  const map = sourceMap(doc, plan);
  assert.deepEqual(
    map.layers.find((l) => l.id === "stress-2").full,
    [149, 175],
  );
  assert.equal(map.cues.find((c) => c.id === "reply-2").sourceSpans.length, 2);
  doc.layers[0].outPoint++;
  assert.throws(() => sourceMap(doc, plan), /stale span/);
});
function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), "pilot-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test("a changed mix stops preflight before picture work", (t) => {
  const dir = folder(t),
    audio = { receipts: { loop: { sha256: "wrong" } } };
  write(join(dir, "ready.json"), {
    pin: {},
    jobs: ["loop", "turn", "step", "color", "timing"],
  });
  write(join(dir, "bindings.json"), { pin: {}, audio });
  write(join(dir, "audio.json"), audio);
  writeFileSync(join(dir, "loop.f32"), "changed");
  assert.throws(() => inputs(dir, {}), /stale input loop.f32/);
});
test("resume verifies stage fingerprint, composition and each numbered frame", (t) => {
  const dir = folder(t),
    frames = join(dir, "frames"),
    doc = join(dir, "composition.json");
  mkdirSync(frames);
  write(doc, { frameCount: 1 });
  const name = "frame_000000.png",
    frame = join(frames, name);
  writeFileSync(frame, "bytes");
  write(join(frames, "input.json"), {
    fingerprint: "bound",
    hash: digest(doc),
    files: [[name, digest(frame)]],
  });
  checkFrames(dir, "bound", 1);
  assert.throws(() => checkFrames(dir, "old", 1), /stale frame/);
  writeFileSync(frame, "changed");
  assert.throws(() => checkFrames(dir, "bound", 1), /frame 0 changed/);
  writeFileSync(doc, "{}");
  assert.throws(() => checkFrames(dir, "bound", 1), /stale composition/);
});

test("comparison resume binds both frame manifests and the control image", (t) => {
  const root = folder(t),
    sources = {},
    outputs = {};
  for (const id of ["comparison", "control"]) {
    const dir = join(root, id, "frames");
    mkdirSync(dir, { recursive: true });
    const files = Array.from(
      { length: id === "control" ? 1 : frames },
      (_, i) => {
        const name = "frame_" + String(i).padStart(6, "0") + ".png";
        writeFileSync(join(dir, name), "still");
        return [name, digest(join(dir, name))];
      },
    );
    write(join(dir, "input.json"), { files });
    sources[id] = digest(join(dir, "input.json"));
  }
  for (const name of ["control.png", "comparison.mp4"]) {
    writeFileSync(join(root, name), "still");
    outputs[name] = digest(join(root, name));
  }
  function resume() {
    writeFileSync(
      join(root, "rendered.json"),
      JSON.stringify({ sources, outputs }),
    );
    execFileSync(
      process.execPath,
      [join(import.meta.dirname, "comparison/render.mjs"), root],
      { stdio: "pipe" },
    );
  }
  resume();
  for (const id of Object.keys(sources)) {
    const current = sources[id];
    sources[id] = "old";
    assert.throws(resume, /stale comparison sources/);
    sources[id] = current;
  }
  writeFileSync(join(root, "control.png"), "old");
  outputs["control.png"] = digest(join(root, "control.png"));
  assert.throws(resume, /stale control/);
});

test("a partial passage proof cannot certify a replaced mobile sheet", async (t) => {
  const { checkPassageProof } = await import("./checks.mjs");
  const dir = folder(t),
    mobile = join(dir, "mobile.png"),
    movie = join(dir, "preview.mp4");
  writeFileSync(mobile, "sheet");
  writeFileSync(movie, "movie");
  write(join(dir, "verified.json"), {
    mp4: digest(movie),
    mobile: digest(mobile),
  });
  checkPassageProof(dir);
  writeFileSync(mobile, "");
  assert.throws(() => checkPassageProof(dir), /stale mobile sheet/);
});
