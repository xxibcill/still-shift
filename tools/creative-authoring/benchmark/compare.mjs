// Compare metered arms. Every attempt is charged, including failures. Unknown
// is never zero, and a missing receipt makes a comparison inconclusive.
import assert from "node:assert/strict";
import { checkReceipts } from "./usage.mjs";
import { breakEven } from "./score.mjs";

export const arms = {
  A: [],
  B: ["discovery"],
  C: ["discovery", "compiler", "recipes"],
  D: [
    "discovery",
    "compiler",
    "recipes",
    "runner",
    "source-map",
    "patch",
    "diagnostics",
  ],
};
export const targets = { build: 0.25, revision: 0.4 };
export const tokens = (r) =>
  r.inputTokens === null ? null : r.inputTokens + r.outputTokens;

// The label states what an arm really used, from its recorded feature trace.
export function armLabel(arm, receipts) {
  const used = new Set(receipts.flatMap((r) => r.features));
  const extra = [...used].filter((f) => !arms[arm].includes(f));
  assert.ok(!extra.length, `arm ${arm} used ${extra} outside its definition`);
  const missing = arms[arm].filter((f) => !used.has(f));
  return missing.length
    ? { label: arm + "-partial", missing }
    : { label: arm, missing };
}
function group(list) {
  const total = list.reduce(
    (n, r) => (n === null || tokens(r) === null ? null : n + tokens(r)),
    0,
  );
  // One item is one task and revision. Retries belong to the same item.
  const items = Map.groupBy(
    list,
    (r) => r.runId + "/" + r.taskId + "/" + r.revision,
  );
  const settled = [...items.values()].map((tries) =>
    tries.some((r) => r.outcome === "accepted")
      ? true
      : tries.some((r) => r.outcome === "pending")
        ? null
        : false,
  );
  const reviewed = settled.every((x) => x !== null);
  const accepted = settled.filter(Boolean).length;
  return {
    items: items.size,
    attempts: list.length,
    failedAttempts: list.filter((r) => r.outcome === "failed").length,
    tokens: list.length ? total : null,
    cached: list.some((r) => r.cachedInputTokens === null)
      ? null
      : list.reduce((n, r) => n + r.cachedInputTokens, 0),
    unmetered: list.filter((r) => tokens(r) === null).length,
    accepted: reviewed ? accepted : null,
    passRate: reviewed && items.size ? accepted / items.size : null,
    tokensPerAccepted:
      reviewed && accepted && total !== null ? total / accepted : null,
  };
}
const build = (r) =>
  r.phase === "author" || (r.phase === "repair" && r.revision === "base");
const revision = (r) =>
  r.revision !== "base" && ["revise", "repair"].includes(r.phase);
const reduction = (now, before) =>
  now === null || before === null || before === 0 ? null : 1 - now / before;

export function compare(list, { maintenance = null, development = null } = {}) {
  checkReceipts(list);
  const models = new Set(
    list
      .filter((r) => r.inputTokens !== null)
      .map((r) => JSON.stringify([r.model, r.effort])),
  );
  const by = {};
  for (const arm of Object.keys(arms)) {
    const mine = list.filter((r) => r.arm === arm);
    by[arm] = mine.length
      ? {
          ...armLabel(arm, mine),
          build: group(mine.filter(build)),
          revision: group(mine.filter(revision)),
        }
      : null;
  }
  const pairs = {};
  for (const [now, before] of [
    ["B", "A"],
    ["C", "B"],
    ["D", "C"],
    ["D", "A"],
  ]) {
    const get = (arm, part, key) => by[arm]?.[part][key] ?? null;
    pairs[now + "-" + before] = Object.fromEntries(
      ["build", "revision"].map((part) => {
        const pass = [
          get(now, part, "passRate"),
          get(before, part, "passRate"),
        ];
        return [
          part,
          {
            reduction: reduction(
              get(now, part, "tokensPerAccepted"),
              get(before, part, "tokensPerAccepted"),
            ),
            passRateChange: pass.includes(null) ? null : pass[0] - pass[1],
          },
        ];
      }),
    );
  }
  const goal = pairs["D-A"],
    gaps = [];
  if (models.size > 1) gaps.push("models or effort differ between receipts");
  if (by.D && by.D.missing.length)
    gaps.push("arm D did not use " + by.D.missing.join(", "));
  for (const part of ["build", "revision"]) {
    if (goal[part].reduction === null)
      gaps.push(part + " tokens or reviews are missing");
    if (goal[part].passRateChange === null)
      gaps.push(part + " acceptance is missing");
  }
  const met =
    !gaps.length &&
    goal.build.reduction >= targets.build &&
    goal.revision.reduction >= targets.revision &&
    goal.build.passRateChange >= 0 &&
    goal.revision.passRateChange >= 0;
  return {
    by,
    pairs,
    decision: gaps.length
      ? "inconclusive"
      : met
        ? "targets met"
        : "targets not met",
    gaps,
    breakEven: breakEven(
      development,
      by.A?.build.tokensPerAccepted ?? null,
      by.D?.build.tokensPerAccepted ?? null,
      maintenance,
    ),
  };
}
