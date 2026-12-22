// Turn a version 2 speech spec and original artwork into a runner project.
// The caller owns every visual decision. This file supplies clocks and checks.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { layerRanges } from "./ranges.mjs";
import { write } from "./runtime.mjs";
import { assembleSpeech } from "./speech-audio.mjs";
import { compileSpeech } from "./speech.mjs";

// `draw(plan)` returns a composition-1 document. Each spoken cue needs a layer
// with the cue ID on exactly its compiled local range. All other layers are free.
export function prepareSpeech({ folder, spec, files, draw, jobs }) {
  const root = resolve(folder);
  const names = jobs ?? Object.keys(spec.passages ?? {});
  assert.ok(names.length, "declare at least one passage");
  const plans = names.map((name) => [name, compileSpeech(spec, name)]);
  // Build beside the target and move it into place only when everything holds.
  mkdirSync(dirname(root), { recursive: true });
  const stage = mkdtempSync(join(dirname(root), "." + basename(root) + "-"));
  try {
    const audio = assembleSpeech(spec, files, join(stage, "speech.wav"));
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
        audio: { file: "speech.wav", firstSample: plan.firstSample },
        cues: plan.map.map((cue) => {
          const text = doc.layers.find((l) => l.id === cue.layer).text;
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
