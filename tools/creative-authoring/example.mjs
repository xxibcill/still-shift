// Standalone runner fixtures. The caller owns the two short voice files.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { digest, load, run, write } from "./runtime.mjs";

const [vault, folder, question, reply] = process.argv.slice(2);
const root = resolve(folder);
const { motion: m, pin, fontAsset } = await load(vault);
const font = await fontAsset(
  "display",
  join(
    vault,
    "tools/editorial-titles-runtime/fonts/ibm-plex-sans-thai-bold.ttf",
  ),
  { weight: "700" },
);
mkdirSync(root, { recursive: true });
const audio = join(root, "voices.wav");
// Leave a quarter second of preroll in the source and trim it via the manifest.
run(
  "ffmpeg",
  "-v",
  "error",
  "-n",
  "-i",
  question,
  "-i",
  reply,
  "-filter_complex",
  "[0:a]aresample=48000,adelay=375:all=1[q];[1:a]aresample=48000,adelay=1250:all=1[a];[q][a]amix=inputs=2:normalize=0:duration=longest,apad=whole_len=108000",
  "-ac",
  "1",
  "-c:a",
  "pcm_s16le",
  audio,
);
const paper = "#FFF3DA",
  dark = "#132D3D",
  teal = "#86DED0",
  orange = "#FFAA68";
const jobs = [];
function add(id, first, fps, frames, draw, sound = null) {
  const dir = join(root, id);
  mkdirSync(dir);
  const cues = [],
    bounds = [];
  const doc = m.comp(
    {
      id,
      width: 960,
      height: 540,
      fps,
      frames,
      assets: [font],
      background: dark,
    },
    (c) => {
      function label(name, text, x, y, size, color, start, end = frames) {
        c.add(
          m
            .text(text, {
              id: name,
              fontAsset: "display",
              fontSize: size,
              locale: "en",
              color,
              inPoint: start,
              outPoint: end,
            })
            .at(x, y),
        );
        cues.push({ id: name, layers: [name], local: [start, end], text });
      }
      function block(name, x, y, w, h, color, start, travel = 0) {
        const layer = m
          .solid(name, { size: [w, h], color, inPoint: start })
          .at(x, y);
        if (travel)
          layer.transform({
            position: {
              keys: [
                { frame: start, value: [x - travel, y] },
                { frame: start + 6, value: [x, y] },
              ],
            },
          });
        c.add(layer);
        bounds.push({ layer: name, rect: [48, 24, 912, 516] });
      }
      draw(label, block);
    },
  );
  const path = join(dir, "composition.json");
  write(path, doc);
  jobs.push({
    id,
    first,
    fps,
    frames,
    format: frames === 1 ? "png" : "mp4",
    composition: digest(path),
    audio: sound,
    cues,
    bounds,
  });
}
add(
  "radio",
  72,
  24,
  48,
  (label, block) => {
    label("ask", "Ready?", 102, 74, 100, paper, 3);
    label("answer", "Almost.", 503, 273, 100, teal, 24);
    block("left", 104, 226, 330, 9, orange, 3, 48);
    block("right", 507, 426, 355, 9, teal, 24, 48);
  },
  { file: "voices.wav", sha256: digest(audio), firstSample: 12000 },
);
function solar(still) {
  return (label, block) => {
    const start = still ? 0 : 14;
    label("title", "Daily solar output", 72, 25, 54, paper, 0);
    label("east", "East", 72, 167, 42, paper, 0);
    label("west", "West", 72, 305, 42, paper, start);
    label("value-east", "8 kWh", 252, 166, 42, dark, 0);
    label("value-west", "12 kWh", 252, 304, 42, dark, start);
    block("morning", 224, 152, 416, 96, teal, 0);
    block("evening", 224, 290, 624, 96, orange, start);
    block("axis", 215, 132, 4, 276, paper, 0);
  };
}
add("solar", 0, 30, 60, solar(false));
add("poster", 0, 30, 1, solar(true));
assert.equal(jobs.length, 3);
write(join(root, "project.json"), { version: 1, pin, jobs });
