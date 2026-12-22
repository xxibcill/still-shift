// Copy finished stages from an earlier version 2 folder into a new checked one
// when their dependency keys are identical. The earlier folder is only read.
import assert from "node:assert/strict";
import console from "node:console";
import {
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
} from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { checkFrames } from "./native-frames.mjs";
import { deliver, stageKeys, supports } from "./project.mjs";
import { read } from "./runtime.mjs";

function copy(from, to) {
  const stage = mkdtempSync(to + "-");
  mkdirSync(stage, { recursive: true });
  for (const name of readdirSync(from))
    copyFileSync(
      join(from, name),
      join(stage, name),
      constants.COPYFILE_FICLONE,
    );
  renameSync(stage, to);
}
export function reuse(earlier, target) {
  const load = (root) => {
    const map = read(join(root, "source-map.json"));
    assert.ok(
      supports(map.version, "stages"),
      "reuse needs version 2 projects",
    );
    return map;
  };
  const old = load(earlier),
    now = load(target);
  const report = {};
  for (const id of now.jobs) {
    report[id] = [];
    if (!old.jobs.includes(id)) continue;
    const a = stageKeys(old, old.tools, id),
      b = stageKeys(now, now.tools, id);
    const source = join(earlier, id),
      dest = join(target, id);
    for (const stage of ["frames", "proof"]) {
      if (a[stage] !== b[stage]) break;
      if (!existsSync(join(source, stage))) break;
      if (existsSync(join(dest, stage))) continue;
      // Verify every byte in the earlier folder before trusting it.
      if (stage === "frames")
        checkFrames(source, a.frames, old.maps[id].frames);
      else deliver(earlier, id, old.maps[id], a.proof, true);
      copy(join(source, stage), join(dest, stage));
      report[id].push(stage);
    }
  }
  return report;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(
    JSON.stringify(reuse(...process.argv.slice(2, 4).map((p) => resolve(p)))),
  );
