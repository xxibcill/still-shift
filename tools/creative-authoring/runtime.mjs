import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
export const read = (p) => JSON.parse(readFileSync(p, "utf8"));
export const write = (p, x) =>
  writeFileSync(p, JSON.stringify(x, null, 2) + "\n", { flag: "wx" });
export const hash = (b) => createHash("sha256").update(b).digest("hex");
export const digest = (p) => hash(readFileSync(p));
export const run = (program, ...args) =>
  execFileSync(program, args, {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
export const approved = {
  commit: "258c64aebc80a21547f5cdd566a8f233a9a39efd",
  archiveSha256:
    "e24b6371071cc851acda29df7276d3cb0adb36271f8ff249b45672d53d701919",
};
export function checkPin(pin) {
  for (const [k, v] of Object.entries(approved))
    assert.equal(pin[k], v, "stale-pin: " + k);
}
export async function load(vault) {
  const dir = resolve(vault, "tools/still-shift-runtime"),
    pin = read(join(dir, "package.json")).stillShiftPin;
  checkPin(pin);
  assert.equal(digest(join(dir, pin.archive)), pin.archiveSha256);
  const pkg = join(dir, "node_modules/still-shift"),
    manifest = read(join(pkg, "package.json"));
  assert.equal(manifest.version, pin.packageVersionLabel);
  const api = (key) =>
    import(pathToFileURL(join(pkg, manifest.exports[key].import)));
  const motion = await api("."),
    node = await api("./motion/node");
  for (const fn of [motion.comp, motion.solid, motion.text, node.fontAsset])
    assert.equal(typeof fn, "function");
  return {
    pin,
    motion,
    renderer: await api("./renderer"),
    fontAsset: node.fontAsset,
    cli: join(dir, "run.mjs"),
  };
}
