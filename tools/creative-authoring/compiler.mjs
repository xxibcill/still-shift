import { tickFrame, frameSample } from "./timing.mjs";
import assert from "node:assert/strict";
import { CueError, checkIds, clock, cueWindow } from "./cue-window.mjs";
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
// PCM edit at 7.4 s, both excerpts at native rate.
function sourceSpans(a, b, locale) {
  const cuts =
    locale === "th"
      ? [
          [0, 7400, 960],
          [7400, 18402, 11600],
        ]
      : [[0, 15000, 0]];
  return cuts
    .filter(([s, e]) => s < b && e > a)
    .map(([s, e, d]) => {
      const start = Math.max(s, a),
        end = Math.min(e, b);
      return { edit: [start, end], source: [start + d, end + d] };
    });
}
export function compile(spec) {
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
      sourceSpans: sourceSpans(ms, end, locale),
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
    edit: sourceSpans(from, to, locale),
    mute: spec.mute,
  };
}
