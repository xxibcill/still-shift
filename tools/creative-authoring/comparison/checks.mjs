import assert from "node:assert/strict";
import { compare, beats, sample } from "./model.mjs";

// Tokens are reviewed transcript entries. An occurrence is an ID, never
// a guess from a repeated string. Caption wrapping is a presentation step.
export function checkCopy(tokens, ids, display, mode) {
  assert.ok(["quote", "caption", "emphasis"].includes(mode));
  const index = new Map(tokens.map((t, i) => [t.id, i]));
  assert.equal(index.size, tokens.length);
  const order = ids.map((id) => index.get(id));
  assert.ok(
    order.length &&
      order.every((n, i) => n !== undefined && (!i || n > order[i - 1])),
    "unknown or ambiguous occurrence",
  );
  const keep = new Set(ids);
  for (const token of tokens) {
    if (mode !== "emphasis" || token.protected)
      assert.ok(keep.has(token.id), "protected span missing");
    if (token.group && keep.has(token.id))
      assert.ok(
        tokens.every((t) => t.group !== token.group || keep.has(t.id)),
        "split group",
      );
  }
  assert.equal(
    display,
    order.map((i) => tokens[i].text).join(""),
    "changed copy",
  );
}

export function checkChart(doc, still = false) {
  const layers = new Map(doc.layers.map((l) => [l.id, l]));
  const model = compare(sample);
  assert.equal(layers.get("source").text, "ข้อมูลสมมติ");
  assert.equal(layers.get("left").text, "ก่อน");
  assert.equal(layers.get("right").text, "หลัง");
  const onset = (id) => (still ? 0 : beats[id]);
  for (const [bar, label, category, id] of [
    ["before-bar", "from", "left", "before"],
    ["after-bar", "to", "right", "after"],
  ]) {
    const rect = layers.get(bar),
      text = layers.get(label),
      edge = model[id];
    assert.equal(text.text, edge.label, "label or unit lost");
    for (const l of [rect, text, layers.get(category)]) {
      assert.equal(l.inPoint, onset(id), "partial reveal");
      assert.equal(l.outPoint ?? doc.frameCount, doc.frameCount);
    }
    assert.equal(rect.transform.position[0], edge.left, "wrong zero");
    assert.deepEqual(rect.transform.anchor, [0, 0]);
    assert.deepEqual(rect.transform.scale, [1, 1], "intermediate values");
    assert.equal(rect.size[0], edge.right - edge.left, "wrong length");
  }
  const bracket = layers.get("bracket");
  const x = model.before.right,
    y = model.after.right;
  assert.equal(bracket.transform.position[0], x);
  assert.equal(bracket.size[0], y - x);
  for (const [id, end] of [
    ["start-cap", x],
    ["end-cap", y],
  ]) {
    const cap = layers.get(id);
    assert.equal(
      cap.transform.position[0] + Math.floor(cap.size[0] / 2),
      end,
      "detached cap",
    );
  }
  const diff = layers.get("difference");
  assert.equal(diff.text, "เพิ่มขึ้น " + model.delta + " " + model.unit);
  assert.equal(diff.inPoint, onset("answer"));
  assert.equal(bracket.inPoint, onset("bracket"));
  const anchor = diff.transform.position;
  for (const [cx] of Array.isArray(anchor)
    ? [anchor]
    : anchor.keys.map((k) => k.value))
    assert.equal(cx, (x + y) / 2, "detached answer");
  assert.equal(layers.get("zero").text, "0");
  assert.equal(layers.get("zero").transform.position[0], model.before.left);
}

export function seekOrder(frames, seed) {
  const order = Array.from({ length: frames }, (_, i) => i);
  for (let i = frames - 1; i > 0; i--) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    const j = seed % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

// Advisory bounce scores, including the first flagged local 8×6 tile.
export function bounces(frames, w, h) {
  const out = [];
  assert.ok(w % 8 === 0 && h % 6 === 0);
  for (let i = 1; i < frames.length - 1; i++) {
    const [a, b, c] = frames.slice(i - 1, i + 2);
    const bins = Array.from({ length: 49 }, () => [0, 0, 0]);
    for (let k = 0; k < w * h; k++) {
      const tile =
        1 +
        Math.floor(((k % w) * 8) / w) +
        8 * Math.floor((Math.floor(k / w) * 6) / h);
      const ab = Math.abs(a[k] - b[k]) > 24,
        bc = Math.abs(b[k] - c[k]) > 24,
        ac = Math.abs(a[k] - c[k]) > 24;
      for (const n of [0, tile]) {
        bins[n][0] += ab;
        bins[n][1] += bc;
        bins[n][2] += ac;
      }
    }
    const flagged = bins.findIndex(([left, right, ac], tile) => {
      const floor = (w * h * 0.04) / (tile ? 48 : 1);
      return (
        Math.min(left, right) >= floor && ac <= 0.35 * Math.min(left, right)
      );
    });
    if (flagged !== -1)
      out.push({ frame: i, tile: flagged === 0 ? "whole" : flagged - 1 });
  }
  return out;
}
