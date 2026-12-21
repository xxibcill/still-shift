import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import assert from "node:assert/strict";
import { load, write, run, digest } from "../runtime.mjs";
import { chart } from "./layout.mjs";
import { sample, compare, beats } from "./model.mjs";

const [vault, folder] = process.argv.slice(2),
  root = resolve(folder);
const rt = await load(vault);
const font = await rt.fontAsset(
  "thai",
  join(
    vault,
    "tools/editorial-titles-runtime/fonts/ibm-plex-sans-thai-bold.ttf",
  ),
  { weight: "700" },
);
assert.equal(
  font.sha256,
  "sha256:f88fbe0a3717c93deddf4b13e50a05c9adcd38f58d675d9d5d0b869961851667",
);
mkdirSync(root, { recursive: true });
const draft = join(root, "layout.json");
write(draft, chart(rt.motion, [font], null, true));
const check = (verb, path) =>
  JSON.parse(
    run(
      process.execPath,
      rt.cli,
      "comp",
      verb,
      "--input",
      path,
      "--font-coverage",
      "strict",
    ),
  );
const metrics = check("measure", draft);
assert.equal(metrics.fontCoverage.covered, true);
write(join(root, "measure.json"), metrics);
const jobs = {};
for (const id of ["control", "comparison"]) {
  const dir = join(root, id);
  mkdirSync(dir);
  const doc = chart(rt.motion, [font], metrics, id === "control");
  const path = join(dir, "composition.json");
  write(path, doc);
  const result = check("validate", path);
  assert.equal(result.status, "valid");
  assert.deepEqual(result.diagnostics, []);
  jobs[id] = digest(path);
}
write(join(root, "plan.json"), {
  pin: rt.pin,
  jobs,
  sample,
  model: compare(sample),
  beats,
});
