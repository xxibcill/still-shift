import process from "node:process";
import test from "node:test";
import assert from "node:assert/strict";
import { connect } from "./discovery.mjs";
import { read } from "./runtime.mjs";
const { search, pin } = await connect(process.env.V);
const cases = read(new globalThis.URL("cases.json", import.meta.url));
for (const [brief, id] of cases.queries)
  test(brief, () => assert.ok(search({ brief }).some((r) => r.id === id)));
const brief = "stress the phrase";
test("text-free", () =>
  assert.deepEqual(search({ brief, textFree: true }), []));
test("draft-only", () =>
  assert.deepEqual(search({ brief, only: ["card:ho-layered-chronicle"] }), []));
test("reference-only", () =>
  assert.deepEqual(search({ brief, only: ["move:mp/130"] }), []));
test("stale-pin", () =>
  assert.throws(
    () => search({ brief, expected: { ...pin, archiveSha256: "old" } }),
    /stale-pin/,
  ));
test("recent treatments sort later and the shortlist stays bounded", () => {
  const options = search({
    brief: "stress a phrase, hand off, then hold",
    recent: ["KT05"],
  });
  assert.deepEqual(
    options.map((o) => o.id),
    ["KT01", "KT02", "hold"],
  );
  assert.ok(options.every((o) => o.reviewed === false));
  assert.deepEqual(search({ brief: "unknown" }), []);
});
