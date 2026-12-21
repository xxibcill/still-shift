import test from "node:test";
import assert from "node:assert/strict";
import {
  usage,
  report,
  methods,
  variants,
  breakEven,
} from "./benchmark/score.mjs";
import { validate } from "./benchmark/validate.mjs";
const receipt = (input, output = 0, cached = 0) => ({
  phase: "design",
  receipt: { input, output, cached },
});
const rows = () =>
  [1, 2, 3].flatMap((task) =>
    methods.flatMap((method, i) =>
      variants.map((variant) => ({
        task,
        method,
        variant,
        accepted: true,
        attempts: [receipt(100 - 10 * i)],
      })),
    ),
  );
test("count cached input once and retain missing measurements", () => {
  assert.equal(usage([receipt(100, 20, 80), receipt(40, 20)]), 180);
  assert.equal(usage([receipt(10), { receipt: null }]), null);
  assert.equal(usage([]), null);
  assert.throws(() => usage([receipt(3, 5, 4)]));
});
test("separate paired costs and both independent edits", () => {
  const r = rows(),
    s = report(r);
  assert.equal(s.overall.build.by.A.count, 3);
  assert.equal(s.overall.edits.by.D.count, 6);
  assert.equal(s.tasks[1].color.pairs.DA.tokenDelta, -30);
  assert.equal(s.overall.timing.pairs.CB.tokenDelta, -10);
  r[0].accepted = false;
  assert.equal(report(r).overall.build.by.A.perPass, 150);
  assert.equal(report(r).tasks[1].build.by.A.status, "failed");
  r[0].accepted = null;
  assert.equal(report(r).overall.build.pairs.DA.reduction, null);
  r[0] = r[1];
  assert.throws(() => report(r));
});
test("break even needs matching cost data and positive savings", () => {
  assert.equal(breakEven(100, 20, 10, 3), 15);
  assert.equal(breakEven(100, 20, 10, null), null);
  assert.equal(breakEven(100, 20, 10, 10), "stop");
});
test("guard copy, onset, exact target changes and unrelated layers", () => {
  const input = { labels: [["target", 6, "example"]] };
  const docs = variants.map((v) => ({
    width: 960,
    height: 540,
    fps: 30,
    frameCount: 135,
    layers: [
      {
        id: "target",
        text: "example",
        color: v === "color" ? "#F47B41" : "#112233",
        inPoint: v === "timing" ? 9 : 6,
        transform: {
          position: {
            keys: [{ frame: v === "timing" ? 9 : 6, value: [2, 3] }],
          },
        },
      },
      { id: "art", x: 42 },
    ],
  }));
  validate(input, docs);
  for (const edit of [
    (d) => d[2].layers[0].transform.position.keys[0].frame++,
    (d) => d[1].layers[1].x++,
    (d) => (d[0].layers[0].text = ""),
    (d) => d[2].layers[0].inPoint++,
  ]) {
    const changed = globalThis.structuredClone(docs);
    edit(changed);
    assert.throws(() => validate(input, changed));
  }
});
