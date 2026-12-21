import console from "node:console";
import process from "node:process";
import { join } from "node:path";
import { existsSync, readdirSync, mkdtempSync, renameSync } from "node:fs";
import { read, write, run, digest } from "./runtime.mjs";
import assert from "node:assert/strict";
export function renderFrames(rt, dir, id) {
  const input = join(dir, "composition.json"),
    frames = join(dir, "frames"),
    hash = digest(input);
  if (existsSync(frames)) {
    assert.equal(read(join(frames, "input.json")).hash, hash);
    return;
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
