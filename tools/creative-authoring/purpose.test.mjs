import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import test from "node:test";
import { load, read, write } from "./runtime.mjs";

const vault = process.env.V;
const { motion: m } = await load(vault);
const base = mkdtempSync(join(tmpdir(), "purpose-"));
test.after(() => rmSync(base, { recursive: true, force: true }));
const run = (script, ...args) =>
  execFileSync(process.execPath, [join(import.meta.dirname, script), ...args], {
    encoding: "utf8",
    stdio: "pipe",
  });
// One plain solid and no media, as in a font-only or speech project.
function project(purpose) {
  const root = mkdtempSync(join(base, "p-"));
  mkdirSync(join(root, "still"));
  write(
    join(root, "still/composition.json"),
    m.comp({ id: "still", width: 64, height: 36, fps: 30, frames: 1 }, (c) => {
      c.add(m.solid("square", { size: [8, 8], color: "#345678" }).at(4, 4));
    }),
  );
  write(join(root, "jobs.json"), [{ id: "still" }]);
  if (purpose) write(join(root, "purpose.json"), purpose);
  run("bind.mjs", vault, root);
  return root;
}
const check = (root) => JSON.parse(run("runner.mjs", "check", vault, root));
const refuses = (root, pattern) =>
  assert.throws(
    () => check(root),
    (error) => pattern.test(error.stderr),
  );

test("a production purpose is enforced without any media", () => {
  const root = project({ kind: "production" });
  assert.equal(read(join(root, "project.json")).version, 2);
  refuses(root, /missing-evidence/);
});
test("a stated purpose is reported and none keeps version 1", () => {
  assert.equal(check(project({ kind: "fixture" })).purpose, "fixture");
  const plain = project();
  assert.equal(read(join(plain, "project.json")).version, 1);
  assert.equal(check(plain).purpose, undefined);
});
test("a purpose added after binding is refused, not ignored", () => {
  const root = project();
  write(join(root, "purpose.json"), { kind: "production" });
  refuses(root, /stale purpose/);
});
