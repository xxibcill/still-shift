import assert from "node:assert/strict";
import { join } from "node:path";
import { read, hash, digest } from "../runtime.mjs";

// Fresh runs use keys saved outside the folder at preparation and delivery.
// Without an explicit pair, accept only the original job 243 evidence.
export function reviewInputs(root, keys) {
  const record = read(join(import.meta.dirname, "record.json"));
  const frozen = [record.render.fingerprint, record.verification.complete];
  assert.ok(
    keys.length === 0 || keys.length === 2,
    "supply both batch and receipt hashes",
  );
  const batch = read(join(root, "batch.json"));
  const key = hash(JSON.stringify(batch));
  const path = join(root, "complete.json");
  const actual = [key, digest(path)];
  if (key === frozen[0] || !keys.length)
    assert.deepEqual(actual, frozen, "stale frozen batch");
  if (keys.length) assert.deepEqual(actual, keys, "stale review inputs");
  return { batch, key, receipts: read(path) };
}
