// Bind once, before dispatch. Never refresh a stale project in place.
import assert from "node:assert/strict";
import { existsSync, lstatSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { inspectMedia } from "./media.mjs";
import { supports, versionFor } from "./project.mjs";
import { digest, hash, load, read, run, write } from "./runtime.mjs";

const [vault, folder] = process.argv.slice(2);
const root = resolve(folder);
for (const name of [
  "project.json",
  "source-map.json",
  "complete.json",
  "ready.json",
  "plan.json",
])
  assert.ok(!existsSync(join(root, name)), "use a fresh project folder");
const draft = read(join(root, "jobs.json"));
assert.ok(
  Array.isArray(draft) && draft.length,
  "jobs.json must contain a nonempty array",
);
const { pin, cli } = await load(vault);
// purpose.json is optional and separates fixtures from production work. Media
// or a stated purpose needs version 2, or a gate would be skipped in silence.
const purpose = join(root, "purpose.json");
const stated = existsSync(purpose);
const version = versionFor([
  ...(stated ? ["purpose"] : []),
  ...(draft.some((job) => Object.hasOwn(job, "media")) ? ["media"] : []),
]);
// Written only when every job holds, so a corrected draft can bind again.
const measurements = [];
const jobs = draft.map((job) => {
  const { id, audio = null } = job;
  assert.ok(
    typeof id === "string" && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(id),
    "invalid job ID",
  );
  const dir = join(root, id),
    path = join(dir, "composition.json");
  assert.ok(
    lstatSync(dir).isDirectory() && lstatSync(path).isFile(),
    "expected local composition",
  );
  assert.ok(
    !Object.hasOwn(job, "composition"),
    "remove precomputed hashes from jobs.json",
  );
  const doc = read(path);
  let measure;
  if (supports(version, "media")) {
    inspectMedia(doc, job.media ?? {}, dir, { deep: true });
    // Measure real ink once when a layout rule may need it.
    if (job.bounds?.length && doc.layers.some((l) => l.type === "text")) {
      const text = run(
        process.execPath,
        cli,
        ..."comp measure --font-coverage strict --input".split(" "),
        path,
      );
      measurements.push([join(dir, "measure.json"), text]);
      measure = hash(text);
    }
  }
  if (audio !== null) {
    assert.ok(
      typeof audio.file === "string" &&
        /^[a-zA-Z0-9_-]+\.wav$/.test(audio.file),
      "expected root WAV",
    );
    assert.ok(
      !Object.hasOwn(audio, "sha256"),
      "remove precomputed hashes from jobs.json",
    );
    const file = join(root, audio.file);
    assert.ok(lstatSync(file).isFile(), "expected local audio");
    audio.sha256 = digest(file);
  }
  return {
    first: 0,
    frames: doc.frameCount,
    fps: doc.fps,
    format: doc.frameCount === 1 ? "png" : "mp4",
    cues: [],
    ...job,
    audio,
    composition: digest(path),
    ...(measure && { measure }),
  };
});
for (const [file, text] of measurements)
  writeFileSync(file, text, { flag: "wx" });
write(join(root, "project.json"), {
  version,
  pin,
  ...(stated && { purpose: read(purpose) }),
  jobs,
});
