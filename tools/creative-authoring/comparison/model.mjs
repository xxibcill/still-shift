import assert from "node:assert/strict";

export const sample = {
  before: { value: 12, unit: "ชิ้นต่อวัน" },
  after: { value: 18, unit: "ชิ้นต่อวัน" },
};

// Only the two observations are data. All annotation anchors derive from them.
export function compare({ before, after }, { zero = 360, span = 1296 } = {}) {
  for (const item of [before, after]) {
    assert.ok(
      Number.isSafeInteger(item?.value) && item.value >= 0,
      "missing or invalid count",
    );
    assert.ok(
      typeof item.unit === "string" && item.unit.trim().length > 0,
      "missing unit",
    );
  }
  assert.equal(before.unit, after.unit, "unit mismatch");
  assert.ok(
    Number.isFinite(zero) && Number.isFinite(span) && span > 0,
    "invalid axis",
  );
  const max = Math.max(before.value, after.value);
  assert.ok(max > 0, "no nonzero scale");
  const endpoint = ({ value, unit }) => ({
    left: zero,
    right: zero + span * (value / max),
    label: value + " " + unit,
  });
  const delta = after.value - before.value;
  return {
    before: endpoint(before),
    after: endpoint(after),
    delta,
    unit: before.unit,
  };
}

export function validateChart(data, model) {
  const expected = compare(data);
  for (const key of ["before", "after"]) {
    assert.equal(model[key].left, expected[key].left, "baseline shifted");
    assert.equal(model[key].right, expected[key].right, "endpoint shifted");
    assert.equal(model[key].label, expected[key].label, "incomplete quantity");
  }
  assert.equal(model.delta, expected.delta, "incorrect difference");
  assert.equal(model.unit, expected.unit, "unit mismatch");
}

export const beats = {
  before: 0,
  after: 36,
  bracket: 72,
  answer: 90,
  settled: 105,
};
export const frames = 165;
