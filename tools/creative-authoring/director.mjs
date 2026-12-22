// Optional consumer adapter for the Motion Graphics Director. It hands over one
// compiled clock and calls the Director's own commands. No review evidence is
// written, filled in or inferred here.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { CueError } from "./cue-window.mjs";
import { compileSpeech } from "./speech.mjs";

import { read, write } from "./runtime.mjs";

const fail = (code, message, details) => {
  throw new CueError(code, message, details);
};
const tool = (vault) => join(vault, "tools/motion-director/director.py");
function director(vault, ...args) {
  try {
    const out = execFileSync("python3", ["-B", tool(vault), ...args], {
      encoding: "utf8",
      stdio: "pipe",
    });
    return { code: 0, out: JSON.parse(out) };
  } catch (error) {
    if (typeof error.status !== "number") throw error;
    const text = (error.stderr || error.stdout || "").trim();
    let out = null;
    try {
      out = JSON.parse(text);
    } catch {
      out = { error: text.split("\n").at(-1) };
    }
    return { code: error.status, out };
  }
}
// The Director shows an event on the first frame at or after its time, and
// takes whole milliseconds. Find the offset that names our frame exactly.
export function directorOffset(ms, frame, fps) {
  if (Math.ceil((ms * fps) / 1000) === frame) return 0;
  return Math.floor((frame * 1000) / fps) - ms;
}

// `notes` supplies the author's own words per cue: visual, sound, role and any
// choreography. Missing words are an error, not something to invent.
export function directorPlan(spec, notes) {
  const plan = compileSpeech(spec);
  const limits = [];
  const toMs = (tick, name) => {
    const ms = (tick * 1000) / spec.ticksPerSecond;
    if (!Number.isInteger(ms))
      limits.push({ cue: name, limit: "onset is not a whole millisecond" });
    return Math.floor(ms);
  };
  const rows = [];
  for (const [i, cue] of plan.map.entries()) {
    const source = spec.cues.find((c) => c.id === cue.id),
      note = notes.cues?.[cue.id];
    if (!note?.visual || !note?.sound)
      fail(
        "missing-direction",
        `cue ${cue.id}: describe its visual and sound for the Director`,
        { cue: cue.id },
      );
    if (!/^[a-z][a-z0-9_-]*$/.test(cue.id))
      fail("invalid-id", `cue ${cue.id}: the Director needs a lowercase key`, {
        cue: cue.id,
      });
    const ms = toMs(source.edit[0], cue.id);
    const visual = directorOffset(ms, cue.peak, plan.fps);
    const [strike, ...others] = plan.sounds.filter((s) => s.cue === cue.id);
    // The Director takes one sound per cue. Name the ones it will not check.
    for (const { id, sample } of others)
      limits.push({
        cue: cue.id,
        limit: "the Director takes one sound per cue",
        sound: id,
        sample,
      });
    const wanted = strike?.sample ?? null;
    if ((note.sound === "none") !== (wanted === null))
      fail(
        "missing-direction",
        `cue ${cue.id}: sound is "none" only when the cue has no sfx`,
        { cue: cue.id },
      );
    const sound = wanted === null ? 0 : Math.round(wanted / 48) - ms;
    if (wanted !== null && (ms + sound) * 48 !== wanted)
      limits.push({
        cue: cue.id,
        limit: "sound sample is not on a millisecond",
        sample: wanted,
        nearest: (ms + sound) * 48,
      });
    const why = [
      source.visual?.why,
      visual &&
        (cue.event === "peak"
          ? "peak uses the nearest frame"
          : "authored visual offset"),
      sound && `sound follows the ${strike.bind} anchor`,
    ].filter(Boolean);
    rows.push({
      order: i,
      key: cue.id,
      ms,
      beat: source.text,
      visual: note.visual,
      sound: note.sound,
      ...(cue.speaker && { speaker: cue.speaker }),
      source: cue.sourceSpans,
      ...(note.role && { role: note.role }),
      ...(note.critical !== undefined && { critical: note.critical }),
      ...(visual && { visual_offset_ms: visual }),
      ...(sound && { sound_offset_ms: sound }),
      ...((visual || sound) && { why: why.join(". ") }),
      // Proposed exact fields. The Director carries them through unread.
      exact: {
        version: 1,
        event: cue.event,
        frame: cue.peak,
        speechSample: cue.speechSample,
        soundSample: wanted,
      },
      ...(note.choreography && {
        choreography: {
          motion_start: cue.start,
          impact: cue.peak,
          settled: cue.settle,
          exit: cue.holdUntil,
          ...note.choreography,
        },
      }),
    });
  }
  rows.sort((a, b) => a.ms - b.ms || a.order - b.order);
  for (const row of rows) delete row.order;
  for (const field of ["id", "intent", "benchmark", "width", "height"])
    if (!notes[field])
      fail("missing-direction", "Director plan needs " + field);
  return {
    limits,
    plan: {
      id: notes.id,
      intent: notes.intent,
      benchmark: notes.benchmark,
      width: notes.width,
      height: notes.height,
      fps: plan.fps,
      frames: plan.frames,
      audio: "speech",
      sample_rate: plan.sampleRate,
      cues: rows,
    },
  };
}
// Let the Director compile the plan and compare every frame and sample.
export function roundTrip(vault, plan) {
  const dir = mkdtempSync(join(tmpdir(), "director-"));
  try {
    const file = join(dir, "plan.json");
    write(file, plan);
    const { code, out } = director(vault, "compile", file);
    if (code) fail("director-rejected", out.error ?? JSON.stringify(out));
    const differences = plan.cues.flatMap(({ key, exact }) => {
      const cue = out.cues[key];
      return cue.frame === exact.frame && cue.sample === exact.soundSample
        ? []
        : [
            {
              cue: key,
              frame: [exact.frame, cue.frame],
              sample: [exact.soundSample, cue.sample],
            },
          ];
    });
    return { differences, warnings: out.warnings ?? [] };
  } finally {
    rmSync(dir, { recursive: true });
  }
}

// Evidence for one video says nothing about another. The jobs must be that
// video: same size and rate, and together its whole timeline.
function checkTimeline(plan, id, jobs) {
  const other = (message, details) =>
    fail(
      "other-evidence",
      "Director evidence is for another video: " + message,
      {
        ...details,
      },
    );
  if (plan.id !== id) other(`plan ${plan.id}, purpose ${id}`);
  for (const job of jobs) {
    const actual = [job.width, job.height, job.fps],
      expected = [plan.width, plan.height, plan.fps];
    if (actual.some((x, i) => x !== expected[i]))
      other(`job ${job.id} is ${actual}, the plan is ${expected}`, {
        job: job.id,
        actual,
        expected,
      });
  }
  let at = 0;
  for (const { first, frames } of [...jobs].sort((a, b) => a.first - b.first)) {
    if (first > at) break;
    at = Math.max(at, first + frames);
  }
  if (at !== plan.frames)
    other(`jobs cover frames [0, ${at}) of [0, ${plan.frames})`, {
      actual: [0, at],
      expected: [0, plan.frames],
    });
}

export const purposes = ["experiment", "fixture", "preview", "production"];
// Production work needs the Director's stage 5 gate, before the queue and again
// inside the worker. The returned chain hash becomes part of the fingerprint.
// `jobs` lists what the project will render: size, rate and timeline window.
export function purposeGate(vault, root, purpose, jobs) {
  assert.ok(purpose && typeof purpose === "object", "invalid purpose");
  if (!purposes.includes(purpose.kind))
    fail("invalid-purpose", "purpose must be " + purposes.join(", "));
  if (purpose.kind !== "production")
    return { kind: purpose.kind, review: "not reviewed" };
  for (const field of ["id", "plan", "stages"])
    if (typeof purpose[field] !== "string" || !purpose[field])
      fail("missing-evidence", "production work needs Director " + field);
  checkTimeline(read(resolve(root, purpose.plan)), purpose.id, jobs);
  const { code, out } = director(
    vault,
    "gate",
    resolve(root, purpose.plan),
    "--id",
    purpose.id,
    "--stages",
    resolve(root, purpose.stages),
    "--stage",
    "5",
  );
  if (code || out.decision !== "PASS")
    fail(
      "production-gate",
      `Director stage 5 is ${out.decision ?? "INVALID"}: ${[out.missing ?? out.error].flat().join(", ")}`,
      { decision: out.decision ?? "INVALID" },
    );
  // Passing the gate allows a master render. It is not acceptance.
  return {
    kind: "production",
    id: purpose.id,
    chain: out.sha256,
    review: "Director stages 1 to 5 recorded, export not reviewed",
  };
}
