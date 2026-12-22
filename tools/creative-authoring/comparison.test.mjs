import assert from "node:assert/strict";
import test from "node:test";
import { sample, compare, validateChart } from "./comparison/model.mjs";
import { checkCopy, bounces, seekOrder } from "./comparison/checks.mjs";
import { tickFrame, frameSample } from "./timing.mjs";

test("common zero, exact proportions, complete difference", () => {
  const m = compare(sample);
  assert.equal(m.before.left, m.after.left);
  assert.equal(
    (m.before.right - m.before.left) * 3,
    (m.after.right - m.after.left) * 2,
  );
  assert.equal(m.delta, 6);
  assert.equal(m.unit, "ชิ้นต่อวัน");
  assert.equal(
    compare({ ...sample, before: { ...sample.before, value: 0 } }).delta,
    18,
  );
  validateChart(sample, m);
});
test("reject unsupported comparisons and inaccurate geometry", () => {
  for (const value of [null, undefined, -1, Infinity, NaN, "12"])
    assert.throws(() =>
      compare({ ...sample, before: { value, unit: sample.before.unit } }),
    );
  for (const unit of ["", "ชิ้นต่อเดือน", null])
    assert.throws(() => compare({ ...sample, after: { value: 18, unit } }));
  for (const patch of [{ left: 350 }, { right: 1225 }, { label: "12" }]) {
    const model = compare(sample);
    Object.assign(model.before, patch);
    assert.throws(() => validateChart(sample, model));
  }
});
test("a partial quote cannot drop negation or split an intact reply", () => {
  const tokens = [
    { id: "a", text: "เขา" },
    { id: "b", text: "ไม่", protected: true },
    { id: "c", text: "กิน", group: 1 },
    { id: "d", text: "เหล้า", group: 1 },
  ];
  checkCopy(tokens, ["b", "c", "d"], "ไม่กินเหล้า", "emphasis");
  for (const mode of ["quote", "caption"])
    assert.throws(() =>
      checkCopy(tokens, ["b", "c", "d"], "ไม่กินเหล้า", mode),
    );
  assert.throws(
    () => checkCopy(tokens, ["c", "d"], "กินเหล้า", "emphasis"),
    /protected/,
  );
  assert.throws(
    () => checkCopy(tokens, ["b", "c"], "ไม่กิน", "emphasis"),
    /split/,
  );
  assert.throws(
    () => checkCopy(tokens, ["b", "c", "d"], "กินเหล้า", "emphasis"),
    /copy/,
  );
});
test("repeated words require exact occurrence", () => {
  const t = [
    { id: "a", text: "จน" },
    { id: "b", text: "จน" },
  ];
  assert.throws(() => checkCopy(t, ["จน"], "จน", "emphasis"));
  checkCopy(t, ["b"], "จน", "emphasis");
});
test("half-up is applied once before converting to samples", () => {
  assert.equal(tickFrame(1, 120, 60), 1);
  assert.equal(frameSample(tickFrame(5095, 1000, 30), 30), 244800);
  assert.throws(() => tickFrame(1, 120, 29.97));
});
test("a seeded seek visits each frame once", () => {
  const order = seekOrder(165, 35);
  assert.equal(new Set(order).size, 165);
  assert.deepEqual(order, seekOrder(165, 35));
  assert.notDeepEqual(order, seekOrder(165, 36));
});
test("local flash is flagged, sustained impact is not", () => {
  const base = new Uint8Array(48),
    flash = base.slice();
  flash[3] = 255;
  assert.deepEqual(bounces([base, flash, base], 8, 6), [{ frame: 1, tile: 3 }]);
  assert.deepEqual(bounces([base, flash, flash], 8, 6), []);
});

test("native quantity layers reject moved anchors and premature labels", async () => {
  const { load } = await import("./runtime.mjs");
  const { chart } = await import("./comparison/layout.mjs");
  const { checkChart } = await import("./comparison/checks.mjs");
  const { default: process } = await import("node:process");
  const { motion, fontAsset } = await load(process.env.V);
  const font = await fontAsset(
    "thai",
    process.env.V +
      "/tools/editorial-titles-runtime/fonts/ibm-plex-sans-thai-bold.ttf",
    { weight: "700" },
  );
  const metrics = {
    layers: [
      "title",
      "source",
      "left",
      "right",
      "zero",
      "from",
      "to",
      "difference",
    ].map((layer) => ({
      layer,
      states: [
        {
          ink: {
            left: 0,
            right: 50,
            top: 0,
            bottom: 30,
            width: 50,
            height: 30,
          },
        },
      ],
    })),
  };
  const doc = chart(motion, [font], metrics);
  checkChart(doc);
  for (const [id, mutate] of [
    ["end-cap", (l) => l.transform.position[0]++],
    ["difference", (l) => l.transform.position.keys[0].value[0]++],
    ["to", (l) => l.inPoint--],
    ["after-bar", (l) => (l.transform.scale = [0.5, 1])],
    ["from", (l) => (l.text = "12")],
    ["zero", (l) => (l.text = "10")],
    ["source", (l) => (l.text = "")],
  ]) {
    const copy = globalThis.structuredClone(doc);
    mutate(copy.layers.find((l) => l.id === id));
    assert.throws(() => checkChart(copy));
  }
});
