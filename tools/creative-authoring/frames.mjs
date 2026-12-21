import { renderFrames } from "./native-frames.mjs";
import process from "node:process";
import { join, resolve } from "node:path";

import { read, load, run, digest } from "./runtime.mjs";
import assert from "node:assert/strict";
const [vault, folder] = process.argv.slice(2),
  root = resolve(folder);
const rt = await load(vault);
const ready = read(join(root, "ready.json"));
assert.deepEqual(rt.pin, ready.pin);
const bindings = read(join(root, "bindings.json"));
assert.deepEqual(bindings.audio, read(join(root, "audio.json")));
assert.deepEqual(ready.jobs, Object.keys(bindings.layouts));
for (const id of ready.jobs) {
  const dir = join(root, id),
    input = join(dir, "composition.json");
  const hash = digest(input);
  assert.equal(hash, bindings.layouts[id].composition);
  assert.equal(digest(join(dir, "map.json")), bindings.layouts[id].map);
  renderFrames(rt, dir, id);
}
run(process.execPath, join(import.meta.dirname, "verify.mjs"), root);
