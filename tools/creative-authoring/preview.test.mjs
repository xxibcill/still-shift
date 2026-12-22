import test from "node:test";
import assert from "node:assert/strict";
import { checkStreams } from "./preview.mjs";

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
