// One validator for every authored cue, direct or patched. All frame ranges are
// half-open on the full timeline. An invalid beat is an error, never a clamp.
export class CueError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "CueError";
    this.code = code;
    Object.assign(this, details);
  }
}
export function fail(code, message, details) {
  throw new CueError(code, message, details);
}
// `label` ends in the word "field" and names the owner of the object.
export function onlyFields(value, allowed, label, details = {}) {
  for (const field of Object.keys(value))
    if (!allowed.includes(field))
      fail("unknown-field", `${label} ${field}`, { ...details, field });
}
export function clock(value, field, details = {}, minimum = 0) {
  if (!Number.isSafeInteger(value) || value < minimum)
    throw new CueError(
      "invalid-clock",
      `${details.cue ? "cue " + details.cue : "passage"}: ${field} must be a safe integer${minimum > -Infinity ? " >= " + minimum : ""}, received ${String(value)}`,
      { ...details, field, value },
    );
  return value;
}
export function checkIds(cues) {
  const seen = new Set();
  for (const { id } of cues) {
    if (typeof id !== "string" || !id.trim())
      throw new CueError("invalid-id", "cue ID must be a nonempty string");
    if (seen.has(id))
      throw new CueError("duplicate-cue", "duplicate cue: " + id, { cue: id });
    seen.add(id);
  }
}

// `onset` and `end` are frames of the authored event before any visual offset.
// The onset alone decides carry-in, so an edit cannot create one.
export function cueWindow({
  cue,
  onset,
  end,
  first,
  last,
  offset = 0,
  pre = 0,
  settle = 6,
  // A passage cut from a larger project may carry in an already offset beat,
  // as long as that beat landed before the cut.
  projectOffsets = false,
}) {
  clock(offset, "offset", { cue }, -Infinity);
  clock(pre, "pre", { cue });
  clock(settle, "settle", { cue });
  const peak = clock(onset + offset, "onset + offset", { cue }, -Infinity);
  if (end <= first || onset >= last)
    throw new CueError(
      "cue-outside-passage",
      `cue ${cue}: frames [${onset}, ${end}) do not overlap the passage [${first}, ${last})`,
      { cue, actual: [onset, end], allowed: [first, last] },
    );
  const stop = Math.min(last, end);
  if (onset >= stop)
    throw new CueError(
      "empty-cue",
      `cue ${cue}: shorter than one frame at ${onset}`,
      { cue, actual: [onset, end] },
    );
  if (onset < first) {
    if (offset !== 0 && (!projectOffsets || peak >= first))
      throw new CueError(
        "carry-in-offset",
        `cue ${cue}: its onset at frame ${onset} belongs to the shot before ${first}. Move it there, not with an offset here`,
        { cue, onset, offset, allowed: [first, stop] },
      );
    return {
      carryIn: true,
      sourcePeak: peak,
      peak: null,
      start: first,
      settle: Math.min(stop - 1, Math.max(first, peak + settle)),
      stop,
    };
  }
  if (peak < first || peak >= stop)
    throw new CueError(
      "peak-outside-passage",
      `cue ${cue}: peak frame ${peak} (onset ${onset}, offset ${offset}) is outside cue range [${first}, ${stop})`,
      { cue, onset, offset, peak, allowed: [first, stop] },
    );
  return {
    peak,
    // Pre-roll alone may shorten at a cut. The beat itself stays exact.
    start: Math.max(first, peak - pre),
    settle: Math.min(stop - 1, peak + settle),
    stop,
  };
}
