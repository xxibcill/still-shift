import assert from "node:assert/strict";
import { hash } from "./runtime.mjs";

export const revision = (value) => hash(JSON.stringify(value));
export const color = (value) =>
  typeof value === "string" && /^#[\da-f]{6}$/i.test(value);

// Resolve stable IDs against one revision. Validate the combined change before
// returning it so a failed operation never mutates the author's original.
export function applyPatch(spec, request, fields, validate) {
  assert.equal(request.revision, revision(spec), "stale patch");
  assert.deepEqual(Object.keys(request).sort(), ["edits", "revision"]);
  assert.ok(
    Array.isArray(request.edits) && request.edits.length,
    "empty patch",
  );
  const next = globalThis.structuredClone(spec);
  const seen = new Set();
  for (const edit of request.edits) {
    assert.deepEqual(Object.keys(edit).sort(), ["field", "id", "value"]);
    const { id, field, value } = edit;
    assert.ok(typeof id === "string" && id.length && typeof field === "string");
    const matches = next.cues.filter((c) => c.id === id);
    assert.equal(matches.length, 1, "unknown or ambiguous cue: " + id);
    assert.ok(
      Object.hasOwn(fields, field) && fields[field](value, matches[0]),
      "invalid patch field: " + field,
    );
    const key = JSON.stringify([id, field]);
    assert.ok(!seen.has(key), "duplicate edit: " + id + "." + field);
    seen.add(key);
    matches[0][field] = value;
  }
  validate(next);
  return next;
}
