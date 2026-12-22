// Read the archived 16-cell muxes without changing or regenerating the study.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import assert from "node:assert/strict";
import { read, digest } from "../runtime.mjs";
import { tickFrame, frameSample } from "../timing.mjs";

function decode(file, args) {
  return execFileSync(
    "ffmpeg",
    ["-v", "error", "-xerror", "-i", file, ...args, "-"],
    { maxBuffer: 16 * 1024 * 1024 },
  );
}
function onsets(file) {
  const pcm = decode(file, ["-vn", "-ac", "1", "-ar", "48000", "-f", "f32le"]);
  const result = [];
  let last = -48000;
  for (let i = 0; i < pcm.length / 4; i++) {
    if (Math.abs(pcm.readFloatLE(i * 4)) <= 0.2) continue;
    if (i - last > 2400) result.push(i);
    last = i;
  }
  assert.equal(result.length, 16);
  return result;
}
export function checkClicks(mg) {
  const root = join(mg, "experiments/2026-10-23-cue-sheet-sync");
  const { events, timebase } = read(join(root, "cues.json"));
  const { cells } = read(join(root, "fixture/layout.json"));
  assert.equal(events.length, 16);
  const results = [];
  for (const fps of [24, 30, 60]) {
    const mux = (policy) =>
      join(root, "output", `mux-${policy}-${fps}fps-pcm.mov`);
    const file = mux("grid");
    const video = decode(file, [
      "-an",
      "-vf",
      "scale=64:36:flags=area,format=gray",
      "-f",
      "rawvideo",
    ]);
    const count = video.length / (64 * 36);
    assert.equal(count, 60 * fps);
    const grid = onsets(file),
      seconds = onsets(mux("seconds"));
    const errors = events.map(({ name, tick }, i) => {
      const [x, y, w, h] = cells[name];
      const center =
        Math.floor((y + h / 2) / 10) * 64 + Math.floor((x + w / 2) / 10);
      const signal = Array.from(
        { length: count },
        (_, n) => video[n * 64 * 36 + center],
      );
      const peak = Math.max(...signal);
      assert.ok(peak - signal[0] > 40, name);
      const onset = signal.findIndex((v) => v > (peak + signal[0]) / 2);
      assert.equal(
        onset,
        tickFrame(tick, timebase.ticks_per_second, fps),
        name,
      );
      const sample = frameSample(onset, fps);
      assert.equal(grid[i], sample, name);
      return seconds[i] - sample;
    });
    assert.ok(
      errors.some((e) => e !== 0),
      "negative timing fixture did not drift",
    );
    results.push({
      fps,
      gridHash: digest(file),
      matched: events.length,
      offGrid: errors.filter(Boolean).length,
      worstSamples: Math.max(...errors.map(Math.abs)),
    });
  }
  return results;
}
