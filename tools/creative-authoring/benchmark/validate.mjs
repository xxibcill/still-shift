import assert from "node:assert/strict";
export function validate(input, docs) {
  const [base, color, timing] = docs;
  const target = (d) => d.layers.find((l) => l.id === "target");
  for (const d of docs) {
    assert.deepEqual(
      [d.width, d.height, d.fps, d.frameCount],
      [960, 540, 30, 135],
    );
    assert.equal(new Set(d.layers.map((l) => l.id)).size, d.layers.length);
    for (const [id, start, text] of input.labels) {
      const l = d.layers.find((l) => l.id === id);
      assert.equal(l?.text, text, "copy " + id);
      assert.equal(
        l.inPoint ?? 0,
        start + (d === timing && id === "target" ? 3 : 0),
        "onset " + id,
      );
      if (["unit", "rule"].includes(id)) assert.equal(l.outPoint ?? 135, 135);
    }
    assert.deepEqual(
      d.layers.filter((l) => l.id !== "target"),
      base.layers.filter((l) => l.id !== "target"),
      "unrelated layer changed",
    );
    assert.equal(d.background, base.background);
    assert.equal(target(d).outPoint, target(base).outPoint);
  }
  assert.notEqual(target(base).color.toUpperCase(), "#F47B41");
  assert.deepEqual(target(color), { ...target(base), color: "#F47B41" });
  const shifted = globalThis.structuredClone(target(base));
  shifted.inPoint += 3;
  for (const p of Object.values(shifted.transform))
    for (const key of Array.isArray(p?.keys) ? p.keys : []) {
      // The native timeline may insert an initial hold before the layer is live.
      if (key.frame >= target(base).inPoint) key.frame += 3;
    }
  assert.deepEqual(target(timing), shifted, "unexpected timing edit");
}
