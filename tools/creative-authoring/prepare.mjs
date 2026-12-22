import console from "node:console";
import process from "node:process";
import { join, resolve } from "node:path";
import { mkdirSync } from "node:fs";
import { load, write } from "./runtime.mjs";
import { picture } from "./picture.mjs";
import { passages, blue } from "./passages.mjs";
import { compile, patch, revision } from "./compiler.mjs";
import assert from "node:assert/strict";
const [vault, root] = process.argv.slice(2);
const rt = await load(vault),
  { loop, turn, step } = passages;
const edit = (d) => patch(loop, revision(loop), "stress-2", d);
const jobs = {
  loop,
  turn,
  step,
  color: edit({ color: blue }),
  timing: edit({ offset: 3 }),
};
// Reject every invalid passage before the first durable write.
Object.values(jobs).forEach(compile);
let base;
for (const [id, spec] of Object.entries(jobs)) {
  const dir = resolve(root, id);
  mkdirSync(dir, { recursive: true });
  write(join(dir, "spec.json"), spec);
  const { comp, plan } = await picture(
    rt,
    join(vault, "tools/editorial-titles-runtime/fonts"),
    dir,
    ["timing", "color"].includes(id) ? "loop" : id,
    spec,
  );
  if (id === "loop") base = comp;
  if (["color", "timing"].includes(id)) {
    const other = (c) => c.layers.filter((l) => l.id !== "stress-2");
    assert.deepEqual(other(comp), other(base));
  }
  console.log(id, plan.frames, plan.map.find((q) => q.sfxEndSample)?.evaluated);
}
write(join(root, "ready.json"), { pin: rt.pin, jobs: Object.keys(jobs) });
