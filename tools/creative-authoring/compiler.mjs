import { tickFrame, frameSample } from "./timing.mjs";
import assert from "node:assert/strict";
import { CueError, checkIds, clock, cueWindow } from "./cue-window.mjs";
import { spans, speechSpans } from "./edit-map.mjs";
import { pilotEditMaps } from "./passages.mjs";
import { compileSpeech } from "./speech.mjs";
import { applyPatch, color, revision } from "./patch.mjs";
export { revision };
export const frame = (ms) => tickFrame(ms, 1000, 30);
export function patch(spec, rev, id, delta) {
  const edits = Object.entries(delta).map(([field, value]) => ({
    id,
    field,
    value,
  }));
  return applyPatch(
    spec,
    { revision: rev, edits },
    { color, offset: Number.isSafeInteger },
    compile,
  );
}
// Compatibility entry for the version 1 pilot passages. Their cut lists live
// with the fixtures. Version 2 specs go to the general compiler.
const pilotSpans = (window, locale, cue) =>
  (cue
    ? speechSpans(pilotEditMaps[locale], window, undefined, cue)
    : spans(pilotEditMaps[locale], window)
  ).map(({ edit, source }) => ({ edit, source }));
export function compile(spec) {
  if (spec.version !== undefined) return compileSpeech(spec);
  const { from, to, cues, locale } = spec;
  clock(from, "from");
  clock(to, "to");
  const first = frame(from),
    last = frame(to),
    frames = last - first;
  assert.ok(frames > 0 && ["en", "th"].includes(locale));
  checkIds(cues);
  const map = cues.map((c) => {
    const { id, ms, end, role, pre, offset = 0 } = c;
    const at = (value, field) => {
      clock(value, field, { cue: id });
      clock(value * 60 + 1000, field + " in frames", { cue: id });
      return frame(value);
    };
    const onset = at(ms, "ms"),
      out = at(end, "end");
    if (ms >= end)
      throw new CueError("empty-cue", `cue ${id}: end must follow ms`, {
        cue: id,
        actual: [ms, end],
      });
    if (c.words)
      assert.ok(c.together && c.words.join("") === c.text, "broken group");
    assert.ok(c.color === undefined || color(c.color), "invalid color: " + id);
    const w = cueWindow({ cue: id, onset, end: out, first, last, offset, pre });
    return {
      id,
      layer: id,
      speaker: role,
      wordIds: (c.words ?? [c.text]).map((_, i) => id + ".w" + i),
      sourceSpans: pilotSpans([ms, end], locale, id),
      speechSample: ms * 48,
      offset,
      peak: w.peak,
      start: w.start,
      settle: w.settle,
      holdUntil: w.stop,
      local: [w.start - first, w.stop - first],
      // A sweep ends on the beat. A carried-in beat already sounded.
      sfxEndSample: c.sweep && !w.carryIn ? frameSample(w.peak, 30) : null,
      ...(w.carryIn && { carryIn: true, sourcePeak: w.sourcePeak }),
    };
  });
  return {
    first,
    frames,
    locale,
    revision: revision(spec),
    map,
    edit: pilotSpans([from, to], locale),
    mute: spec.mute,
  };
}
