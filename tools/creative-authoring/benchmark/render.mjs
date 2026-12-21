import console from "node:console";
import assert from "node:assert/strict";
import {
  readFileSync,
  writeFileSync,
  existsSync,
  renameSync,
  mkdtempSync,
  mkdirSync,
  copyFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { read, write, load, digest, run, hash } from "../runtime.mjs";
import { checkFrames, renderFrames } from "../native-frames.mjs";
import { report } from "./score.mjs";

const [vault, folder, expected] = process.argv.slice(2);
const root = resolve(folder),
  plan = read(join(root, "batch.json"));
assert.equal(hash(JSON.stringify(plan)), expected, "stale batch");
assert.ok(process.env.RENDER_GUARD_YIELD_TOKEN, "shared guard required");
for (const [file, sum] of Object.entries(plan.tools))
  assert.equal(
    digest(join(import.meta.dirname, file)),
    sum,
    "stale tool " + file,
  );
const rt = await load(vault);
assert.deepEqual(plan.pin, rt.pin);
report(plan.rows);
const review = join(root, "review");
mkdirSync(review, { recursive: true });
const results = [],
  pictures = new Map(),
  audioHashes = new Map();
const ff = (...args) =>
  run("ffmpeg", "-nostdin", "-v", "error", "-xerror", ...args);
for (const row of plan.rows) {
  const { task, method, variant, code, composition, audio } = row;
  const id = task + method,
    dir = join(root, "private", id, variant);
  const file = join(dir, "composition.json"),
    sound = join(root, task + ".wav");
  assert.equal(digest(file), composition);
  if (audio) assert.equal(digest(sound), audio);
  const doc = read(file);
  for (const asset of doc.assets)
    assert.equal("sha256:" + digest(asset.path), asset.sha256);
  const start = Date.now();
  const fingerprint = hash(JSON.stringify([expected, composition, audio]));
  const reused = existsSync(join(dir, "frames"));
  renderFrames(rt, dir, id + " " + variant, fingerprint);
  checkFrames(dir, fingerprint, 135);
  const frames = read(join(dir, "frames/input.json")).files.map(([, h]) => h);
  const target = doc.layers.find((l) => l.id === "target");
  let changes = null;
  if (variant === "base") pictures.set(id, { frames, target });
  else {
    const base = pictures.get(id);
    const diff = frames.flatMap((h, i) => (h === base.frames[i] ? [] : [i]));
    assert.ok(
      diff.length &&
        diff[0] >= base.target.inPoint &&
        diff.at(-1) < (target.outPoint ?? 135),
      "edit outside target or invisible " + id,
    );
    changes = [diff[0], diff.at(-1), diff.length];
  }
  const proof = join(dir, "proof");
  if (!existsSync(proof)) {
    const temp = mkdtempSync(join(dir, "encode-")),
      movie = join(temp, "clip.mp4");
    ff(
      "-framerate",
      "30",
      "-i",
      join(dir, "frames/frame_%06d.png"),
      ...(audio ? ["-i", sound, "-c:a", "aac", "-b:a", "128k"] : ["-an"]),
      "-vf",
      "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
      "-colorspace",
      "bt709",
      "-color_primaries",
      "bt709",
      "-color_trc",
      "bt709",
      "-c:v",
      "libx264",
      "-threads",
      "2",
      "-crf",
      "15",
      "-movflags",
      "+faststart",
      movie,
    );
    const streams = JSON.parse(
      run("ffprobe", "-v", "error", "-show_streams", "-of", "json", movie),
    ).streams;
    assert.equal(streams.length, audio ? 2 : 1);
    assert.equal(streams[0].nb_frames, "135");
    assert.equal(streams[0].r_frame_rate, "30/1");
    assert.ok(
      streams.every(
        (s) => Math.abs(+s.duration - 4.5) < 0.001 && +s.start_time === 0,
      ),
    );
    ff("-i", movie, "-f", "null", "-");
    const decoded = audio
      ? ff(
          "-i",
          movie,
          "-map",
          "0:a",
          "-f",
          "hash",
          "-hash",
          "sha256",
          "-",
        ).trim()
      : null;
    write(join(temp, "receipt.json"), {
      fingerprint,
      sha256: digest(movie),
      decoded,
      elapsedMs: Date.now() - start,
      reused,
      changes,
    });
    renameSync(temp, proof);
  }
  const receipt = read(join(proof, "receipt.json")),
    movie = join(proof, "clip.mp4");
  assert.equal(receipt.fingerprint, fingerprint);
  assert.equal(digest(movie), receipt.sha256);
  if (!audioHashes.has(task)) audioHashes.set(task, receipt.decoded);
  assert.equal(receipt.decoded, audioHashes.get(task));
  const dest = join(review, code + "-" + variant + ".mp4");
  copyFileSync(movie, dest);
  assert.equal(digest(dest), receipt.sha256);
  results.push({ code, variant, ...receipt });
}
const template = readFileSync(join(import.meta.dirname, "review.html"), "utf8");
const page = template.replace(
  /\/\*ORDER\*\/\s*\[\]/,
  JSON.stringify(plan.blind),
);
assert.notEqual(page, template);
writeFileSync(join(review, "index.html"), page);
const complete = join(root, "complete.json");
if (existsSync(complete)) assert.deepEqual(read(complete), results);
else {
  const temp = join(mkdtempSync(join(root, "done-")), "receipt.json");
  write(temp, results);
  renameSync(temp, complete);
}
console.log("complete", digest(complete));
