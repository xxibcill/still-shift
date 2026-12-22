import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import test from "node:test";
import { compare } from "./compare.mjs";
import { checkReceipts, readUsage, receipt } from "./usage.mjs";

const root = mkdtempSync(join(tmpdir(), "usage-"));
test.after(() => rmSync(root, { recursive: true }));
const log = (name, rows) => {
  const file = join(root, name);
  writeFileSync(
    file,
    rows.map((r) => JSON.stringify(r)).join("\n") + '\n{"cut',
  );
  return file;
};
const at = (s) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();
const said = (id, second, usage, content = []) => ({
  type: "assistant",
  sessionId: "s-" + usage.session,
  timestamp: at(second),
  effort: "high",
  message: { id, model: "model-x", usage: usage.tokens, content },
});
const spend = (fresh, read, write, out) => ({
  session: 1,
  tokens: {
    input_tokens: fresh,
    cache_read_input_tokens: read,
    cache_creation_input_tokens: write,
    output_tokens: out,
  },
});
const meta = (extra = {}) => ({
  runId: "r1",
  taskId: "t1",
  arm: "A",
  phase: "author",
  revision: "base",
  attempt: 1,
  pin: "p",
  briefHash: "b",
  ...extra,
});

test("repeated rows of one message count once and private text is dropped", () => {
  const tool = [
    { type: "tool_use", id: "call-1", input: { secret: "private" } },
  ];
  const file = log("claude.jsonl", [
    { type: "user", sessionId: "s-1", message: { content: "private" } },
    said("m1", 1, spend(100, 400, 500, 20), [
      { type: "text", text: "private" },
    ]),
    said("m1", 2, spend(100, 400, 500, 200), tool),
    said("m2", 9, spend(10, 0, 0, 5)),
  ]);
  const r = receipt([file], meta());
  assert.deepEqual(
    [
      r.inputTokens,
      r.cachedInputTokens,
      r.outputTokens,
      r.toolCalls,
      r.messages,
    ],
    [1010, 400, 205, 1, 2],
  );
  assert.deepEqual([r.model, r.effort, r.wallSeconds], ["model-x", "high", 8]);
  assert.ok(!JSON.stringify(r).includes("private"));
  assert.ok(!JSON.stringify(r).includes("s-1"));
  // A window separates authoring from a later revision in the same session.
  const later = receipt([file], meta(), { from: Date.parse(at(5)) });
  assert.equal(later.inputTokens, 10);
  assert.throws(() => receipt([file, file], meta()), /supplied twice/);
});
test("cumulative Codex totals become steps", () => {
  const total = (second, input, cached, output) => ({
    type: "event_msg",
    timestamp: at(second),
    payload: {
      type: "token_count",
      info: {
        total_token_usage: {
          input_tokens: input,
          cached_input_tokens: cached,
          output_tokens: output,
          total_tokens: input + output,
        },
      },
    },
  });
  const file = log("codex.jsonl", [
    { type: "session_meta", payload: { id: "c1" } },
    { type: "turn_context", payload: { model: "model-y", effort: "high" } },
    total(1, 1000, 400, 200),
    total(2, 1000, 400, 200),
    { type: "response_item", payload: { type: "function_call" } },
    total(3, 1500, 800, 260),
  ]);
  const { source, events } = readUsage(file);
  assert.equal(source, "codex");
  assert.deepEqual(
    events.map((e) => [e.input, e.cached, e.output, e.toolCalls]),
    [
      [1000, 400, 200, 0],
      [500, 400, 60, 1],
    ],
  );
  const r = receipt([file], meta());
  assert.equal(r.inputTokens + r.outputTokens, 1760);
});
test("a damaged line is refused unless it is still being written", () => {
  const row = (id, second) =>
    JSON.stringify(said(id, second, spend(10, 0, 0, 5)));
  const file = join(root, "damaged.jsonl");
  const cut = '{"message":"private';
  const read = (text) => {
    writeFileSync(file, text);
    return receipt([file], meta()).inputTokens;
  };
  // The last line of a running session has no line break yet.
  assert.equal(read([row("m1", 1), "", row("m2", 2), cut].join("\n")), 20);
  for (const text of [
    [row("m1", 1), cut, row("m2", 2)].join("\n"),
    [row("m1", 1), cut, ""].join("\n"),
  ])
    assert.throws(
      () => read(text),
      (e) =>
        /line 2 is damaged/.test(e.message) && !e.message.includes("private"),
    );
});
test("an empty window stays unknown", () => {
  const file = log("empty.jsonl", [said("m1", 1, spend(1, 0, 0, 1))]);
  const r = receipt([file], meta(), { from: Date.parse(at(50)) });
  assert.deepEqual(
    [r.inputTokens, r.outputTokens, r.wallSeconds, r.actualCost, r.receiptRef],
    [null, null, null, null, null],
  );
});

let serial = 0;
const paid = (arm, input, cached, output, extra = {}) => ({
  eventRefs: ["event-" + serial],
  ...meta({ arm }),
  features: [],
  model: "m",
  effort: "high",
  inputTokens: input,
  cachedInputTokens: cached,
  outputTokens: output,
  receiptRef: "ref-" + serial++,
  outcome: "accepted",
  reviewRef: "review",
  ...extra,
});
test("cached input is not added twice and failures are charged", () => {
  const one = paid("A", 1000, 400, 200);
  assert.equal(compare([one]).by.A.build.tokensPerAccepted, 1200);
  const failed = paid("A", 250, 0, 50, {
    attempt: 2,
    outcome: "failed",
    reviewRef: null,
  });
  const { build } = compare([one, failed]).by.A;
  assert.deepEqual(
    [build.tokensPerAccepted, build.items, build.failedAttempts, build.cached],
    [1500, 1, 1, 400],
  );
});
test("duplicates, unknowns and unreviewed work cannot look like savings", () => {
  const one = paid("A", 1000, 400, 200);
  assert.throws(
    () => checkReceipts([one, { ...one, attempt: 2 }]),
    /counted twice/,
  );
  assert.throws(
    () => checkReceipts([one, { ...one, receiptRef: "other" }]),
    /duplicate attempt/,
  );
  assert.throws(() => checkReceipts([paid("A", 10, 20, 1)]), /cached input/);
  assert.throws(
    () => checkReceipts([{ ...one, reviewRef: null }]),
    /review record/,
  );
  assert.throws(
    () => checkReceipts([{ ...one, outputTokens: null }]),
    /measured together/,
  );
  const unknown = {
    ...one,
    inputTokens: null,
    cachedInputTokens: null,
    outputTokens: null,
    receiptRef: null,
  };
  const blind = compare([unknown]).by.A.build;
  assert.deepEqual([blind.tokens, blind.tokensPerAccepted], [null, null]);
  const none = compare([{ ...one, outcome: "rejected" }]).by.A.build;
  assert.deepEqual([none.passRate, none.tokensPerAccepted], [0, null]);
  assert.equal(
    compare([{ ...one, outcome: "pending" }]).by.A.build.passRate,
    null,
  );
});
const all = [
  "discovery",
  "compiler",
  "recipes",
  "runner",
  "source-map",
  "patch",
  "diagnostics",
];
const pair = (arm, base, edit, features = []) => [
  paid(arm, base, 0, 0, { features }),
  paid(arm, edit, 0, 0, { features, phase: "revise", revision: "color" }),
];
test("the decision needs full evidence and both targets", () => {
  const a = pair("A", 1000, 1000);
  const run = (rows, options) => compare(rows, options);
  assert.equal(
    run([...a, ...pair("D", 700, 500, all)]).decision,
    "targets met",
  );
  assert.equal(
    run([...a, ...pair("D", 700, 700, all)]).decision,
    "targets not met",
  );
  const partial = run([...a, ...pair("D", 700, 500, ["patch"])]);
  assert.equal(partial.by.D.label, "D-partial");
  assert.equal(partial.decision, "inconclusive");
  assert.equal(run(a).decision, "inconclusive");
  const mixed = pair("D", 700, 500, all).map((r) => ({ ...r, model: "other" }));
  assert.match(run([...a, ...mixed]).gaps[0], /models/);
  assert.throws(
    () => run([...pair("A", 1, 1, ["patch"])]),
    /outside its definition/,
  );
  // Upkeep larger than the saving means stop.
  assert.equal(
    run([...a, ...pair("D", 700, 500, all)], {
      development: 5000,
      maintenance: 400,
    }).breakEven,
    "stop",
  );
});
test("arms that did different work are never compared", () => {
  const scene = (arm, taskId, cost, extra = {}) => {
    const features = arm === "D" ? all : [];
    return [
      paid(arm, cost, 0, 0, { features, taskId, ...extra }),
      paid(arm, cost, 0, 0, {
        features,
        taskId,
        phase: "revise",
        revision: "color",
        ...extra,
      }),
    ];
  };
  const a = [...scene("A", "easy", 100), ...scene("A", "hard", 1000)];
  // The same cost on the cheap task alone looked like a large saving.
  const cheap = compare([...a, ...scene("D", "easy", 100)]);
  assert.equal(cheap.decision, "inconclusive");
  assert.match(cheap.gaps[0], /Missing from D: hard\/base/);
  assert.equal(cheap.pairs["D-A"].build.reduction, null);
  const d = [...scene("D", "easy", 50), ...scene("D", "hard", 500)];
  assert.equal(compare([...a, ...d]).decision, "targets met");
  // Run names are free, the number of repeats is not.
  const renamed = d.map((r) => ({ ...r, runId: "r2" }));
  assert.equal(compare([...a, ...renamed]).decision, "targets met");
  assert.equal(
    compare([
      ...a,
      ...d,
      ...renamed.map((r) => ({
        ...r,
        receiptRef: r.receiptRef + "x",
        eventRefs: [r.eventRefs[0] + "x"],
      })),
    ]).decision,
    "inconclusive",
  );
  assert.equal(compare([...a, ...d.slice(0, 3)]).decision, "inconclusive");
  for (const delta of [{ briefHash: "other" }, { pin: "other" }])
    assert.equal(
      compare([...a, ...d.map((r) => ({ ...r, ...delta }))]).decision,
      "inconclusive",
    );
});
test("a forked session and overlapping windows charge each message once", () => {
  const row = (session, id, second, out = 10) => ({
    ...said(id, second, spend(100, 0, 0, out)),
    sessionId: session,
  });
  const first = log("first.jsonl", [
    row("s-a", "m1", 1),
    row("s-a", "m2", 2, 4),
  ]);
  const fork = log("fork.jsonl", [
    row("s-b", "m1", 1),
    row("s-b", "m2", 2),
    row("s-b", "m3", 3),
  ]);
  const r = receipt([first, fork], meta());
  assert.deepEqual([r.messages, r.inputTokens, r.outputTokens], [3, 300, 30]);
  const author = receipt([fork], meta(), { to: Date.parse(at(3)) });
  const revise = (from) =>
    receipt([fork], meta({ phase: "revise", revision: "color" }), {
      from: Date.parse(at(from)),
    });
  assert.throws(() => checkReceipts([author, revise(2)]), /already counted/);
  checkReceipts([author, revise(3)]);
  // The copy in another log is the same usage.
  assert.throws(
    () => checkReceipts([receipt([first], meta()), { ...author, attempt: 2 }]),
    /already counted|counted twice/,
  );
  assert.throws(
    () => checkReceipts([{ ...author, eventRefs: [] }]),
    /event list/,
  );
});
test("one full scene, a misfiled receipt or a clean failure is stated as it is", () => {
  const a = [
    ...pair("A", 1000, 1000),
    ...pair("A", 1000, 1000).map((r) => ({ ...r, taskId: "t2" })),
  ];
  const full = pair("D", 500, 500, all);
  const bare = (features) =>
    pair("D", 500, 500, features).map((r) => ({ ...r, taskId: "t2" }));
  const partial = compare([...a, ...full, ...bare(["discovery"])]);
  assert.equal(partial.by.D.label, "D-partial");
  assert.ok(partial.by.D.missing.includes("runner"));
  assert.equal(partial.decision, "inconclusive");
  // A revision needs no discovery of its own when its scene used it.
  const [first, edit] = bare(all);
  const split = [first, { ...edit, features: ["patch"] }];
  assert.equal(compare([...a, ...full, ...split]).by.D.label, "D");

  for (const wrong of [
    { phase: "revise", revision: "base" },
    { phase: "author", revision: "color" },
  ])
    assert.throws(
      () => checkReceipts([paid("A", 1, 0, 0, wrong)]),
      /cannot have revision/,
    );

  const rejected = [...full, ...bare(all)].map((r) => ({
    ...r,
    outcome: "rejected",
  }));
  const failed = compare([...a, ...rejected]);
  assert.equal(failed.decision, "targets not met");
  assert.deepEqual(failed.gaps, []);
  // Nothing accepted on either side still settles nothing.
  const none = a.map((r) => ({ ...r, outcome: "rejected" }));
  assert.equal(compare([...none, ...rejected]).decision, "inconclusive");
});
test("the report takes development and maintenance costs", () => {
  const folder = join(root, "receipts");
  mkdirSync(folder);
  for (const [i, r] of [
    ...pair("A", 1000, 1000),
    ...pair("D", 700, 500, all),
  ].entries())
    writeFileSync(join(folder, i + ".json"), JSON.stringify(r));
  const report = (...options) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [join(import.meta.dirname, "meter.mjs"), "report", folder, ...options],
        { encoding: "utf8", stdio: "pipe" },
      ),
    ).breakEven;
  assert.equal(report(), null);
  assert.equal(report("--development", "5000"), null);
  // 5,000 tokens at a net saving of 1000 - 700 - 50 per scene.
  assert.equal(report("--development", "5000", "--maintenance", "50"), 20);
  assert.throws(
    () => report("--development", "many"),
    (e) => /whole number of tokens/.test(e.stderr),
  );
});
