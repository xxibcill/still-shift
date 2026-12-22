import { checkPassageProof } from "./checks.mjs";
import { deliver, stageKeys, supports } from "./project.mjs";
import process from "node:process";
import console from "node:console";
import assert from "node:assert/strict";
import { existsSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { purposeGate } from "./director.mjs";
import { load as loadRuntime, read, run, digest } from "./runtime.mjs";
import { inputs, toolchain, deliveryPlan } from "./manifest.mjs";
import { revision } from "./patch.mjs";
import { renderFrames, checkFrames } from "./native-frames.mjs";

const [action, vault, folder, expected] = process.argv.slice(2);
const root = resolve(folder),
  path = (name) => join(root, name);
let stage = "preflight";
function save(name, data) {
  const tmp = path(name + "." + process.pid + ".tmp");
  writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n");
  renameSync(tmp, path(name));
}
async function main() {
  const rt = await loadRuntime(vault);
  // A production gate is evaluated here, so it runs before the queue, again in
  // the worker, and once more before completion.
  const load = () => {
    const found = inputs(root, rt.pin, rt.renderer);
    if (supports(found.version, "purpose"))
      found.purpose = purposeGate(
        vault,
        root,
        found.purpose,
        found.jobs.map((id) => {
          const { width, height } = read(join(root, id, "composition.json"));
          const { first, frames, fps } = found.maps[id];
          return { id, width, height, first, frames, fps };
        }),
      );
    return found;
  };
  const spec = load();
  const { kind, jobs, maps } = spec;
  // Read the inputs exactly as above, or an unchanged project looks changed.
  const current = () => revision([load(), toolchain(rt, kind, spec.version)]);
  const state = path("source-map.json"),
    done = path("complete.json");
  // Audit a completed historical proof against an externally supplied key.
  // Never allow this path to create, resume or dispatch work.
  const audit = action === "audit";
  assert.ok(
    ["check", "render", "audit"].includes(action),
    "unknown runner action",
  );
  if (audit)
    assert.ok(
      expected && existsSync(done) && existsSync(state),
      "audit requires a completed proof and its original fingerprint",
    );
  const tools = audit ? read(state).tools : toolchain(rt, kind, spec.version);
  const fingerprint = revision([spec, tools]);
  if (expected) assert.equal(fingerprint, expected, "stale queued input");

  const keys = Object.fromEntries(
    jobs.map((id) => [id, stageKeys(spec, tools, id, fingerprint)]),
  );
  const { outputs, script } = deliveryPlan(spec);
  if (!existsSync(state)) {
    assert.equal(action, "check", "missing source map");
    for (const f of [
      ...outputs,
      "complete.json",
      ...jobs.flatMap((id) => [id + "/frames", id + "/proof"]),
    ])
      assert.ok(!existsSync(path(f)), "unbound output " + f);
    save("source-map.json", { fingerprint, tools, ...spec });
  }
  const saved = read(state);
  assert.equal(
    saved.fingerprint,
    fingerprint,
    "stale run, prepare a fresh directory",
  );
  assert.deepEqual(saved, { fingerprint, tools, ...spec }, "stale source map");
  const hashes = () =>
    Object.fromEntries(outputs.map((f) => [f, digest(path(f))]));
  const complete = existsSync(done);
  for (const id of jobs) {
    stage = "check " + id;
    if (complete || existsSync(path(id + "/frames")))
      checkFrames(path(id), keys[id].frames, maps[id].frames);
    // Historical audits rely on the original complete.json output hashes.
    if (!audit && kind === "passage" && existsSync(path(id + "/proof")))
      checkPassageProof(path(id + "/proof"));
    if (kind === "project" && existsSync(path(id + "/proof"))) {
      assert.ok(
        existsSync(path(id + "/frames")),
        "missing source frames " + id,
      );
      deliver(root, id, maps[id], keys[id].proof, true);
    }
  }
  if (complete)
    assert.deepEqual(
      read(done),
      { fingerprint, outputs: hashes() },
      "stale delivery",
    );
  if (action === "check" || complete) {
    // Layout rules that geometry could not settle still need a picture.
    const review = jobs.flatMap((id) =>
      (maps[id].layout ?? [])
        .filter((r) => r.status === "unsupported")
        .map(({ subject, reasons, review }) => ({
          job: id,
          subject,
          reasons,
          frames: review,
        })),
    );
    console.log(
      JSON.stringify({
        fingerprint,
        kind,
        complete,
        ...(spec.purpose && { purpose: spec.purpose.kind }),
        ...(review.length && { review }),
      }),
    );
    return;
  }
  assert.equal(action, "render");
  assert.ok(
    process.env.RENDER_GUARD_YIELD_TOKEN,
    "use render.sh under the shared lease",
  );
  assert.equal(expected, fingerprint);
  for (const id of jobs) {
    stage = "render " + id;
    renderFrames(rt, path(id), id, keys[id].frames);
    checkFrames(path(id), keys[id].frames, maps[id].frames);
    if (kind === "project") {
      stage = "delivery " + id;
      deliver(root, id, maps[id], keys[id].proof);
    }
  }
  stage = "delivery";
  if (script) run(process.execPath, join(import.meta.dirname, script), root);
  assert.equal(current(), fingerprint, "inputs changed during render");
  save("complete.json", { fingerprint, outputs: hashes() });
  console.log("Verified", kind, fingerprint);
}
try {
  await main();
} catch (error) {
  const message = error.message.split("\n")[0].slice(0, 240);
  if (action !== "audit")
    save("diagnostic.json", {
      stage,
      message,
      // Validators attach the cue, asset, frame and allowed range.
      ...(error.name === "CueError" && { ...error }),
      detail: error.stack,
      sourceMap: "source-map.json",
    });
  console.error(
    stage,
    ...(error.name === "CueError" ? [error.code] : []),
    message,
    action === "audit" ? "" : path("diagnostic.json"),
  );
  process.exitCode = 1;
}
