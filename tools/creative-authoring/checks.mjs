import { join } from "node:path";
import { digest, read } from "./runtime.mjs";
import assert from "node:assert/strict";

// The pilot has one foreground text layer per cue and no text mattes.
// Check before rendering. A well-formed composition can still hide every word.
export function checkStack(layers, cues) {
  const foreground = layers.slice(0, cues.length);
  assert.ok(
    foreground.every((layer) => layer.type === "text"),
    "artwork above cue text",
  );
  assert.deepEqual(
    foreground.map((layer) => layer.id).sort(),
    cues.map((cue) => cue.id).sort(),
  );
}

export function checkEdit(id, baseline, candidate, first) {
  assert.equal(candidate.length, baseline.length);
  const changed = baseline.flatMap((sha, i) =>
    sha === candidate[i] ? [] : [first + i],
  );
  assert.ok(changed.length, id + " edit did not change any pixels");
  const end = id === "color" ? 175 : 162;
  assert.ok(
    changed.every((f) => f >= 149 && f < end),
    id + " edit leaked outside the stress cue",
  );
  assert.ok(changed.includes(153), id + " edit missed the original peak");
  return changed;
}

// The turn's bars move vertically with linear position keys. Their extremes
// occur at the keys. Keep a 6 px gap on a 360 px wide proof (32 px at 1920).
export function checkPressureGap(layers, measurement) {
  const pressure = layers.find((l) => l.id === "pressure");
  const ink = measurement.layers.find((l) => l.layer === "pressure").states[0]
    .ink;
  const { position, anchor, scale } = pressure.transform;
  const top = position[1] + (ink.top - anchor[1]) * scale[1];
  const bottom = top + ink.height * scale[1];
  const bars = layers.filter(
    (l) =>
      l.type === "solid" &&
      l.inPoint === pressure.inPoint &&
      Array.isArray(l.transform.position.keys),
  );
  assert.equal(bars.length, 14);
  let gap = Infinity;
  for (const bar of bars) {
    const { position, anchor } = bar.transform;
    const above = position.keys[0].value[1] < top;
    for (const { value } of position.keys) {
      const y = value[1] - anchor[1];
      gap = Math.min(gap, above ? top - y - bar.size[1] : y - bottom);
    }
  }
  assert.ok(gap >= 32, "pressure bars too close to Thai ink: " + gap);
  return gap;
}

// Specific to the dark pressure panel. Scan inward from each painted edge
// to the lettering. A missing bar or an empty title cannot supply a gap.
export function pressureRows(gray, width, height) {
  assert.equal(gray.length, width * height);
  const lit = (y) =>
    gray.subarray(y * width, (y + 1) * width).some((v) => v >= 80);
  function gap(start, step) {
    let rows = 0,
      entered = false;
    for (let i = 0; i < height / 2; i++) {
      if (lit(start + i * step)) {
        if (rows) return rows;
        entered = true;
      } else if (entered) rows++;
    }
    return 0;
  }
  return Math.min(gap(0, 1), gap(height - 1, -1));
}

export function checkPassageProof(dir) {
  const receipt = read(join(dir, "verified.json"));
  assert.equal(digest(join(dir, "preview.mp4")), receipt.mp4, "stale preview");
  assert.equal(
    digest(join(dir, "mobile.png")),
    receipt.mobile,
    "stale mobile sheet",
  );
  return receipt;
}
