// Offline regression against the approved comparison. Never dispatch a render.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import console from "node:console";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { digest, read } from "./runtime.mjs";

const [vault, baseline, folder] = process.argv.slice(2);
const here = import.meta.dirname;
const approved = read(join(here, "comparison/results.json"));
const fingerprint = read(join(here, "p3-results.json")).preflight.comparison
  .fingerprint;

function check(dir) {
  const status = JSON.parse(
    execFileSync(
      process.execPath,
      [join(here, "runner.mjs"), "check", resolve(vault), dir, fingerprint],
      { encoding: "utf8", stdio: "pipe" },
    ),
  );
  assert.deepEqual(status, { fingerprint, kind: "comparison", complete: true });
}

const root = resolve(folder);
assert.equal(read(join(root, "complete.json")).fingerprint, fingerprint);
check(root);
const evidence = read(join(root, "evidence.json"));
assert.deepEqual({ ...evidence, composition: approved.composition }, approved);
for (const [name, sum] of Object.entries(approved.render.outputs)) {
  assert.equal(digest(join(baseline, name)), sum);
  assert.equal(digest(join(root, name)), sum);
}
let matched = 0;
for (const id of ["control", "comparison"]) {
  const original = join(baseline, id),
    current = join(root, id);
  const doc = (dir) => join(dir, "composition.json");
  assert.equal(digest(doc(original)), approved.composition[id]);
  assert.equal(digest(doc(current)), evidence.composition[id]);
  const a = read(doc(original)),
    b = read(doc(current));
  // A refactor moves source locations. Keep every other field in the comparison.
  a.metadata.builder.sites = b.metadata.builder.sites;
  assert.deepEqual(b, a);
  for (let i = 0; i < a.frameCount; i++) {
    const file = join("frames", "frame_" + String(i).padStart(6, "0") + ".png");
    assert.equal(
      digest(join(original, file)),
      digest(join(current, file)),
      id + " " + i,
    );
    matched++;
  }
}

const scratch = mkdtempSync(join(tmpdir(), "creative-resume-"));
try {
  const copy = join(scratch, "proof");
  cpSync(root, copy, { recursive: true });
  check(copy);
  for (const [name, stage, message] of [
    ["comparison.mp4", "check comparison", "stale delivery"],
    [
      "comparison/frames/frame_000056.png",
      "check comparison",
      "frame 56 changed",
    ],
    [
      "control/composition.json",
      "preflight",
      "stale input control/composition.json",
    ],
  ]) {
    const path = join(copy, name);
    const bytes = readFileSync(path);
    writeFileSync(path, bytes.subarray(0, bytes.length - 1));
    assert.throws(
      () => check(copy),
      (error) => error.status === 1 && error.stderr.includes(message),
    );
    const diagnostic = read(join(copy, "diagnostic.json"));
    assert.equal(diagnostic.stage, stage);
    assert.ok(diagnostic.message.includes(message));
    writeFileSync(path, bytes);
    check(copy);
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
console.log(
  "Matched",
  matched,
  "native frames and both deliveries. Three corrupt copies rejected and restored.",
);
