import { layerRanges } from "./ranges.mjs";
import { projectInputs, supports } from "./project.mjs";
import assert from "node:assert/strict";
import { join, dirname } from "node:path";
import process from "node:process";
import { existsSync, readdirSync } from "node:fs";
import { digest, read, run } from "./runtime.mjs";
import { revision } from "./patch.mjs";
import { checkChart } from "./comparison/checks.mjs";
import { sample, beats, validateChart, frames } from "./comparison/model.mjs";

export function sourceMap(doc, plan) {
  const first = plan?.first ?? 0;
  const layers = layerRanges(doc, first);
  const cues = plan
    ? plan.map.map((c) => {
        const layer = layers.find((l) => l.id === c.layer);
        assert.deepEqual(layer?.local, c.local, "stale span " + c.id);
        return {
          id: c.id,
          layers: [c.layer],
          wordIds: c.wordIds,
          sourceSpans: c.sourceSpans,
          peak: c.peak,
          ...(c.carryIn && { carryIn: true, sourcePeak: c.sourcePeak }),
          speaker: c.speaker,
        };
      })
    : Object.entries({
        before: ["left", "from", "before-bar"],
        after: ["right", "to", "after-bar"],
        bracket: [
          "bracket",
          "start-cap",
          ...Array.from({ length: 9 }, (_, i) => "guide-" + i),
        ],
        answer: ["difference", "end-cap"],
      }).map(([id, ids]) => {
        for (const name of ids)
          assert.equal(
            layers.find((l) => l.id === name)?.local[0],
            doc.frameCount === 1 ? 0 : beats[id],
            "stale span " + name,
          );
        return { id, layers: ids };
      });
  return { first, frames: doc.frameCount, fps: doc.fps, cues, layers };
}

export function inputs(root, pin, renderer) {
  if (existsSync(join(root, "project.json"))) {
    assert.ok(
      !["ready.json", "plan.json"].some((f) => existsSync(join(root, f))),
      "ambiguous project",
    );
    return projectInputs(root, pin, renderer);
  }
  const files = {},
    maps = {};
  function bind(name, expected) {
    const actual = digest(join(root, name));
    assert.equal(actual, expected, "stale input " + name);
    files[name] = actual;
  }
  const json = (name, expected) => {
    if (expected === undefined) files[name] = digest(join(root, name));
    else bind(name, expected);
    return read(join(root, name));
  };
  const chart = existsSync(join(root, "plan.json"));
  assert.notEqual(
    chart,
    existsSync(join(root, "ready.json")),
    "expected one pilot",
  );
  const plan = json(chart ? "plan.json" : "bindings.json");
  assert.deepEqual(plan.pin, pin, "stale pin");
  const jobs = chart
    ? ["control", "comparison"]
    : ["loop", "turn", "step", "color", "timing"];
  if (chart) {
    assert.deepEqual(plan.beats, beats);
    assert.deepEqual(plan.sample, sample);
    validateChart(plan.sample, plan.model);
    assert.equal(revision(plan.theme), plan.revision, "stale chart revision");
  } else {
    assert.deepEqual(json("ready.json"), { pin, jobs });
    assert.deepEqual(json("audio.json"), plan.audio);
    for (const mix of ["loop", "timing"])
      bind(mix + ".f32", plan.audio.receipts[mix].sha256);
    bind("step.wav", plan.audio.radio);
  }
  for (const id of jobs) {
    const meta = plan.layouts?.[id];
    const expected = chart ? plan.jobs[id] : meta.composition;
    assert.ok(expected, "missing binding " + id);
    const doc = json(id + "/composition.json", expected);
    assert.equal(doc.fps, 30);
    if (!chart) assert.ok(meta.map, "missing map hash " + id);
    for (const asset of doc.assets) {
      assert.equal(asset.type, "font");
      assert.equal(
        "sha256:" + digest(asset.path),
        asset.sha256,
        "stale font " + asset.id,
      );
    }
    if (chart) {
      checkChart(doc, id === "control");
      assert.equal(doc.frameCount, id === "control" ? 1 : frames);
      assert.equal(
        doc.layers.find((l) => l.id === "difference").color,
        plan.theme.cues[0].color,
      );
    } else {
      assert.equal(doc.frameCount, meta.frames);
      assert.equal(
        revision(json(id + "/spec.json")),
        meta.revision,
        "stale spec " + id,
      );
    }
    maps[id] = sourceMap(doc, chart ? null : json(id + "/map.json", meta.map));
  }
  return { kind: chart ? "comparison" : "passage", jobs, files, maps };
}

// Legacy adapters retain their pilot-specific cross-shot checks.
export function deliveryPlan(spec) {
  if (spec.kind === "project") return { outputs: spec.outputs };
  if (spec.kind === "comparison")
    return {
      script: "comparison/render.mjs",
      outputs: ["control.png", "comparison.mp4", "rendered.json"],
    };
  return {
    script: "verify.mjs",
    outputs: [
      "verified.json",
      "review.html",
      ...spec.jobs.flatMap((id) =>
        ["mobile.png", "preview.mp4", "verified.json"].map(
          (f) => id + "/proof/" + f,
        ),
      ),
    ],
  };
}

export function toolchain(rt, kind, version) {
  const dir = dirname(rt.cli);
  const files = [
    "manifest.mjs",
    "runner.mjs",
    "dispatch.py",
    "patch.mjs",
    "runtime.mjs",
    "native-frames.mjs",
    "ranges.mjs",
  ];
  if (kind !== "passage") files.push("preview.mjs");
  if (kind === "project")
    files.push(
      "project.mjs",
      "timing.mjs",
      "media.mjs",
      "bounds.mjs",
      "director.mjs",
      "cue-window.mjs",
    );
  else {
    files.push("comparison/model.mjs", "comparison/checks.mjs");
    if (kind === "comparison") files.push("comparison/render.mjs");
    else
      files.push(
        "verify.mjs",
        "checks.mjs",
        "clearance.mjs",
        "compiler.mjs",
        "cue-window.mjs",
        "edit-map.mjs",
        "passages.mjs",
        "speech.mjs",
        "timing.mjs",
        "review.html",
      );
  }
  const pkg = join(dir, "node_modules/still-shift");
  const installed = ["bin", "tools", "packages"].flatMap((folder) =>
    readdirSync(join(pkg, folder), { recursive: true })
      .filter((f) => /\.[cm]?js$/.test(f))
      .sort()
      .map((f) => [folder + "/" + f, digest(join(pkg, folder, f))]),
  );
  const base = {
    pin: rt.pin,
    backend: "canvas2d",
    node: process.version,
    ffmpeg: run("ffmpeg", "-version").split("\n")[0],
    ffprobe: run("ffprobe", "-version").split("\n")[0],
    runner: revision(
      files.map((f) => [f, digest(join(import.meta.dirname, f))]),
    ),
    runtime: revision([
      digest(rt.cli),
      digest(join(dir, "package-lock.json")),
      digest(join(pkg, "package.json")),
      installed,
    ]),
  };
  if (!supports(version, "stages")) return base;
  const { backend, node, ffmpeg, ffprobe, runtime } = base;
  const local = (f) => digest(join(import.meta.dirname, f));
  return {
    ...base,
    // FFmpeg also decodes source media for the renderer.
    picture: revision([
      backend,
      node,
      ffmpeg,
      runtime,
      local("native-frames.mjs"),
    ]),
    delivery: revision([node, ffmpeg, ffprobe, local("preview.mjs")]),
  };
}
