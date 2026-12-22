// Turn a version 2 speech spec and original artwork into a runner project.
// The caller owns every visual decision. This file supplies clocks and checks.
import assert from "node:assert/strict";
import {
  constants,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { CueError } from "./cue-window.mjs";
import { probe } from "./preview.mjs";
import { layerRanges } from "./ranges.mjs";
import { digest, write } from "./runtime.mjs";
import { assembleSpeech } from "./speech-audio.mjs";
import { compileSpeech } from "./speech.mjs";

const copy = (text) => text.normalize("NFC").replace(/\s+/gu, "");
// The mix replaces the speech file in every job, so it must cover the project.
function copyMix(from, to, speech) {
  const [stream, ...rest] = probe(from);
  if (
    rest.length ||
    stream?.codec_name !== "pcm_s16le" ||
    stream.sample_rate !== "48000" ||
    Number(stream.duration_ts) < speech.samples
  )
    throw new CueError(
      "invalid-mix",
      `the mix must be one PCM16 WAV stream at 48 kHz with at least ${speech.samples} samples`,
    );
  copyFileSync(from, to, constants.COPYFILE_EXCL);
  return {
    sha256: digest(to),
    samples: Number(stream.duration_ts),
    channels: stream.channels,
  };
}

// `draw(plan)` returns a composition-1 document. Each spoken cue needs a layer
// with the cue ID on exactly its compiled local range. All other layers are free.
// `mix` is the finished sound for the whole project. A spec with sound effects
// or music needs one, because this file only joins the speech.
export function prepareSpeech({ folder, spec, files, draw, jobs, mix }) {
  const root = resolve(folder);
  const names = jobs ?? Object.keys(spec.passages ?? {});
  assert.ok(names.length, "declare at least one passage");
  const plans = names.map((name) => [name, compileSpeech(spec, name)]);
  const planned = [
    ...spec.cues.flatMap((c) => (c.sfx ?? []).map((s) => s.id)),
    ...(spec.music ?? []).map((m) => m.id),
  ];
  if (planned.length && !mix)
    throw new CueError(
      "missing-mix",
      `the spec declares ${planned.join(", ")}, but speech alone is assembled here. Supply the finished mix`,
      { sounds: planned },
    );
  // Build beside the target and move it into place only when everything holds.
  mkdirSync(dirname(root), { recursive: true });
  const stage = mkdtempSync(join(dirname(root), "." + basename(root) + "-"));
  try {
    const speech = assembleSpeech(spec, files, join(stage, "speech.wav"));
    const audio = mix ? copyMix(mix, join(stage, "mix.wav"), speech) : speech;
    const sound = mix ? "mix.wav" : "speech.wav";
    const drafts = plans.map(([name, plan]) => {
      const doc = draw(plan, name);
      assert.deepEqual(
        [doc.fps, doc.frameCount],
        [plan.fps, plan.frames],
        name + ": composition clock differs from the plan",
      );
      const layers = layerRanges(doc, plan.first);
      for (const cue of plan.map)
        assert.deepEqual(
          layers.find((l) => l.id === cue.layer)?.local,
          cue.local,
          `${name}: layer ${cue.layer} must cover [${cue.local})`,
        );
      mkdirSync(join(stage, name));
      write(join(stage, name, "composition.json"), doc);
      write(join(stage, name, "map.json"), plan);
      return {
        id: name,
        first: plan.first,
        audio: { file: sound, firstSample: plan.firstSample },
        cues: plan.map.map((cue) => {
          const { text } = doc.layers.find((l) => l.id === cue.layer);
          const spoken = spec.cues.find((c) => c.id === cue.id).text;
          // Compare with the spec. Only line breaks and spacing may differ.
          if (typeof text === "string" && copy(text) !== copy(spoken))
            throw new CueError(
              "changed-copy",
              `${name}: layer ${cue.layer} shows "${text}", the cue says "${spoken}"`,
              { cue: cue.id },
            );
          return {
            id: cue.id,
            layers: [cue.layer],
            local: cue.local,
            ...(typeof text === "string" && { text }),
          };
        }),
      };
    });
    write(join(stage, "spec.json"), spec);
    write(join(stage, "jobs.json"), drafts);
    renameSync(stage, root);
    return { root, audio, plans: Object.fromEntries(plans) };
  } catch (error) {
    rmSync(stage, { recursive: true, force: true });
    throw error;
  }
}
