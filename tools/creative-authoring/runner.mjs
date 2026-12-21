import process from "node:process";
import console from "node:console";
import assert from "node:assert/strict";
import { existsSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { load, read, run, digest } from "./runtime.mjs";
import { inputs, toolchain } from "./manifest.mjs";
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
  const rt = await load(vault);
  const spec = inputs(root, rt.pin);
  const { kind, jobs, maps } = spec;
  const current = () => revision([inputs(root, rt.pin), toolchain(rt, kind)]);
  const tools = toolchain(rt, kind);
  const fingerprint = revision([spec, tools]);
  if (expected) assert.equal(fingerprint, expected, "stale queued input");
  const state = path("source-map.json"),
    done = path("complete.json");
  const chart = kind === "comparison";
  const outputs = chart
    ? ["control.png", "comparison.mp4", "rendered.json"]
    : [
        "verified.json",
        "review.html",
        ...jobs.flatMap((id) =>
          ["mobile.png", "preview.mp4", "verified.json"].map(
            (f) => id + "/proof/" + f,
          ),
        ),
      ];
  if (!existsSync(state)) {
    assert.equal(action, "check", "missing source map");
    for (const f of [
      ...outputs,
      "complete.json",
      ...jobs.map((id) => id + "/frames"),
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
      checkFrames(path(id), fingerprint, maps[id].frames);
  }
  if (complete)
    assert.deepEqual(
      read(done),
      { fingerprint, outputs: hashes() },
      "stale delivery",
    );
  if (action === "check" || complete) {
    console.log(JSON.stringify({ fingerprint, kind, complete }));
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
    renderFrames(rt, path(id), id, fingerprint);
    checkFrames(path(id), fingerprint, maps[id].frames);
  }
  stage = "delivery";
  run(
    process.execPath,
    join(import.meta.dirname, chart ? "comparison/render.mjs" : "verify.mjs"),
    root,
  );
  assert.equal(current(), fingerprint, "inputs changed during render");
  save("complete.json", { fingerprint, outputs: hashes() });
  console.log("Verified", kind, fingerprint);
}
try {
  await main();
} catch (error) {
  const message = error.message.split("\n")[0].slice(0, 240);
  save("diagnostic.json", {
    stage,
    message,
    detail: error.stack,
    sourceMap: "source-map.json",
  });
  console.error(stage, message, path("diagnostic.json"));
  process.exitCode = 1;
}
