#!/usr/bin/env node
// A small mixed-media project whose sampled pixels are known in advance.
//   node media-example.mjs make VAULT FOLDER, then bind.mjs and render.sh
//   node media-example.mjs verify FOLDER
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import console from "node:console";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { describeImage, describeSequence, describeVideo } from "./media.mjs";
import { load, write } from "./runtime.mjs";

const width = 320,
  height = 180,
  fps = 30,
  frames = 12;
const veil = [200, 100, 50, 128];
// The sequence shows file N on composition frame N + 1. Files start at 1.
const files = 8,
  enter = 2;
const level = (file) => 20 * file;
const luma = (frame) => 40 + 15 * frame;
const click = 6;

const [action, ...args] = process.argv.slice(2);
const ff = (list) =>
  execFileSync("ffmpeg", ["-v", "error", "-nostdin", ...list], {
    maxBuffer: 2 ** 28,
  });
const flags = (s) => s.split(" ");
const pattern = (filter) => ["-f", "lavfi", "-i", filter];

async function make(vault, folder) {
  const root = resolve(folder),
    at = (name) => join(root, name);
  const { motion: m } = await load(vault);
  for (const dir of ["", "mixed", "count"]) mkdirSync(at(dir));
  const [r, g, b, a] = veil;
  ff([
    ...pattern(
      `color=black:s=${width}x40,format=rgba,geq=r=${r}:g=${g}:b=${b}:a=${a}`,
    ),
    ...flags("-frames:v 1"),
    at("veil.png"),
  ]);
  ff([
    ...pattern(
      `color=black:s=40x40:r=${fps},format=rgb24,geq=r='20*(N+1)':g='20*(N+1)':b='20*(N+1)'`,
    ),
    ...flags(`-frames:v ${files} -start_number 1`),
    at("count/n_%04d.png"),
  ]);
  const tags =
    "color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv";
  ff([
    ...pattern(
      `color=black:s=80x40:r=${fps},format=yuv420p,geq=lum='40+15*N':cb=128:cr=128,setparams=${tags}`,
    ),
    ...flags(`-frames:v ${frames} -c:v libx264 -qp 0 -pix_fmt yuv420p`),
    at("clip.mp4"),
  ]);
  // One full-scale sample marks the start of a known frame.
  ff([
    ...pattern(
      `aevalsrc='if(eq(n,${(click * 48000) / fps}),0.9,0)':s=48000:d=${frames / fps}`,
    ),
    ...flags("-c:a pcm_s16le"),
    at("click.wav"),
  ]);
  const image = describeImage("veil", at("veil.png")),
    count = describeSequence("count", at("count/n_%04d.png"), {
      firstFrame: 1,
      frameCount: files,
      fps,
    }),
    clip = describeVideo("clip", at("clip.mp4"));
  const doc = m.comp(
    { id: "known-pixels", width, height, fps, frames, background: "#000000" },
    (c) => {
      c.add(m.image("strip", image, { size: [width, 40] }).at(0, 0));
      c.add(
        m
          .sequence("counter", count, {
            startFrame: enter,
            inPoint: enter,
            outPoint: enter + files,
          })
          .at(10, 60),
      );
      c.add(m.video("footage", clip).at(100, 60));
      // The first layer added is on top, so the backdrop comes last.
      c.add(
        m
          .solid("white", { size: [width / 2, height], color: "#FFFFFF" })
          .at(width / 2, 0),
      );
    },
  );
  write(at("mixed/composition.json"), doc);
  write(at("jobs.json"), [
    {
      id: "mixed",
      media: {
        veil: { alpha: "straight" },
        count: { alpha: "opaque" },
        clip: { alpha: "opaque" },
      },
      audio: { file: "click.wav", firstSample: 0 },
    },
  ]);
}

function verify(folder) {
  const job = join(resolve(folder), "mixed");
  const decode = (input) =>
    ff([...input, ...flags("-f rawvideo -pix_fmt rgb24 -")]);
  // The final MP4 is lossy and limited range, so it gets a wider margin.
  const sources = {
    frames: [decode(["-i", join(job, "frames/frame_%06d.png")]), 2],
    preview: [
      decode([
        "-i",
        join(job, "proof/preview.mp4"),
        ...flags("-vf scale=in_color_matrix=bt709:in_range=tv"),
      ]),
      6,
    ],
  };
  const [r, g, b, a] = veil;
  const over = (back) => [r, g, b].map((c) => (c * a + back * (255 - a)) / 255);
  const grey = (n) => [n, n, n];
  const report = {};
  for (const [name, [px, margin]] of Object.entries(sources)) {
    assert.equal(px.length, width * height * 3 * frames, name + " frame count");
    let worst = 0;
    for (let f = 0; f < frames; f++) {
      const file = f - enter + 1;
      const expected = [
        ["image over black", 80, 20, over(0)],
        ["image over white", 240, 20, over(255)],
        [
          "sequence",
          30,
          80,
          grey(file >= 1 && file <= files ? level(file) : 0),
        ],
        ["video", 130, 80, grey(((luma(f) - 16) * 255) / 219)],
        ["background", 30, 150, grey(0)],
      ];
      for (const [what, x, y, want] of expected) {
        const i = (f * width * height + y * width + x) * 3;
        const off = Math.max(...want.map((v, c) => Math.abs(v - px[i + c])));
        worst = Math.max(worst, off);
        assert.ok(
          off <= margin,
          `${name} ${what} at frame ${f}: ${[...px.subarray(i, i + 3)]}, expected ${want.map(Math.round)}`,
        );
      }
    }
    report[name] = { worst: Number(worst.toFixed(2)), margin };
  }
  const pcm = ff([
    "-i",
    join(job, "proof/preview.mp4"),
    ...flags("-map 0:a -ac 1 -f s16le -"),
  ]);
  let peak = 0;
  for (let i = 0; i < pcm.length / 2; i++)
    if (Math.abs(pcm.readInt16LE(i * 2)) > Math.abs(pcm.readInt16LE(peak * 2)))
      peak = i;
  report.clickSample = { found: peak, expected: (click * 48000) / fps };
  assert.ok(
    Math.abs(peak - report.clickSample.expected) <= 48,
    "click moved: " + JSON.stringify(report.clickSample),
  );
  console.log(JSON.stringify(report));
}

if (action === "make") await make(...args);
else if (action === "verify") verify(...args);
else {
  console.error("Usage: media-example.mjs make VAULT FOLDER | verify FOLDER");
  process.exitCode = 2;
}
