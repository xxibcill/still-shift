import assert from "node:assert/strict";
export const methods = ["A", "B", "C", "D"];
export const variants = ["base", "color", "timing"];
const phases = ["search", "design", "code", "check", "repair"];
const sum = (xs) => (xs.includes(null) ? null : xs.reduce((a, b) => a + b, 0));
export function usage(attempts) {
  if (!attempts?.length) return null;
  return sum(
    attempts.map((a) => {
      if (a.receipt == null) return null;
      const { input, cached, output } = a.receipt;
      assert.ok(
        [input, cached, output].every(
          (n) => Number.isSafeInteger(n) && n >= 0,
        ) && cached <= input,
      );
      assert.ok(phases.includes(a.phase));
      return input + output;
    }),
  );
}
function totals(rows) {
  const passed = rows.filter((x) => x.accepted === true).length;
  const reviewed = rows.every((x) => typeof x.accepted === "boolean");
  const tokens = sum(rows.map((r) => usage(r.attempts)));
  return {
    count: rows.length,
    passed: reviewed ? passed : null,
    passRate: reviewed ? passed / rows.length : null,
    status: !reviewed
      ? "awaiting review"
      : !passed
        ? "failed"
        : tokens === null
          ? "unmetered"
          : "measured",
    tokens,
    perPass: reviewed && passed && tokens !== null ? tokens / passed : null,
  };
}
function compare(rows) {
  const by = Object.fromEntries(
    methods.map((m) => [m, totals(rows.filter((r) => r.method === m))]),
  );
  const pairs = {};
  for (const pair of ["BA", "CB", "DC", "DA"]) {
    const [a, b] = pair.split("").map((k) => by[k]);
    pairs[pair] = {
      tokenDelta:
        a.perPass === null || b.perPass === null ? null : a.perPass - b.perPass,
      reduction:
        a.perPass === null || !b.perPass ? null : 1 - a.perPass / b.perPass,
      passDelta:
        a.passRate === null || b.passRate === null
          ? null
          : a.passRate - b.passRate,
    };
  }
  return { by, pairs };
}
export function report(rows) {
  const tasks = [...new Set(rows.map((x) => x.task))];
  assert.equal(tasks.length, 3);
  assert.equal(rows.length, 36);
  for (const t of tasks)
    for (const m of methods)
      for (const v of variants)
        assert.equal(
          rows.filter((r) => r.task === t && r.method === m && r.variant === v)
            .length,
          1,
          "incomplete or duplicate trial",
        );
  const split = (group) =>
    Object.fromEntries(
      [
        ["build", ["base"]],
        ["edits", ["color", "timing"]],
        ["color", ["color"]],
        ["timing", ["timing"]],
      ].map(([label, set]) => [
        label,
        compare(group.filter((r) => set.includes(r.variant))),
      ]),
    );
  return {
    overall: split(rows),
    tasks: Object.fromEntries(
      tasks.map((t) => [t, split(rows.filter((r) => r.task === t))]),
    ),
  };
}
export function breakEven(development, oldCost, newCost, maintenance) {
  if ([development, oldCost, newCost, maintenance].some((x) => x == null))
    return null;
  assert.ok(
    [development, oldCost, newCost, maintenance].every(
      (x) => Number.isFinite(x) && x >= 0,
    ),
  );
  const net = oldCost - newCost - maintenance;
  return net > 0 ? Math.ceil(development / net) : "stop";
}
