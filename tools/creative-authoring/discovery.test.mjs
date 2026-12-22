import process from "node:process";
import test from "node:test";
import assert from "node:assert/strict";
import { compact, connect } from "./discovery.mjs";
import { catalog } from "./routes.mjs";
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

const connector = await connect(process.env.V);
const answer = (request) => {
  const result = connector.discover(
    typeof request === "string" ? { brief: request } : request,
  );
  return { ...result, ids: result.options.map((o) => o.id) };
};
// Development examples from the plan. The frozen files hold evaluation cases.
test("prohibitions close a route instead of matching it", () => {
  for (const brief of [
    "อย่าเน้นคำไหนเลย ใช้ข้อความนิ่งตลอด",
    "Use a flat tone. Do not shout or repeat any words.",
  ]) {
    const result = answer(brief);
    assert.deepEqual(result.ids, [], brief);
    assert.equal(result.outcome, "constrained");
    assert.equal(result.fallback.treatment, "static");
    assert.equal(result.manual, null);
    assert.ok(result.excluded.some((x) => x.id === "KT05"));
  }
});
test("a scoped ban keeps the rest of the instruction", () => {
  for (const brief of [
    "ห้ามเด้ง แต่เน้นคำสุดท้ายด้วยสี",
    "No bouncing, but accent the final word with colour.",
  ]) {
    const { options, constraints } = answer(brief);
    assert.equal(options[0].id, "KT05", brief);
    assert.deepEqual(options[0].treatments, ["color"]);
    assert.deepEqual(constraints.forbid, ["bounce"]);
  }
  // A list keeps its prohibition. A new instruction does not inherit it.
  assert.deepEqual(
    answer("No bounce, shake or spin. Stress the name.").constraints.forbid,
    ["bounce", "shake", "spin"],
  );
  assert.ok(answer("ห้ามแยกชื่อคน").ids.includes("KT01"));
});
test("viewer tasks reach explanatory patterns with their requirements", () => {
  const cases = [
    [
      "ทำให้เห็นว่าเงินไหลจากกระเป๋าผู้ซื้อไปถึงคนขายผ่านใครบ้าง",
      ["MG-001"],
      "intermediaries",
    ],
    [
      "Show which gear blocks the lever when the lid closes",
      ["MG-004", "MG-002"],
      "geometry",
    ],
    ["คำแรกค่อย ๆ หายไป ให้คำถัดมาเข้าแทนที่เดิม", ["KT03"], "both states"],
    [
      "สองคนเถียงกัน ฝ่ายแรกเร่งเร้า อีกฝ่ายตอบเรียบ ๆ",
      ["KT02"],
      "speaker per phrase",
    ],
    ["ให้ประโยคนี้หยุดค้างก่อนเฉลย", ["hold"], "pause length"],
  ];
  for (const [brief, targets, need] of cases) {
    const { options } = answer(brief);
    const hit = options.find((o) => targets.includes(o.id));
    assert.ok(hit, brief);
    assert.ok(
      options.some((o) => targets.includes(o.id) && o.needs.includes(need)),
    );
  }
  assert.ok(!answer(cases[3][0]).ids.includes("KT05"));
  const partial = answer({ brief: cases[1][0], assets: ["contact order"] });
  assert.deepEqual(partial.options.find((o) => o.id === "MG-004").missing, [
    "geometry",
  ]);
});
test("quoted speech is not direction", () => {
  const { ids } = answer("เสียงพูดว่า “อย่าหยุด” แล้วเน้นคำนี้");
  assert.ok(ids.includes("KT05") && !ids.includes("hold"));
  assert.deepEqual(answer('The line is "compare the units".').ids, []);
});
test("text-free requests never leak a text primitive", () => {
  const brief = "Money flows from the buyer to the seller, compare the totals";
  for (const request of [
    { brief, textFree: true },
    { brief: brief + ", no text" },
    { brief, forbid: ["text"] },
  ]) {
    const { options, constraints, manual } = answer(request);
    assert.equal(constraints.textFree, true);
    assert.deepEqual(
      options.map((o) => o.id),
      ["MG-001"],
    );
    assert.ok(options.every((o) => !o.apis.includes("text")));
    assert.equal(manual, null);
  }
});
test("a named task works without vocabulary and obeys the same limits", () => {
  assert.equal(answer({ task: "MG-007" }).options[0].id, "MG-007");
  assert.deepEqual(answer({ task: "KT05", forbid: ["emphasis"] }).ids, []);
  assert.throws(() => answer({ task: "KT99" }), /unknown task/);
  assert.throws(
    () => answer({ brief: "x", forbid: ["sparkle"] }),
    /unknown constraint/,
  );
  assert.deepEqual(answer({ task: "MG-001", only: ["KT03"] }).ids, []);
});
test("tested recipes, methods and references stay distinguishable", () => {
  const status = (task) => answer({ task }).options[0].evidence;
  assert.match(status("KT05"), /pilot/);
  assert.match(status("MG-001"), /no approved output/);
  assert.match(status("KT03"), /reference/);
  assert.ok(
    answer({ task: "KT05" }).options.every((o) => o.reviewed === false),
  );
});
test("the compact answer stays small", () => {
  const result = connector.discover({
    brief: "stress a phrase, hand off, then hold",
  });
  const small = JSON.stringify(compact(result, process.env.V));
  assert.ok(small.length < 0.6 * JSON.stringify(result).length);
  assert.ok(!small.includes(process.env.V));
});

test("only amounts with a shared unit suggest a comparison", () => {
  assert.ok(answer("Show 8 kWh beside 12 kWh").ids.includes("MG-003"));
  assert.deepEqual(
    answer("In 2026 the team made 3 films and 12 posters").ids,
    [],
  );
});
test("every task question finds its own route, and a miss lists the tasks", () => {
  for (const { id, task } of catalog()) {
    assert.equal(answer({ task: id }).options[0].id, id);
    assert.ok(
      !answer(task).options.length || answer(task).ids.includes(id),
      id + ": " + task,
    );
  }
  const miss = compact(
    connector.discover({ brief: "ทะเลหน้าร้อน" }),
    process.env.V,
  );
  assert.equal(
    miss.askAgain.tasks["MG-001"],
    "What moves from where to where?",
  );
  assert.ok(JSON.stringify(miss).length < 1500);
});
test("a picture ban removes treatments that need a picture", () => {
  for (const [brief, id] of [
    [
      "Reveal what was hidden behind the wall. No photographs, no images, no video",
      "MG-008",
    ],
    ["เผยสิ่งที่ซ่อนอยู่หลังกำแพง ห้ามใช้ภาพถ่าย และห้ามใช้วิดีโอ", "MG-008"],
    ["Zoom from the map to one house, without photos", "MG-005"],
  ]) {
    const result = answer(brief);
    assert.ok(result.constraints.forbid.includes("image"), brief);
    assert.ok(
      result.excluded.some((x) => x.id === id),
      brief,
    );
    assert.ok(
      result.options.every(
        (o) => !o.apis.some((x) => result.constraints.forbid.includes(x)),
      ),
      brief,
    );
  }
  // A route that can be drawn keeps its other primitives.
  const [gear] = answer({ task: "MG-004", forbid: ["image", "video"] }).options;
  assert.deepEqual(gear.apis, ["shape"]);
  assert.deepEqual(
    answer({ task: "MG-007", forbid: ["image"] }).options[0].apis,
    ["video"],
  );
  assert.deepEqual(
    answer({ task: "MG-007", forbid: ["image", "video"] }).ids,
    [],
  );
});
test("a ban counts whichever way it is phrased", () => {
  const forbids = (brief, ...names) =>
    assert.deepEqual(answer(brief).constraints.forbid, names, brief);
  forbids("Emphasize the last word. Nothing should bounce", "bounce");
  forbids("Accent the last word. It can't bounce or shake", "bounce", "shake");
  forbids("The word shouldn't spin", "spin");
  forbids("Emphasize the last word. Scaling isn't allowed", "scale");
  forbids(
    "Shaking and flashing are forbidden. Stress the name",
    "flash",
    "shake",
  );
  forbids("เน้นคำสุดท้าย ต้องไม่เด้ง ไม่ขยาย", "bounce", "scale");
  const [word] = answer("เน้นคำสุดท้าย ต้องไม่เด้ง ไม่ขยาย").options;
  assert.equal(word.id, "KT05");
  assert.ok(!word.treatments.includes("scale"));
  const mixed = answer("Colour the last word, but scaling is not allowed");
  assert.deepEqual(mixed.constraints.forbid, ["scale"]);
  assert.deepEqual(mixed.options[0].treatments, ["color"]);
  // A description of what cannot happen in the story is not a prohibition.
  forbids("Why can't the truck pass the gate? Show what stops it.");
  forbids("เงินไหลไม่หยุดจากบริษัทไปถึงพนักงาน");
});
