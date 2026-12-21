import assert from "node:assert/strict";
import { readFileSync, mkdirSync, existsSync, mkdtempSync } from "node:fs";
import { randomInt, randomBytes } from "node:crypto";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import process from "node:process";
import console from "node:console";
import { read, write, load, digest, hash, run } from "../runtime.mjs";
import { variants, report } from "./score.mjs";
import { validate } from "./validate.mjs";

const [vault, out, ...ids] = process.argv.slice(2);
const root = resolve(out),
  rt = await load(vault);
const font = await rt.fontAsset(
  "display",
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
const holdout = digest(join(root, "../holdout.txt"));
assert.equal(
  holdout,
  read(join(import.meta.dirname, "../pilot-results.json")).holdout,
);
const order = "THA ENB DATAC THB ENC DATAD THC END DATAA THD ENA DATAB".split(
  " ",
);
const briefs = readFileSync(join(root, "../holdout.txt"), "utf8")
  .trim()
  .split(/\r?\n/)
  .slice(1);
const common = new Map();
const rows = [];
for (const id of ids.length ? ids : order) {
  assert.ok(order.includes(id));
  const dir = join(root, "private", id),
    input = read(join(dir, "task.json"));
  const task = id.slice(0, -1),
    method = id.slice(-1);
  assert.equal(method, input.method);
  assert.equal(
    input.brief,
    briefs.find((b) => b.startsWith(task + " ")),
  );
  const brief = { ...input, method: null };
  if (!common.has(task)) common.set(task, brief);
  assert.deepEqual(brief, common.get(task), "inconsistent task");
  if (!ids.length)
    assert.ok(!existsSync(join(root, "batch.json")), "already sealed");
  const { build } = await import(pathToFileURL(join(dir, "trial.mjs")));
  const docs = variants.map((v) => build(rt.motion, [font], v));
  validate(input, docs);
  console.log(id, "validated");
  if (ids.length) continue;
  // Trial coordinates specify baselines. Native text defaults to top anchoring.
  const tmp = mkdtempSync(join(dir, "measure-"));
  const draft = join(tmp, "base.json");
  write(draft, docs[0]);
  const metrics = JSON.parse(
    run(
      process.execPath,
      rt.cli,
      "comp",
      "measure",
      "--input",
      draft,
      "--font-coverage",
      "strict",
    ),
  );
  assert.equal(metrics.fontCoverage.covered, true);
  write(join(tmp, "metrics.json"), metrics);
  for (const d of docs)
    for (const l of d.layers.filter((x) => x.type === "text")) {
      const state = metrics.layers.find((x) => x.layer === l.id).states[0];
      const anchor = l.transform.anchor ?? [0, 0];
      if (anchor[1] === 0)
        l.transform.anchor = [anchor[0], state.lines[0].baseline];
    }
  validate(input, docs);
  const code = randomBytes(6).toString("hex");
  const audio = task === "DATA" ? null : digest(join(root, task + ".wav"));
  for (const [i, variant] of variants.entries()) {
    const where = join(dir, variant);
    mkdirSync(where, { recursive: true });
    const file = join(where, "composition.json");
    if (existsSync(file))
      assert.deepEqual(read(file), JSON.parse(JSON.stringify(docs[i])));
    else write(file, docs[i]);
    rows.push({
      task,
      method,
      variant,
      code,
      composition: digest(file),
      audio,
      author: digest(join(dir, "trial.mjs")),
      notes: digest(join(dir, "notes.json")),
      input: digest(join(dir, "task.json")),
      accepted: null,
      attempts: null,
      cache: null,
      humanSeconds: null,
      retries: null,
      spend: null,
    });
  }
}
if (!ids.length) {
  const blind = rows.filter((r) => r.variant === "base").map((r) => r.code);
  for (let i = blind.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [blind[i], blind[j]] = [blind[j], blind[i]];
  }
  const plan = {
    pin: rt.pin,
    holdout,
    tools: Object.fromEntries(
      [
        "render.mjs",
        "review.html",
        "score.mjs",
        "../native-frames.mjs",
        "../runtime.mjs",
        "../preview.mjs",
      ].map((f) => [f, digest(join(import.meta.dirname, f))]),
    ),
    protocol: digest(join(root, "protocol.md")),
    rows,
    blind,
  };
  write(join(root, "initial-score.json"), report(rows));
  write(join(root, "batch.json"), plan);
  console.log("batch", hash(JSON.stringify(plan)));
}
