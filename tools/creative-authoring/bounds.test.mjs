import assert from "node:assert/strict";
import process from "node:process";
import test from "node:test";
import { checkLayout, requireLayout, textBounds } from "./bounds.mjs";
import { load } from "./runtime.mjs";

const { motion: m, renderer, fontAsset } = await load(process.env.V);
const font = await fontAsset(
  "display",
  process.env.V +
    "/tools/editorial-titles-runtime/fonts/ibm-plex-sans-thai-bold.ttf",
  { weight: "700" },
);
const comp = (draw, frames = 135) =>
  m.comp(
    {
      id: "layout",
      width: 960,
      height: 540,
      fps: 30,
      frames,
      assets: [font],
    },
    draw,
  );
const check = (doc, rules, options) =>
  checkLayout(doc, rules, renderer, options);
const only = (doc, rule, options) => check(doc, [rule], options)[0];
const path = (...points) => ({
  position: { keys: points.map(([frame, value]) => ({ frame, value })) },
});
const box = (id, size, ...points) =>
  m
    .solid(id, { size, color: "#e4572e" })
    .at(...points[0][1])
    .transform(path(...points));

// Synthetic reconstruction of the P4 defect class. The original is untouched.
const rail = [78, 300, 882, 340];
const conveyor = (...points) =>
  comp((c) => c.add(box("mark", [24, 12], ...points)));
test("a mark that leaves its rail on the last frame only is caught there", () => {
  const doc = conveyor([0, [100, 310]], [133, [858, 310]], [134, [918, 310]]);
  const report = only(doc, { layer: "mark", rect: rail, cue: "belt" });
  assert.equal(report.status, "fail");
  assert.deepEqual(report.violations, [[134, 135]]);
  assert.deepEqual(
    [report.worst.frame, report.worst.side, report.worst.overflow, report.cue],
    [134, "right", 60, "belt"],
  );
  assert.deepEqual(report.worst.actual[0], [918, 310, 942, 322]);
  assert.deepEqual(report.inspect, [133, 134]);
  assert.throws(() => requireLayout([report]), {
    code: "outside-bounds",
  });
});
test("wrapped and clipped versions raise no false alarm", () => {
  const wrapped = conveyor(
    [0, [100, 310]],
    [120, [858, 310]],
    [121, [78, 310]],
    [134, [160, 310]],
  );
  assert.equal(only(wrapped, { layer: "mark", rect: rail }).status, "pass");
  const outside = conveyor([0, [100, 310]], [134, [918, 310]]);
  const clipped = globalThis.structuredClone(outside);
  clipped.layers[0].masks = [
    {
      id: "rail",
      mode: "add",
      path: {
        closed: true,
        vertices: [
          [-9, 0],
          [1, 0],
          [1, 12],
          [-9, 12],
        ],
        inTangents: Array(4).fill([0, 0]),
        outTangents: Array(4).fill([0, 0]),
      },
    },
  ];
  const report = only(clipped, { layer: "mark", rect: rail });
  // The mask may hide it. Geometry alone neither passes nor fails this.
  assert.equal(report.status, "unsupported");
  assert.match(report.reasons[0], /masked/);
  assert.ok(report.review.length && report.inspect.includes(134));
  assert.deepEqual(requireLayout([report]), [report]);
});
test("a brief overrun in the middle of a shot is found", () => {
  const doc = conveyor(
    [0, [100, 310]],
    [60, [400, 310]],
    [61, [900, 310]],
    [62, [400, 310]],
    [134, [500, 310]],
  );
  const report = only(doc, { layer: "mark", rect: rail });
  assert.deepEqual(report.violations, [[61, 62]]);
  assert.deepEqual(report.inspect, [60, 61, 62]);
  assert.equal(
    only(doc, { layer: "mark", rect: rail, local: [0, 60] }).status,
    "pass",
  );
});
test("parents, rotation and groups use the final position", () => {
  const doc = comp((c) => {
    c.add(m.nullLayer("rig").at(480, 270).rotate(45));
    c.add(
      m.solid("arm", { size: [200, 10], color: "#ffffff" }).with({
        parent: "rig",
      }),
    );
    c.add(
      m
        .solid("tip", { size: [20, 20], color: "#ffffff" })
        .with({ parent: "rig" })
        .at(200, 0),
    );
  }, 2);
  const arm = only(doc, { layer: "arm", rect: [400, 200, 622, 420] });
  assert.equal(arm.status, "pass");
  const group = only(doc, { layer: "rig", rect: [400, 200, 622, 420] });
  assert.equal(group.status, "fail");
  assert.ok(
    Math.abs(group.worst.actual[0][2] - (480 + 220 * Math.SQRT1_2)) < 0.01,
  );
});
test("repeater copies and their strokes count", () => {
  const doc = (copies) =>
    comp(
      (c) =>
        c.add(
          m.shape
            .native("dots", {
              contents: [
                { id: "e", type: "ellipse", size: [20, 20] },
                { id: "f", type: "fill", color: "#ff0000" },
                {
                  id: "r",
                  type: "repeater",
                  copies,
                  transform: { position: [40, 0] },
                },
              ],
            })
            .at(100, 100),
        ),
      2,
    );
  const rule = { layer: "dots", rect: [90, 90, 200, 110] };
  assert.equal(only(doc(3), rule).status, "pass");
  const report = only(doc(4), rule);
  assert.deepEqual([report.status, report.worst.overflow], ["fail", 30]);
});
test("measured text ink includes shadow and refuses to guess", () => {
  const text = (effects) =>
    comp(
      (c) =>
        c.add(
          m
            .text("น้ำ", {
              id: "word",
              fontAsset: "display",
              fontSize: 100,
              color: "#ffffff",
            })
            .with(effects ? { effects } : {})
            .at(100, 100),
        ),
      2,
    );
  // Tone mark reaches above the nominal line box in this measurement.
  const measured = {
    layers: [
      {
        key: "word",
        layer: "word",
        states: [
          {
            ink: { left: 4, top: -12, right: 150, bottom: 90 },
            motionBounds: { left: 0, top: -30, right: 160, bottom: 120 },
          },
        ],
      },
    ],
  };
  const doc = text();
  const options = { textBounds: textBounds(doc, measured) };
  const rule = (rect) => ({ layer: "word", rect });
  assert.equal(only(doc, rule([0, 0, 960, 540])).status, "unsupported");
  assert.equal(only(doc, rule([100, 88, 260, 200]), options).status, "pass");
  assert.deepEqual(
    only(doc, rule([100, 100, 260, 200]), options).worst.side,
    "top",
  );
  const shadow = text([
    {
      id: "s",
      effect: "light.drop-shadow",
      params: { offset: [0, 20], blur: 4, opacity: 1 },
    },
  ]);
  const grown = only(shadow, rule([80, 60, 280, 200]), options);
  assert.equal(grown.worst.side, "bottom");
  // 90 + 100 ink, 20 offset, 3 x 4 blur and one pixel.
  assert.equal(grown.worst.actual[0][3], 223);
});
test("motion blur reaches past the sampled position", () => {
  const doc = conveyor([0, [100, 310]], [134, [800, 310]]);
  doc.layers[0].motionBlur = true;
  const report = only(doc, { layer: "mark", rect: rail });
  assert.equal(report.status, "unsupported");
  assert.deepEqual(report.reasons, ["motion blur"]);
});
test("two layers keep a gap at every frame", () => {
  const doc = comp((c) => {
    c.add(box("a", [50, 50], [0, [0, 0]], [10, [100, 0]], [20, [0, 0]]));
    c.add(m.solid("b", { size: [50, 50], color: "#ffffff" }).at(160, 0));
  }, 21);
  assert.equal(only(doc, { layers: ["a", "b"], gap: 10 }).status, "pass");
  const report = only(doc, { layers: ["a", "b"], gap: 12 });
  assert.deepEqual(report.violations, [[10, 11]]);
  assert.equal(report.worst.overflow, 2);
});
test("full bleed needs a reason and unknown rules fail", () => {
  const doc = conveyor([0, [-50, 0]], [134, [900, 0]]);
  assert.equal(
    only(doc, { layer: "mark", bleed: "streak enters from off screen" }).status,
    "exempt",
  );
  assert.throws(() => only(doc, { layer: "mark", bleed: "" }), {
    code: "missing-reason",
  });
  assert.throws(() => only(doc, { layer: "gone", rect: rail }), {
    code: "unknown-layer",
  });
  assert.throws(() => only(doc, { layer: "mark", rect: rail, slack: 5 }), {
    code: "unknown-field",
  });
});
test("an undecided member never hides a proven violation in its group", () => {
  const doc = (inside, outside = 940) => {
    const made = comp((c) => {
      c.add(box("near", [40, 40], [0, [100, 100]], [3, [100, 100]]));
      c.add(box("far", [40, 40], [0, [outside, 100]], [3, [outside, 100]]));
    }, 4);
    const parts = made.layers.map((l) => ({
      ...l,
      parent: "group",
      ...(l.id === "near" && inside),
    }));
    return {
      ...made,
      layers: [
        { id: "group", type: "null", transform: { position: [0, 0] } },
        ...parts,
        ...parts.map((l) => ({ ...l, id: "alone-" + l.id, parent: undefined })),
      ],
    };
  };
  const rule = { layer: "group", rect: [0, 0, 960, 540] };
  const corner = {
    masks: [
      {
        id: "corner",
        mode: "add",
        path: {
          closed: true,
          vertices: [
            [0, 0],
            [9, 0],
            [9, 9],
          ],
          inTangents: [
            [0, 0],
            [0, 0],
            [0, 0],
          ],
          outTangents: [
            [0, 0],
            [0, 0],
            [0, 0],
          ],
        },
      },
    ],
  };
  for (const inside of [{}, { threeD: true }, corner]) {
    const report = only(doc(inside), rule);
    assert.equal(report.status, "fail");
    assert.deepEqual([report.worst.side, report.worst.overflow], ["right", 20]);
  }
  // Nothing proven leaves the member that needs a picture undecided.
  assert.equal(only(doc({ threeD: true }, 600), rule).status, "unsupported");
  assert.equal(only(doc(corner, 600), rule).status, "pass");
  // The same holds for the gap between a group and another layer.
  const gap = { layers: ["group", "alone-far"], gap: 10 };
  assert.equal(only(doc({ threeD: true }), gap).status, "fail");
});
