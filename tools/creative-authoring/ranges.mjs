import assert from "node:assert/strict";
export function layerRanges(doc, first) {
  const layers = doc.layers.map((layer) => {
    const { id, inPoint: start = 0, outPoint: end = doc.frameCount } = layer;
    assert.ok(
      Number.isInteger(start) &&
        Number.isInteger(end) &&
        start >= 0 &&
        start < end &&
        end <= doc.frameCount,
      "invalid span " + id,
    );
    return { id, local: [start, end], full: [first + start, first + end] };
  });
  assert.equal(
    new Set(layers.map((l) => l.id)).size,
    layers.length,
    "duplicate layer",
  );
  return layers;
}
