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

test("repeated phrases, delivery changes and timing hints", () => {
  for (const brief of [
    "รอหน่อย รอหน่อย",
    "Turn left! Turn left!",
    "เปลี่ยนน้ำเสียงช่วงท้าย",
    "Whisper the last line",
  ])
    assert.ok(search({ brief }).some((r) => r.id === "KT05"));
  for (const brief of [
    "พักหายใจก่อนขึ้นชื่อ",
    "[0.75 sec] cut to title",
    "let the silence land",
  ])
    assert.ok(search({ brief }).some((r) => r.id === "hold"));
});
test("no substring hits or fallback around restrictions", async () => {
  const { discover } = await connect(process.env.V);
  for (const brief of [
    "corporates accelerate",
    "threshold",
    "unstressed",
    "10 10",
    "separate communities",
  ]) {
    const result = discover({ brief });
    assert.deepEqual(result.options, []);
    assert.ok(result.manual.index.endsWith("LEDGER.md"));
  }
  for (const request of [
    { brief, textFree: true },
    { brief, only: [] },
  ])
    assert.equal(discover(request).manual, null);
  assert.throws(() => discover({ brief, only: "partial" }));
  assert.equal(
    discover({ brief: "pause" }).options[0].referenceStatus,
    "reference-only",
  );
});
test("fixed bilingual evaluation retains at least nine expected routes", () => {
  const trials = read(new globalThis.URL("evaluation.json", import.meta.url));
  assert.equal(trials.length, 10);
  const hits = trials.filter(([, brief, id]) =>
    search({ brief })
      .slice(0, 3)
      .some((r) => r.id === id),
  );
  assert.ok(hits.length >= 9);
  for (const language of ["en", "th"])
    assert.equal(trials.filter(([l]) => l === language).length, 5);
});
