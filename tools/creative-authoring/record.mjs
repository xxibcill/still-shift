import { checkStack, checkPressureGap } from "./checks.mjs";
import process from "node:process";
import assert from "node:assert/strict";
import { join } from "node:path";
import { read, write, digest, run } from "./runtime.mjs";
import { connect } from "./discovery.mjs";
import { compile, revision } from "./compiler.mjs";
const [vault, root, baseline, out] = process.argv.slice(2);
const kb = await connect(vault);
const control = read(baseline);
assert.equal(control.ledger, kb.ledger);
const cases = read(new globalThis.URL("cases.json", import.meta.url));
const retrieval = cases.queries.map(([brief, target], i) => {
  assert.equal(brief, control.raw[i].q);
  const result = kb.search({ brief });
  const ids = result.map((x) => x.id);
  assert.ok(ids.includes(target));
  return {
    brief,
    target,
    raw: control.raw[i].ids,
    ids,
    reference: result[0].ref,
    sha256: result[0].referenceHash,
  };
});
const ready = read(join(root, "ready.json"));
const layouts = {};
for (const id of ready.jobs) {
  const file = (name) => join(root, id, name + ".json");
  const spec = read(file("spec")),
    map = read(file("map")),
    measure = read(file("measure"));
  checkStack(read(file("composition")).layers, map.map);
  if (id === "turn")
    checkPressureGap(read(file("composition")).layers, measure);
  assert.equal(map.revision, revision(spec));
  assert.deepEqual(
    map.map.map((cue) => {
      const q = { ...cue };
      delete q.scale;
      delete q.evaluated;
      return q;
    }),
    compile(spec).map,
  );
  assert.equal(measure.fontCoverage.covered, true);
  assert.equal(measure.fontCoverage.fallbackRuns.length, 0);
  const cli = join(vault, "tools/still-shift-runtime/run.mjs");
  const check = JSON.parse(
    run(
      process.execPath,
      cli,
      "comp",
      "validate",
      "--input",
      file("composition"),
      "--font-coverage",
      "strict",
    ),
  );
  assert.equal(check.status, "valid");
  assert.equal(check.fontCoverage.covered, true);
  assert.deepEqual(check.diagnostics, []);
  const stress = map.map.find((c) => c.id === "stress-2");
  layouts[id] = {
    validation: check.status,
    frames: map.frames,
    revision: map.revision,
    composition: digest(file("composition")),
    map: digest(file("map")),
    runs: measure.fontCoverage.runs,
    fallbacks: 0,
    stress,
  };
}
write(out, {
  pin: kb.pin,
  ledger: kb.ledger,
  holdout: control.holdout,
  retrieval,
  usage: null,
  layouts,
  audio: read(join(root, "audio.json")),
  render: "pending",
  visual: null,
  listening: null,
  acceptance: null,
});
