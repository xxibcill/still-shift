// A track is one continuous run of 1x source cuts and declared silences from
// the first tick of the project to its last.
// Sources may repeat in several cuts. Simultaneous recordings use other tracks.
import { CueError, clock } from "./cue-window.mjs";

const fail = (code, message, details) => {
  throw new CueError(code, message, details);
};
export function range(value, field, details = {}) {
  if (!Array.isArray(value) || value.length !== 2)
    fail("invalid-range", `${field} must be [start, end)`, details);
  const [a, b] = value;
  clock(a, field + " start", details);
  clock(b, field + " end", details);
  if (a >= b) fail("invalid-range", `${field} [${a}, ${b}) is empty`, details);
  return value;
}
export function checkEditMap(editMap, sources, duration) {
  if (!Array.isArray(editMap) || !editMap.length)
    fail("missing-edit-map", "declare an edit map, there is no default");
  const seen = new Set(),
    ends = new Map();
  for (const s of editMap) {
    const at = { segment: s.id };
    if (typeof s.id !== "string" || !s.id || seen.has(s.id))
      fail("invalid-id", "missing or duplicate segment " + s.id, at);
    seen.add(s.id);
    const track = s.track ?? "main",
      [a, b] = range(s.edit, s.id + ".edit", at);
    const expected = ends.get(track) ?? 0;
    if (expected !== a)
      fail(
        "edit-map-gap",
        `track ${track}: ${s.id} starts at ${a}, ${ends.has(track) ? "the previous cut ends" : "the project starts"} at ${expected}. Order cuts and declare silence explicitly`,
        { ...at, expected, actual: a },
      );
    ends.set(track, b);
    if (s.silence === true) {
      if ("sourceId" in s || "source" in s)
        fail("invalid-silence", s.id + " cannot also name a source", at);
      continue;
    }
    const source = sources.get(s.sourceId);
    if (!source)
      fail("unknown-source", `${s.id}: unknown source ${s.sourceId}`, at);
    const [c, d] = range(s.source, s.id + ".source", at);
    if (d - c !== b - a)
      fail(
        "speed-change",
        `${s.id}: ${b - a} edit ticks from ${d - c} source ticks. Only 1x is supported`,
        at,
      );
    if (d > source.duration)
      fail(
        "source-overrun",
        `${s.id}: source ends at ${d}, after ${source.id} (${source.duration})`,
        at,
      );
  }
  for (const [track, end] of ends)
    if (end < duration)
      fail(
        "edit-map-gap",
        `track ${track} ends at ${end}, before the project (${duration}). Declare the rest as silence`,
        { track, expected: duration, actual: end },
      );
  return ends;
}
export function spans(editMap, [a, b], track = "main") {
  return editMap
    .filter(
      (s) => (s.track ?? "main") === track && s.edit[0] < b && s.edit[1] > a,
    )
    .map((s) => {
      const start = Math.max(s.edit[0], a),
        end = Math.min(s.edit[1], b);
      if (s.silence)
        return { edit: [start, end], segmentId: s.id, silence: true };
      const shift = s.source[0] - s.edit[0];
      return {
        edit: [start, end],
        source: [start + shift, end + shift],
        segmentId: s.id,
        sourceId: s.sourceId,
      };
    });
}
// Speech needs a recording behind every tick, not a partial match.
export function speechSpans(editMap, [a, b], track, cue) {
  const found = spans(editMap, [a, b], track).filter((s) => !s.silence);
  let at = a;
  for (const { edit } of found) {
    if (edit[0] !== at) break;
    at = edit[1];
  }
  if (at !== b)
    fail(
      "source-gap",
      `cue ${cue}: no source audio for [${at}, ${b}) on track ${track ?? "main"}`,
      { cue, missing: [at, b] },
    );
  return found;
}
