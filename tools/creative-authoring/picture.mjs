import process from "node:process";
import { join } from "node:path";
import assert from "node:assert/strict";
import { cream, ink, red, blue, gold } from "./passages.mjs";
import { frame, compile } from "./compiler.mjs";
import { write, run } from "./runtime.mjs";

const keys = (points) => ({
  keys: points.map(([frame, value]) => ({ frame, value })),
});
// Distinct art direction for each clock. All geometry uses full-frame pixels.
function artwork(layers, m, name, first) {
  let i = 0;
  function panel(a, b, color, x = 0, y = 0, w = 1920, h = 1080, angle = 0) {
    const layer = m
      .solid("panel-" + i++, {
        size: [w, h],
        color,
        inPoint: frame(a) - first,
        outPoint: frame(b) - first,
      })
      .at(x, y)
      .rotate(angle);
    layers.push(layer);
    return layer;
  }
  function disk(a, b, color, x, y, w, h) {
    layers.push(
      m.shape
        .native("disc-" + i++, {
          inPoint: frame(a) - first,
          outPoint: frame(b) - first,
          contents: [
            { id: "oval", type: "ellipse", size: [w, h] },
            { id: "fill", type: "fill", color },
          ],
        })
        .at(x, y),
    );
  }
  function impact(a, b) {
    panel(a, b, red);
    for (let j = 0; j < 24; j++) {
      const t = (j * Math.PI) / 12,
        r = 395 + (j % 3) * 63;
      const x = 960 + r * Math.cos(t),
        y = 540 + r * Math.sin(t);
      panel(
        a,
        b,
        j % 3 ? ink : gold,
        x,
        y,
        620,
        j % 2 ? 17 : 42,
        j * 15,
      ).transform({
        position: keys([
          [frame(a) - first, [x, y]],
          [
            frame(b) - first - 1,
            [x + 125 * Math.cos(t), y + 125 * Math.sin(t)],
          ],
        ]),
      });
    }
    disk(a, b, ink, 960, 540, 1080, 861);
  }
  if (name === "step") {
    panel(4200, 6500, "#102132");
    disk(4200, 6500, "#1b3548", 1630, 110, 1100, 1100);
    disk(4200, 6500, "#102132", 1510, 165, 1080, 1080);
    for (let j = 0; j < 54; j++)
      disk(
        4200,
        6500,
        j % 5 ? cream : gold,
        ((j * 811) % 1900) + 10,
        ((j * j * 37) % 335) + 8,
        3 + (j % 5),
        3 + (j % 5),
      );
    panel(4200, 6500, cream, 155, 808, 1605, 5);
    for (let j = 0; j <= 32; j++)
      panel(4200, 6500, cream, 155 + j * 50, 809, 3, j % 4 ? 11 : 30);
    panel(5440, 6500, gold, 859, 797, 809, 16);
  } else if (name === "loop") {
    panel(4400, 4565, ink);
    impact(4565, 4967);
    panel(4967, 5840, red);
    panel(4967, 5840, ink, -100, 294, 2250, 685, -5);
    panel(4967, 5840, gold, -100, 971, 2250, 17, -5);
    panel(5840, 7840, blue);
    disk(5840, 7840, ink, 983, 559, 1690, 835);
    disk(5840, 7840, cream, 960, 530, 1690, 835);
    disk(5840, 7840, cream, 1577, 898, 143, 143);
    disk(5840, 7840, cream, 1700, 994, 65, 65);
    panel(7840, 9480, red);
    panel(7840, 9480, ink, 1010, -120, 1200, 1450, 6);
    panel(8370, 8660, blue, 1110, 647, 466, 278, -1);
    panel(9480, 9800, blue);
  } else {
    panel(12200, 13530, ink);
    for (let j = 0; j < 7; j++)
      for (const side of [-1, 1]) {
        const y = side < 0 ? -104 : 1184,
          dy = 144 + (j % 3) * 27,
          x = 60 + j * 277;
        panel(12200, 13530, j % 2 ? red : gold, x, y, 142, 368)
          .anchor(0, 184)
          .transform({
            position: keys([
              [0, [x, y]],
              [39, [x, y - side * dy]],
            ]),
          });
      }
    panel(13530, 16010, cream);
    panel(13650, 14895, red, 614, 790, 696, 13);
    impact(16010, 16500);
  }
}

export async function picture(runtime, fonts, dir, name, spec) {
  const { motion: m, fontAsset, cli, renderer } = runtime;
  const plan = compile(spec),
    { frames, first, locale, map } = plan;
  const english = locale === "en";
  const font = await fontAsset(
    "display",
    join(fonts, english ? "anton.ttf" : "kanit-black.ttf"),
    { weight: english ? "400" : "900" },
  );
  assert.equal(
    font.sha256,
    "sha256:" +
      (english
        ? "a4ba3a92350ebb031da0cb47630ac49eb265082ca1bc0450442f4a83ab947cab"
        : "5d290c2cc9926764bd782aa6abc47a8f55bd64641d0afb56e115ee522698ee7e"),
  );
  const config = {
    id: name,
    width: 1920,
    height: 1080,
    frames,
    fps: 30,
    assets: [font],
    background: ink,
  };
  const type = (t) =>
    m.text(t.text, {
      id: t.id,
      fontAsset: font.id,
      fontSize: 240,
      color: t.color,
      locale,
    });
  const draft = join(dir, "layout.json");
  write(
    draft,
    m.comp(config, (c) => spec.cues.forEach((t) => c.add(type(t)))),
  );
  const metrics = JSON.parse(
    run(
      process.execPath,
      cli,
      "comp",
      "measure",
      "--input",
      draft,
      "--font-coverage",
      "strict",
    ),
  );
  assert.equal(metrics.fontCoverage.covered, true);
  write(join(dir, "measure.json"), metrics);
  const comp = m.comp(config, (c) => {
    const layers = [];
    artwork(layers, m, name, first);
    for (const [i, t] of spec.cues.entries()) {
      const cue = map[i],
        [start, end] = cue.local,
        // The beat of a carried-in phrase belongs to the previous shot.
        peak = cue.carryIn ? null : cue.peak - first;
      const box = metrics.layers.find((l) => l.layer === t.id).states[0].ink;
      const scale = t.width / box.width;
      const point = (f, k) => [f, [k * scale, k * scale]];
      let motion = [scale, scale];
      if (
        (peak !== null && cue.settle - first > peak && name !== "turn") ||
        t.id === "again"
      ) {
        motion = keys([
          ...(peak > start ? [point(start, 0.68)] : []),
          point(peak, t.pre ? 1.09 : 0.82),
          point(cue.settle - first, 1),
        ]);
      }
      // A cut inside an entrance continues it from the state at the cut.
      if (cue.carryIn && cue.settle > cue.start && name !== "turn") {
        const elapsed = cue.start - cue.sourcePeak;
        const span = cue.settle - cue.sourcePeak;
        motion = keys([
          point(0, 0.82 + (0.18 * elapsed) / span),
          point(cue.settle - first, 1),
        ]);
      }
      const layer = type(t)
        .with({ inPoint: start, outPoint: end })
        .at(t.x, t.y)
        .anchor(box.left + box.width / 2, box.top + box.height / 2)
        .rotate(t.tilt ?? 0)
        .transform({ scale: motion });
      layers.push(layer);
      if (peak !== null) c.marker(t.id, peak);
      cue.scale = scale;
    }
    // Helpers paint background first. Still Shift stacks the first layer on top.
    for (const layer of layers.reverse()) c.add(layer);
  });
  for (const q of map.filter((q) => q.sfxEndSample)) {
    const at = (f) =>
      renderer.evaluateProperty(comp, q.id + ".transform.scale", f - first)[0];
    q.evaluated = [q.start, q.peak, q.settle].map(at);
    assert.ok(at(q.peak) > at(q.peak - 1) && at(q.peak) > at(q.peak + 1));
  }
  write(join(dir, "composition.json"), comp);
  write(join(dir, "map.json"), plan);
  return { comp, plan };
}
