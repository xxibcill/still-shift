import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import console from "node:console";
import { digest, hash, read, run } from "../runtime.mjs";
import { checkFrames } from "../native-frames.mjs";
import { validate } from "./validate.mjs";
import { report, variants } from "./score.mjs";

const root = resolve(process.argv[2]),
  at = (...p) => join(root, ...p);
const batch = read(at("batch.json")),
  receipts = read(at("complete.json")),
  record = read(join(import.meta.dirname, "record.json"));
const key = hash(JSON.stringify(batch));
assert.equal(key, record.render.fingerprint);
assert.equal(digest(at("complete.json")), record.verification.complete);
report(batch.rows);
assert.equal(receipts.length, 36);
assert.equal(new Set(batch.blind).size, 12);
const page = readFileSync(at("review/index.html"), "utf8");
assert.deepEqual(
  JSON.parse(page.match(/const order = (\[.*?\]);/)[1]),
  batch.blind,
);
const sounds = new Map(),
  timings = {},
  edits = [];
for (const code of batch.blind) {
  const rows = variants.map((v) =>
    batch.rows.find((r) => r.code === code && r.variant === v),
  );
  const { task, method, author, input, notes, audio } = rows[0];
  const dir = at("private", task + method);
  for (const [name, sum] of Object.entries({
    "trial.mjs": author,
    "task.json": input,
    "notes.json": notes,
  }))
    assert.equal(digest(join(dir, name)), sum);
  if (audio) assert.equal(digest(at(task + ".wav")), audio);
  const docs = variants.map((v) => read(join(dir, v, "composition.json")));
  validate(read(join(dir, "task.json")), docs);
  const files = [];
  for (const r of rows) {
    const { variant, composition } = r;
    const shot = join(dir, variant),
      file = at("review", code + "-" + variant + ".mp4");
    const receipt = receipts.find(
      (x) => x.code === code && x.variant === variant,
    );
    const fingerprint = hash(JSON.stringify([key, composition, audio]));
    assert.equal(receipt.fingerprint, fingerprint);
    assert.equal(digest(join(shot, "composition.json")), composition);
    checkFrames(shot, fingerprint, 135);
    files.push(read(join(shot, "frames/input.json")).files.map((x) => x[1]));
    assert.equal(digest(file), receipt.sha256);
    assert.equal(digest(join(shot, "proof/clip.mp4")), receipt.sha256);
    const { streams, frames } = JSON.parse(
      run(
        "ffprobe",
        "-v",
        "error",
        "-select_streams",
        "v",
        "-show_entries",
        "stream=width,height,r_frame_rate:frame=best_effort_timestamp_time",
        "-of",
        "json",
        file,
      ),
    );
    assert.deepEqual(streams, [
      { width: 960, height: 540, r_frame_rate: "30/1" },
    ]);
    assert.equal(frames.length, 135);
    frames.forEach((f, i) =>
      assert.ok(
        Math.abs(Number(f.best_effort_timestamp_time) - i / 30) < 0.000001,
      ),
    );
    const ff = (...args) =>
      run("ffmpeg", "-v", "error", "-xerror", "-i", file, ...args);
    ff("-f", "null", "-");
    const sound = audio
      ? ff("-map", "0:a", "-f", "hash", "-hash", "sha256", "-").trim()
      : null;
    if (!audio)
      assert.equal(
        run(
          "ffprobe",
          "-v",
          "error",
          "-select_streams",
          "a",
          "-show_entries",
          "stream=index",
          "-of",
          "csv=p=0",
          file,
        ),
        "",
      );
    assert.equal(receipt.decoded, sound);
    if (!sounds.has(task)) sounds.set(task, sound);
    assert.equal(sound, sounds.get(task));
    if (variant !== "base") {
      const diff = files
        .at(-1)
        .flatMap((h, i) => (files[0][i] === h ? [] : [i]));
      const target = docs[0].layers.find((l) => l.id === "target");
      assert.ok(
        diff.length &&
          diff[0] >= target.inPoint &&
          diff.at(-1) < (target.outPoint ?? 135),
      );
      assert.deepEqual(receipt.changes, [diff[0], diff.at(-1), diff.length]);
      edits.push(receipt.changes);
    }
    timings[variant] = (timings[variant] ?? 0) + receipt.elapsedMs;
  }
}
console.log(
  JSON.stringify(
    {
      clips: receipts.length,
      nativeFrames: 135 * receipts.length,
      edits: edits.length,
      timings,
      decoded: Object.fromEntries(sounds),
      complete: digest(at("complete.json")),
    },
    null,
    2,
  ),
);
