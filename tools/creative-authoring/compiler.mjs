import { tickFrame, frameSample } from "./timing.mjs";
import assert from "node:assert/strict";
import { hash } from "./runtime.mjs";
export const revision = (x) => hash(JSON.stringify(x));
export const frame = (ms) => tickFrame(ms, 1000, 30);
export function patch(spec, rev, id, delta) {
  assert.equal(revision(spec), rev, "stale patch");
  const next = globalThis.structuredClone(spec);
  const targets = next.cues.filter((c) => c.id === id);
  assert.equal(targets.length, 1, "unknown or ambiguous cue");
  assert.ok(
    Object.keys(delta).length === 1 &&
      (/^#[\da-f]{6}$/i.test(delta.color) || Number.isInteger(delta.offset)),
  );
  Object.assign(targets[0], delta);
  return next;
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
  const { from, to, cues, locale } = spec,
    first = frame(from),
    frames = frame(to) - first;
  assert.ok(frames > 0 && ["en", "th"].includes(locale));
  assert.equal(
    new Set(cues.map((c) => c.id)).size,
    cues.length,
    "duplicate cue",
  );
  const map = cues.map((c) => {
    const { id, ms, end, role, pre = 0, offset = 0 } = c;
    assert.ok(
      Number.isInteger(ms) &&
        ms >= 0 &&
        ms < end &&
        ms < to &&
        end > from &&
        Number.isInteger(pre) &&
        pre >= 0,
    );
    if (c.words)
      assert.ok(c.together && c.words.join("") === c.text, "broken group");
    const peak = frame(ms) + offset,
      start = Math.max(first, peak - pre),
      stop = Math.min(frame(to), frame(end));
    assert.ok(start < stop && peak < stop && peak >= 0, "outside cue");
    const settle = Math.min(stop - 1, Math.max(start, peak + 6));
    return {
      id,
      layer: id,
      speaker: role,
      wordIds: (c.words ?? [c.text]).map((_, i) => id + ".w" + i),
      sourceSpans: sourceSpans(ms, end, locale),
      speechSample: ms * 48,
      offset,
      peak,
      start,
      settle,
      holdUntil: stop,
      local: [start - first, stop - first],
      sfxEndSample: c.sweep ? frameSample(peak, 30) : null,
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
