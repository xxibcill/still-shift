// General speech-to-picture compiler. Every clock, source and cut comes from
// the spec. This file knows no project, language, font or layout.
import assert from "node:assert/strict";
import { CueError, checkIds, clock, cueWindow } from "./cue-window.mjs";
import { checkEditMap, range, spans, speechSpans } from "./edit-map.mjs";
import { applyPatch, color, revision } from "./patch.mjs";
import {
  fpsRates,
  frameSample,
  tickFrame,
  tickSample,
  visualEvents,
  visualFrame,
} from "./timing.mjs";

const fail = (code, message, details) => {
  throw new CueError(code, message, details);
};
function fields(value, required, optional, name) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    fail("invalid-field", name + " must be an object");
  for (const key of required)
    if (value[key] === undefined)
      fail("missing-field", `${name} needs ${key}`, { field: key });
  for (const key of Object.keys(value))
    if (!required.includes(key) && !optional.includes(key))
      fail("unknown-field", `${name} has unknown field ${key}`, { field: key });
}
const list = (value, name) =>
  Array.isArray(value)
    ? value
    : fail("invalid-field", name + " must be a list");
function locale(value, name) {
  try {
    assert.equal(typeof value, "string");
    return new Intl.Locale(value).toString();
  } catch {
    fail("invalid-locale", `${name}: invalid locale ${value}`);
  }
}
const squash = (text) => text.replace(/\s+/gu, "");
// Text parts may only break between grapheme clusters. This keeps Thai vowels
// and tone marks attached whatever the locale label says.
function checkParts(cue, parts) {
  if (squash(parts.join("")) !== squash(cue.text))
    fail("changed-text", `cue ${cue.id}: parts do not spell its text`, {
      cue: cue.id,
    });
  const text = squash(cue.text);
  const breaks = new Set([text.length]);
  for (const s of new Intl.Segmenter("und", {
    granularity: "grapheme",
  }).segment(text))
    breaks.add(s.index);
  let at = 0;
  for (const part of parts) {
    at += squash(part).length;
    if (!squash(part) || !breaks.has(at))
      fail("split-cluster", `cue ${cue.id}: "${part}" splits a character`, {
        cue: cue.id,
      });
  }
}

export function checkSpeech(spec) {
  fields(
    spec,
    [
      "version",
      "ticksPerSecond",
      "fps",
      "sampleRate",
      "locale",
      "visualEvent",
      "sources",
      "editMap",
      "duration",
      "cues",
    ],
    ["speakers", "passages", "buses", "music", "pauses"],
    "speech spec",
  );
  if (spec.version !== 2) fail("unsupported-version", "expected version 2");
  const { ticksPerSecond: rate, fps, sampleRate } = spec;
  if (!fpsRates.includes(fps))
    fail("unsupported-clock", `fps ${fps} is not one of ${fpsRates}`, {
      field: "fps",
    });
  if (sampleRate !== 48000)
    fail("unsupported-clock", `sample rate ${sampleRate} is not 48000`, {
      field: "sampleRate",
    });
  if (!Number.isSafeInteger(rate) || rate <= 0 || sampleRate % rate)
    fail(
      "unsupported-clock",
      `ticksPerSecond ${rate} must divide ${sampleRate} exactly`,
      { field: "ticksPerSecond" },
    );
  if (!visualEvents.includes(spec.visualEvent))
    fail("invalid-event", "visualEvent must be " + visualEvents.join(" or "));
  locale(spec.locale, "spec");
  clock(spec.duration, "duration", {}, 1);

  const sources = new Map();
  for (const s of list(spec.sources, "sources")) {
    fields(s, ["id", "sha256", "duration"], [], "source");
    if (typeof s.id !== "string" || !s.id || sources.has(s.id))
      fail("invalid-id", "missing or duplicate source " + s.id);
    if (!/^[a-f\d]{64}$/.test(s.sha256))
      fail("invalid-hash", `source ${s.id} needs a SHA-256`);
    clock(s.duration, s.id + ".duration", {}, 1);
    sources.set(s.id, s);
  }
  for (const s of list(spec.editMap, "editMap"))
    fields(
      s,
      ["id", "edit"],
      ["sourceId", "source", "silence", "track"],
      "segment",
    );
  const ends = checkEditMap(spec.editMap, sources, spec.duration);
  for (const [track, end] of ends)
    if (end > spec.duration)
      fail("edit-map-overrun", `track ${track} ends after the project`, {
        actual: end,
        allowed: [0, spec.duration],
      });

  const cues = list(spec.cues, "cues"),
    words = new Set(),
    sounds = new Set();
  checkIds(cues);
  for (const c of cues) {
    const at = { cue: c.id };
    fields(
      c,
      ["id", "text", "edit"],
      [
        "speaker",
        "track",
        "locale",
        "words",
        "parts",
        "visual",
        "sfx",
        "color",
        "art",
      ],
      "cue " + c.id,
    );
    if (typeof c.text !== "string" || !c.text.trim())
      fail("invalid-text", `cue ${c.id} has no text`, at);
    if (c.text !== c.text.normalize("NFC"))
      fail("invalid-text", `cue ${c.id}: store text as NFC`, at);
    if (c.locale !== undefined) locale(c.locale, "cue " + c.id);
    if (c.color !== undefined && !color(c.color))
      fail("invalid-color", `cue ${c.id}: expected #RRGGBB`, at);
    range(c.edit, c.id + ".edit", at);
    if (c.edit[1] > spec.duration)
      fail("cue-outside-project", `cue ${c.id} ends after the project`, {
        ...at,
        actual: c.edit,
        allowed: [0, spec.duration],
      });
    speechSpans(spec.editMap, c.edit, c.track, c.id);
    if (spec.speakers && !spec.speakers.includes(c.speaker))
      fail("unknown-speaker", `cue ${c.id}: speaker ${c.speaker}`, at);
    if (c.words && c.parts)
      fail("invalid-field", `cue ${c.id}: use timed words or parts`, at);
    if (c.parts) checkParts(c, list(c.parts, c.id + ".parts"));
    if (c.words) {
      let previous = c.edit[0];
      for (const w of list(c.words, c.id + ".words")) {
        fields(w, ["id", "text", "edit"], [], "word");
        if (typeof w.id !== "string" || !w.id || words.has(w.id))
          fail("invalid-id", `cue ${c.id}: duplicate word ${w.id}`, at);
        words.add(w.id);
        range(w.edit, w.id + ".edit", at);
        if (w.edit[0] < previous || w.edit[1] > c.edit[1])
          fail(
            "word-outside-cue",
            `cue ${c.id}: word ${w.id} is unordered or outside [${c.edit}]`,
            at,
          );
        previous = w.edit[1];
      }
      checkParts(
        c,
        c.words.map((w) => w.text),
      );
    }
    if (c.visual)
      fields(
        c.visual,
        [],
        ["event", "offset", "pre", "settle", "why"],
        c.id + ".visual",
      );
    for (const s of list(c.sfx ?? [], c.id + ".sfx")) {
      fields(s, ["id", "bind", "samples", "hit"], ["offset"], "sfx");
      if (typeof s.id !== "string" || !s.id || sounds.has(s.id))
        fail("invalid-id", `cue ${c.id}: duplicate sound ${s.id}`, at);
      sounds.add(s.id);
      if (!["speech", "visual"].includes(s.bind))
        fail("invalid-field", `${s.id}: bind to speech or visual`, at);
      clock(s.samples, s.id + ".samples", at, 1);
      clock(s.hit, s.id + ".hit", at);
      clock(s.offset ?? 0, s.id + ".offset", at, -Infinity);
      if (s.hit > s.samples)
        fail("invalid-field", `${s.id}: hit is after the sound ends`, at);
    }
  }
  const buses = spec.buses ?? {};
  for (const m of list(spec.music ?? [], "music")) {
    fields(m, ["id", "bus", "drop", "resume"], [], "music");
    if (buses[m.bus] !== "music")
      fail(
        "protected-bus",
        `music ${m.id}: ${m.bus} is not a declared music bus. Speech and source audio never drop`,
      );
    range([m.drop, m.resume], m.id);
    if (m.resume > spec.duration)
      fail("cue-outside-project", m.id + " ends after the project");
  }
  for (const p of list(spec.pauses ?? [], "pauses")) {
    fields(p, ["id", "edit"], [], "pause");
    range(p.edit, p.id);
    const spoken = cues.find(
      (c) => c.edit[0] < p.edit[1] && c.edit[1] > p.edit[0],
    );
    if (spoken || p.edit[1] > spec.duration)
      fail(
        "invalid-pause",
        `pause ${p.id} ${spoken ? "overlaps cue " + spoken.id : "ends after the project"}`,
        spoken && { cue: spoken.id },
      );
  }
  for (const group of [spec.music ?? [], spec.pauses ?? []])
    if (new Set(group.map((x) => x.id)).size !== group.length)
      fail("invalid-id", "duplicate event");
  for (const [id, window] of Object.entries(spec.passages ?? {})) {
    range(window, "passage " + id);
    if (window[1] > spec.duration)
      fail("cue-outside-project", `passage ${id} ends after the project`);
  }
}

// Compile the whole project, or one named passage as a window on it. Cues keep
// full-project provenance. `local` ranges are clipped to the passage.
export function compileSpeech(spec, passage) {
  checkSpeech(spec);
  const { ticksPerSecond: rate, fps } = spec;
  const frame = (tick) => tickFrame(tick, rate, fps),
    sample = (tick) => tickSample(tick, rate);
  if (passage !== undefined && !Object.hasOwn(spec.passages ?? {}, passage))
    fail("unknown-passage", "unknown passage " + passage);
  const total = frame(spec.duration);
  const whole = [0, spec.duration];
  const window = passage === undefined ? whole : spec.passages[passage];
  const [first, last] = window.map(frame);
  if (first >= last) fail("empty-passage", "passage has no complete frame");
  const bounds = [frameSample(first, fps), frameSample(last, fps)];
  const clip = ([a, b], [lo, hi]) => [
    Math.max(a, lo) - lo,
    Math.min(b, hi) - lo,
  ];
  const meets = ([a, b], [lo, hi]) => a < hi && b > lo;
  const map = [],
    sounds = [];
  for (const c of spec.cues) {
    const v = c.visual ?? {},
      event = v.event ?? spec.visualEvent;
    if (!visualEvents.includes(event))
      fail("invalid-event", `cue ${c.id}: ${event}`, { cue: c.id });
    if (event === "first-readable" && ((v.pre ?? 0) > 0 || (v.offset ?? 0) < 0))
      fail(
        "early-reveal",
        `cue ${c.id}: first-readable text cannot appear before its voice. Remove pre or a negative offset`,
        { cue: c.id },
      );
    const place = {
      cue: c.id,
      onset: visualFrame(c.edit[0], rate, fps, event),
      end: frame(c.edit[1]),
      offset: v.offset,
      pre: v.pre,
      settle: v.settle,
    };
    // Each cue must be valid in the project before any excerpt is considered.
    const full = cueWindow({ ...place, first: 0, last: total });
    const speech = sample(c.edit[0]);
    // Words move with their cue. One that lands after the cue would never show.
    const words = c.words?.map((x) => {
      const at = visualFrame(x.edit[0], rate, fps, event) + (v.offset ?? 0);
      if (at >= full.stop)
        fail(
          "word-outside-cue",
          `cue ${c.id}: word ${x.id} lands on frame ${at}, after the cue ends at ${full.stop}`,
          {
            cue: c.id,
            word: x.id,
            actual: at,
            allowed: [full.peak, full.stop],
          },
        );
      return {
        id: x.id,
        text: x.text,
        samples: x.edit.map(sample),
        frame: at,
      };
    });
    for (const s of c.sfx ?? []) {
      const anchor = s.bind === "speech" ? speech : frameSample(full.peak, fps);
      const start = anchor + (s.offset ?? 0) - s.hit,
        span = [start, start + s.samples];
      if (start < 0 || span[1] > frameSample(total, fps))
        fail(
          "sfx-outside-project",
          `cue ${c.id}: sound ${s.id} covers samples [${span}), the project ends at ${frameSample(total, fps)}`,
          { cue: c.id, actual: span },
        );
      if (!meets(span, bounds)) continue;
      const hit = start + s.hit;
      sounds.push({
        id: s.id,
        cue: c.id,
        bind: s.bind,
        sample: hit,
        range: span,
        local: clip(span, bounds),
        // A tail from the previous shot is audible here but not struck again.
        trigger: hit >= bounds[0] && hit < bounds[1],
      });
    }
    // Pre-roll may shorten at a cut. A beat may not land before its own shot.
    if (place.onset >= last && full.peak < last && full.peak >= first)
      fail(
        "peak-outside-passage",
        `cue ${c.id}: its offset moves the peak to frame ${full.peak} in passage ${passage}, but its onset at ${place.onset} belongs to a later shot`,
        {
          cue: c.id,
          peak: full.peak,
          onset: place.onset,
          allowed: [first, last],
        },
      );
    if (place.end <= first || place.onset >= last) continue;
    const w =
      passage === undefined
        ? full
        : cueWindow({ ...place, first, last, projectOffsets: true });
    map.push({
      id: c.id,
      layer: c.id,
      speaker: c.speaker ?? null,
      locale: c.locale ?? spec.locale,
      timing: c.words ? "word" : "phrase",
      wordIds: (c.words ?? []).map((x) => x.id),
      ...(words && { words }),
      ...(c.parts && { parts: c.parts }),
      sourceSpans: speechSpans(spec.editMap, c.edit, c.track, c.id),
      speechSample: speech,
      speechSamples: c.edit.map(sample),
      event,
      offset: v.offset ?? 0,
      peak: w.peak,
      start: w.start,
      settle: w.settle,
      holdUntil: w.stop,
      full: [full.start, full.stop],
      local: [w.start - first, w.stop - first],
      ...(w.carryIn && { carryIn: true, sourcePeak: w.sourcePeak }),
    });
  }
  const tracks = [...new Set(spec.editMap.map((s) => s.track ?? "main"))];
  const timed = (items, get) =>
    items
      .map((x) => ({ x, frames: get(x).map(frame) }))
      .filter(({ frames }) => meets(frames, [first, last]));
  return {
    version: 2,
    passage: passage ?? null,
    first,
    frames: last - first,
    fps,
    sampleRate: spec.sampleRate,
    firstSample: bounds[0],
    locale: spec.locale,
    revision: revision(spec),
    sources: Object.fromEntries(spec.sources.map((s) => [s.id, s.sha256])),
    map,
    sounds,
    edit: tracks.flatMap((track) =>
      spans(spec.editMap, window, track).map((s) => ({ track, ...s })),
    ),
    music: timed(spec.music ?? [], (m) => [m.drop, m.resume]).map(
      ({ x, frames }) => ({
        id: x.id,
        bus: x.bus,
        samples: [sample(x.drop), sample(x.resume)],
        frames,
        local: clip(frames, [first, last]),
      }),
    ),
    pauses: timed(spec.pauses ?? [], (p) => p.edit).map(({ x, frames }) => ({
      id: x.id,
      frames,
      local: clip(frames, [first, last]),
    })),
  };
}

const patchable = {
  color,
  art: (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v),
  visual: (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v),
};
// Narration words, sources and edit times are not patchable. Picture is.
export function patchSpeech(spec, request) {
  return applyPatch(spec, request, patchable, (next) => {
    compileSpeech(next);
    for (const id of Object.keys(next.passages ?? {})) compileSpeech(next, id);
  });
}
