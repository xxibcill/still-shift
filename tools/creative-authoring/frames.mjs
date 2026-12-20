import console from "node:console";
import process from "node:process";
import { join, resolve } from "node:path";
import { existsSync, readdirSync, mkdtempSync, renameSync } from "node:fs";
import { read, write, load, run, digest } from "./runtime.mjs";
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
    input = join(dir, "composition.json"),
    frames = join(dir, "frames");
  const hash = digest(input);
  assert.equal(hash, bindings.layouts[id].composition);
  assert.equal(digest(join(dir, "map.json")), bindings.layouts[id].map);
  if (existsSync(frames)) {
    assert.equal(read(join(frames, "input.json")).hash, hash);
    continue;
  }
  const tmp = mkdtempSync(join(dir, "take-"));
  console.log("Rendering", id);
  const log = run(
    process.execPath,
    rt.cli,
    "comp",
    "render",
    "--input",
    input,
    "--output",
    join(tmp, "frame_%06d.png"),
    "--format",
    "png8",
    "--backend",
    "canvas2d",
    "--workers",
    "1",
    "--font-coverage",
    "strict",
  );
  const files = readdirSync(tmp)
    .filter((f) => f.endsWith(".png"))
    .sort();
  assert.equal(files.length, read(input).frameCount);
  write(join(tmp, "input.json"), {
    hash,
    log,
    files: files.map((f) => [f, digest(join(tmp, f))]),
  });
  renameSync(tmp, frames);
}
run(process.execPath, join(import.meta.dirname, "verify.mjs"), root);
