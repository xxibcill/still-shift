// Choose frames worth a look. Findings are candidates, not a quality verdict.
// Rules follow the knowledge base motion-spike experiment: an outlier frame
// differs from both neighbours while those neighbours match each other. Its
// rejected "3x the neighbours" ratio rule is deliberately absent.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import console from "node:console";
import { lstatSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { probe } from "./preview.mjs";

const pixel = 16,
  rows = 6,
  columns = 8;
const input = (source) => {
  if (!lstatSync(source).isDirectory()) return ["-i", source];
  const names = readdirSync(source)
    .filter((f) => /_\d+\.png$/.test(f))
    .sort();
  assert.ok(names.length, "no numbered PNG frames in " + source);
  const [, stem, digits] = names[0].match(/^(.*_)(\d+)\.png$/);
  return [
    "-start_number",
    String(Number(digits)),
    "-i",
    join(source, `${stem}%0${digits.length}d.png`),
  ];
};
const ff = (args, options = {}) =>
  execFileSync("ffmpeg", ["-v", "error", "-nostdin", ...args], {
    maxBuffer: 2 ** 31 - 1,
    ...options,
  });
function decode(source, width) {
  const dims = lstatSync(source).isDirectory()
    ? probe(
        join(
          source,
          readdirSync(source).find((f) => f.endsWith(".png")),
        ),
      )[0]
    : probe(source).find((s) => s.codec_type === "video");
  const height = Math.round((dims.height * width) / dims.width / 2) * 2;
  const raw = ff([
    ...input(source),
    "-fps_mode",
    "passthrough",
    "-vf",
    `scale=${width}:${height}:flags=area,format=rgb24`,
    ..."-f rawvideo -".split(" "),
  ]);
  const size = width * height * 3;
  return { raw, size, count: raw.length / size, width, height };
}
// Changed share of the whole picture and of each tile.
function change(clip, i, j) {
  const { raw, size, width, height } = clip;
  const tiles = new Float64Array(rows * columns);
  const w = Math.floor(width / columns),
    h = Math.floor(height / rows);
  let total = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 3,
        a = i * size + p,
        b = j * size + p;
      if (
        Math.abs(raw[a] - raw[b]) > pixel ||
        Math.abs(raw[a + 1] - raw[b + 1]) > pixel ||
        Math.abs(raw[a + 2] - raw[b + 2]) > pixel
      ) {
        total++;
        const r = Math.floor(y / h),
          c = Math.floor(x / w);
        if (r < rows && c < columns) tiles[r * columns + c]++;
      }
    }
  return {
    area: total / (width * height),
    tiles: tiles.map((n) => n / (w * h)),
  };
}
const returns = 0.35;
export function findOutliers(source, { width = 240, minArea = 0.002 } = {}) {
  const clip = decode(source, width);
  const step = [null];
  for (let i = 1; i < clip.count; i++) step.push(change(clip, i - 1, i));
  const cuts = [],
    flags = [];
  for (let i = 1; i < clip.count; i++) {
    const into = step[i];
    // Allow an outlier that lasts one or two frames.
    for (const length of [1, 2]) {
      const after = i + length;
      if (after >= clip.count) break;
      const out = step[after],
        back = change(clip, i - 1, after);
      const least = Math.min(into.area, out.area);
      if (least >= minArea && back.area <= returns * least) {
        flags.push({ rule: "bounce", frames: [i, after], area: least });
        break;
      }
      const tiles = [];
      for (let t = 0; t < into.tiles.length; t++) {
        const n = Math.min(into.tiles[t], out.tiles[t]);
        if (n >= 0.04 && back.tiles[t] <= returns * n) tiles.push(t);
      }
      if (tiles.length && back.area > returns * least) {
        flags.push({
          rule: "local-bounce",
          frames: [i, after],
          area: least,
          tiles: tiles.map((t) => [Math.floor(t / columns), t % columns]),
        });
        break;
      }
    }
    if (
      into.area >= 0.25 &&
      !flags.some((f) => f.frames[0] <= i && i <= f.frames[1])
    )
      cuts.push(i);
  }
  return {
    frames: clip.count,
    cuts,
    outliers: flags
      .map((f) => ({ ...f, area: Math.round(f.area * 1e4) / 1e4 }))
      .sort((a, b) => b.area - a.area),
    note: "Candidates for inspection. Impacts and deliberate flashes also match.",
  };
}
// Drop findings that the author already declared, such as an impact flash.
export function reviewFrames(
  found,
  { layout = [], cues = [], intended = [], limit = 6, most = Infinity } = {},
) {
  const expected = (f) =>
    intended.some(
      (x) => f.frames[0] >= x.frames[0] && f.frames[1] <= x.frames[1],
    );
  for (const x of intended)
    assert.ok(x.reason?.trim(), "an intended outlier needs a reason");
  const open = found.outliers.filter((f) => !expected(f));
  const pick = new Map();
  const add = (frame, why) => {
    if (frame < 0 || frame >= found.frames) return;
    pick.set(frame, [...(pick.get(frame) ?? []), why]);
  };
  // Outliers arrive largest first. Small moving parts often match the local
  // rule, so show the strongest and report how many were left out. `most` caps
  // the frames of a sheet, so the weakest outliers go first, not the latest.
  let shown = 0;
  for (const f of open.slice(0, limit)) {
    const around = [];
    for (let i = f.frames[0] - 1; i <= f.frames[1]; i++) around.push(i);
    const fresh = around.filter((i) => i < found.frames && !pick.has(i));
    if (pick.size + fresh.length > most) break;
    for (const i of around) add(i, f.rule);
    shown++;
  }
  for (const r of layout)
    if (r.status === "fail" || r.status === "unsupported")
      for (const i of r.inspect ?? []) add(i, "layout " + r.subject);
  for (const cue of cues)
    if (cue.peak !== null && cue.peak !== undefined)
      add(cue.peak - (cue.first ?? 0), "peak " + cue.id);
  return {
    accepted: found.outliers.filter(expected).length,
    open: open.length,
    notShown: open.length - shown,
    frames: [...pick]
      .sort((a, b) => a[0] - b[0])
      .map(([frame, why]) => ({ frame, why: [...new Set(why)] })),
  };
}
// One phone-width sheet of the chosen frames, in order, for a reviewer.
export function contactSheet(
  source,
  frames,
  output,
  { width = 360, across = 3 } = {},
) {
  assert.ok(frames.length, "nothing to show");
  const select = frames.map((f) => `eq(n\\,${f})`).join("+");
  ff([
    "-n",
    ...input(source),
    "-vf",
    `select=${select},scale=${width}:-2,tile=${across}x${Math.ceil(frames.length / across)}`,
    "-fps_mode",
    "passthrough",
    "-frames:v",
    "1",
    resolve(output),
  ]);
}

// Compare the gaps between words on one line of a still. The KT02 v001 defect
// kept every word inside the frame while one gap nearly closed. Only for
// scripts that separate words with spaces. Thai spacing needs a reader.
export function wordGaps(file, rect, words, { ratio = 0.7 } = {}) {
  if (/\p{Script=Thai}/u.test(words.join("")))
    return { status: "unsupported", reason: "Thai does not separate words" };
  const [left, top, right, bottom] = rect,
    width = right - left,
    height = bottom - top;
  const px = ff([
    "-i",
    file,
    "-vf",
    `crop=${width}:${height}:${left}:${top},format=gray`,
    ..."-frames:v 1 -f rawvideo -".split(" "),
  ]);
  const ground = px[0];
  const ink = Array.from({ length: width }, (_, x) => {
    for (let y = 0; y < height; y++)
      if (Math.abs(px[y * width + x] - ground) > 40) return true;
    return false;
  });
  const first = ink.indexOf(true),
    last = ink.lastIndexOf(true);
  const gaps = [];
  for (let x = first, start = -1; x <= last; x++) {
    if (!ink[x] && start < 0) start = x;
    if (ink[x] && start >= 0) {
      gaps.push({ at: left + start, width: x - start });
      start = -1;
    }
  }
  const widest = gaps
    .sort((a, b) => b.width - a.width)
    .slice(0, words.length - 1)
    .sort((a, b) => a.at - b.at);
  if (widest.length < words.length - 1)
    return { status: "fail", reason: "words touch", gaps: widest };
  const sizes = widest.map((g) => g.width);
  const even = Math.min(...sizes) / Math.max(...sizes);
  return {
    status: even >= ratio ? "pass" : "fail",
    evenness: Math.round(even * 100) / 100,
    gaps: widest,
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [source, sheet] = process.argv.slice(2);
  const found = findOutliers(resolve(source));
  const review = reviewFrames(found, { most: 12 });
  if (sheet && review.frames.length)
    contactSheet(
      resolve(source),
      review.frames.map((x) => x.frame),
      sheet,
    );
  console.log(JSON.stringify({ ...found, review }));
}
