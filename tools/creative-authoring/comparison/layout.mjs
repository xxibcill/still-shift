import assert from "node:assert/strict";
import { sample, compare, beats, frames, validateChart } from "./model.mjs";

const paper = "#FAF6EB",
  navy = "#112C40",
  teal = "#00695F",
  rust = "#AE3E1C";
const keys = (a, b, x, y) => ({
  keys: [
    { frame: a, value: x },
    { frame: b, value: y },
  ],
});
const labels = [
  ["title", "ผลิตได้เพิ่มขึ้นเท่าไร?", 115, 140, 116, navy, "before"],
  ["source", "ข้อมูลสมมติ", 1740, 145, 58, teal, "before", "right"],
  ["left", "ก่อน", 255, 386, 78, navy, "before", "right"],
  ["right", "หลัง", 255, 642, 78, navy, "after", "right"],
  ["zero", "0", 360, 844, 56, navy, "before", "center"],
];
export const style = { cues: [{ id: "difference", color: rust }] };
export function chart(m, fonts, metrics, still = false, theme = style) {
  const model = compare(sample);
  validateChart(sample, model);
  const { before, after, delta, unit } = model;
  const middle = (before.right + after.right) / 2;
  const config = {
    id: still ? "control" : "comparison",
    assets: fonts,
    width: 1920,
    height: 1080,
    fps: 30,
    frames: still ? 1 : frames,
    background: paper,
  };
  const rows = [
    ...labels,
    ["from", before.label, before.left + 68, 386, 103, paper, "before"],
    ["to", after.label, after.left + 68, 642, 103, paper, "after"],
    [
      "difference",
      "เพิ่มขึ้น " + delta + " " + unit,
      middle,
      940,
      85,
      theme.cues[0].color,
      "answer",
      "center",
    ],
  ];
  return m.comp(config, (c) => {
    const begin = (beat) => (still ? 0 : beats[beat]);
    function box(id, x, y, w, h, color, beat = "before", transform = {}) {
      const layer = m
        .solid(id, { size: [w, h], color, inPoint: begin(beat) })
        .at(x, y);
      if (!still) layer.transform(transform);
      c.add(layer);
    }
    const rise = keys(
      beats.answer,
      beats.settled,
      [middle, 972],
      [middle, 940],
    );
    for (const [id, text, x, y, size, color, beat, align] of rows) {
      const layer = m.text(text, {
        id,
        fontAsset: "thai",
        fontSize: size,
        locale: "th",
        color,
        inPoint: begin(beat),
      });
      if (metrics) {
        const b = metrics.layers.find((l) => l.layer === id).states[0].ink;
        const ax =
          align === "right"
            ? b.right
            : align === "center"
              ? b.left + b.width / 2
              : b.left;
        assert.ok(
          x + b.left - ax >= 60 &&
            x + b.right - ax <= 1860 &&
            y - b.height / 2 > 0 &&
            y + b.height / 2 < 1080,
          id + " outside design area",
        );
        if (id === "from" || id === "to")
          assert.ok(x + b.width < before.right - 36, "label overflow");
        layer.anchor(ax, b.top + b.height / 2).at(x, y);
        if (!still && id === "difference") layer.transform({ position: rise });
      }
      c.add(layer);
    }
    // The difference bracket traces the interval, never a changing bar value.
    const width = after.right - before.right;
    box("bracket", before.right, 846, width, 9, rust, "bracket", {
      scale: keys(beats.bracket, beats.answer, [0.01, 1], [1, 1]),
    });
    box("start-cap", before.right - 4, 801, 9, 54, rust, "bracket");
    box("end-cap", after.right - 4, 801, 9, 54, rust, "answer");
    for (let j = 0; j < 9; j++)
      box(
        "guide-" + j,
        before.right - 3,
        501 + j * 31,
        6,
        15,
        j === 0 || j === 8 ? teal : paper,
        "bracket",
      );
    box("baseline", before.left - 6, 246, 6, 548, navy);
    box("before-bar", before.left, 286, before.right - before.left, 200, navy);
    box(
      "after-bar",
      after.left,
      542,
      after.right - after.left,
      200,
      teal,
      "after",
    );
    box("rule", 115, 222, 1625, 3, "#B2BBB3");
    if (!still) {
      const cursor = m
        .solid("focus", {
          size: [20, 80],
          color: rust,
          outPoint: beats.bracket,
        })
        .at(84, 346);
      c.add(
        cursor.transform({
          position: keys(beats.after, beats.after + 12, [84, 346], [84, 602]),
        }),
      );
      for (const [id, time] of Object.entries(beats)) c.marker(id, time);
    }
  });
}
