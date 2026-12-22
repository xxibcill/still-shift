import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkStreams, jobSound } from "./preview.mjs";

test("all preview adapters enforce video and audio clocks", () => {
  const video = {
    codec_name: "h264",
    nb_frames: "30",
    r_frame_rate: "30/1",
    start_time: "0",
    duration: "1",
  };
  const audio = {
    codec_name: "aac",
    sample_rate: "48000",
    start_time: "0",
    duration: "1",
  };
  const silent = { frames: 30, fps: 30 },
    voiced = { ...silent, audio: true };
  checkStreams([video], silent);
  checkStreams([video, audio], voiced);
  assert.throws(() => checkStreams([video, audio], silent));
  assert.throws(() => checkStreams([video], voiced));
  for (const delta of [{ start_time: "0.1" }, { duration: "0.8" }]) {
    assert.throws(
      () => checkStreams([{ ...video, ...delta }], silent),
      /clock/,
    );
    assert.throws(
      () => checkStreams([video, { ...audio, ...delta }], voiced),
      /clock/,
    );
  }
  for (const delta of [
    { r_frame_rate: "24/1" },
    { nb_frames: "29" },
    { codec_name: "vp9" },
  ])
    assert.throws(() => checkStreams([{ ...video, ...delta }], silent));
  assert.throws(() =>
    checkStreams([video, { ...audio, sample_rate: "44100" }], voiced),
  );
});

test("a job's sound window is exact and defined beside the encoder", () => {
  const { filter } = jobSound("mix.wav", 1600, 4800);
  const pcm = execFileSync("ffmpeg", [
    ..."-v error -f lavfi -i aevalsrc=n/48000:s=48000:d=1 -af".split(" "),
    filter,
    ..."-f f64le -c:a pcm_f64le -".split(" "),
  ]);
  assert.equal(pcm.length / 8, 4800);
  assert.equal(Math.round(pcm.readDoubleLE(0) * 48000), 1600);
  // The delivery key hashes preview.mjs alone, so no setting may move away.
  const project = readFileSync(
    join(import.meta.dirname, "project.mjs"),
    "utf8",
  );
  assert.ok(!/bitrate|atrim|"-(vf|af|crf)"/.test(project));
});
