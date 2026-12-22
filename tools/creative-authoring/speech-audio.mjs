// Check declared recordings and lay them on the edit clock. Samples are copied
// at 1x. Tracks are summed without gain, so declare levels in the sources.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { CueError } from "./cue-window.mjs";
import { probe } from "./preview.mjs";
import { digest, hash } from "./runtime.mjs";
import { checkSpeech } from "./speech.mjs";
import { frameSample, tickFrame, tickSample } from "./timing.mjs";

const decode = (file) =>
  execFileSync(
    "ffmpeg",
    ["-v", "error", "-xerror", "-nostdin", "-i", file, "-f", "s16le", "-"],
    { maxBuffer: 2 ** 30 },
  );
export function checkSources(spec, files) {
  checkSpeech(spec);
  const found = new Map();
  for (const s of spec.sources) {
    const stop = (code, message) => {
      throw new CueError(code, `source ${s.id}: ${message}`, { source: s.id });
    };
    if (!files[s.id]) stop("missing-source", "no file supplied");
    if (digest(files[s.id]) !== s.sha256)
      stop("stale-source", "the file does not match its SHA-256");
    const streams = probe(files[s.id]);
    const [a] = streams;
    if (
      streams.length !== 1 ||
      a.codec_name !== "pcm_s16le" ||
      a.sample_rate !== String(spec.sampleRate) ||
      ![1, 2].includes(a.channels)
    )
      stop("unsupported-audio", "expected mono or stereo PCM16 WAV at 48 kHz");
    const pcm = decode(files[s.id]);
    const samples = pcm.length / 2 / a.channels;
    if (tickSample(s.duration, spec.ticksPerSecond) > samples)
      stop("source-overrun", `declares more than its ${samples} samples`);
    found.set(s.id, { pcm, channels: a.channels, samples });
  }
  return found;
}
function wav(pcm, channels, rate) {
  const head = globalThis.Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(channels, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * channels * 2, 28);
  head.writeUInt16LE(channels * 2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36);
  head.writeUInt32LE(pcm.length, 40);
  return globalThis.Buffer.concat([head, pcm]);
}
// Write the complete edit, not an excerpt. Passages trim it by sample.
export function assembleSpeech(spec, files, output) {
  const sources = checkSources(spec, files);
  const at = (tick) => tickSample(tick, spec.ticksPerSecond);
  const channels = Math.max(...[...sources.values()].map((s) => s.channels));
  // The last picture frame may round past the edit. Cover it with silence.
  const total = Math.max(
    at(spec.duration),
    frameSample(
      tickFrame(spec.duration, spec.ticksPerSecond, spec.fps),
      spec.fps,
    ),
  );
  const mix = new Int32Array(total * channels);
  for (const cut of spec.editMap) {
    if (cut.silence) continue;
    const src = sources.get(cut.sourceId);
    const from = at(cut.source[0]),
      to = at(cut.edit[0]);
    const count = at(cut.edit[1]) - to;
    for (let i = 0; i < count; i++)
      for (let c = 0; c < channels; c++)
        mix[(to + i) * channels + c] += src.pcm.readInt16LE(
          2 * ((from + i) * src.channels + Math.min(c, src.channels - 1)),
        );
  }
  const pcm = globalThis.Buffer.alloc(mix.length * 2);
  let clipped = 0;
  for (let i = 0; i < mix.length; i++) {
    if (mix[i] > 32767 || mix[i] < -32768) clipped++;
    pcm.writeInt16LE(Math.max(-32768, Math.min(32767, mix[i])), i * 2);
  }
  assert.equal(clipped, 0, "summed speech clips. Lower the source levels");
  const file = wav(pcm, channels, spec.sampleRate);
  writeFileSync(output, file, { flag: "wx" });
  return { sha256: hash(file), samples: total, channels };
}
