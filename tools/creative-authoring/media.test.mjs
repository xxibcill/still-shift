// Real files and native composition documents, no renderer. Frame and proof
// stages below are stand-ins. Actual pixels are covered by the media example.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import test from "node:test";
import {
  describeImage,
  describeSequence,
  describeVideo,
  inspectMedia,
} from "./media.mjs";
import { digest, load, read, write } from "./runtime.mjs";
import { reuse } from "./reuse.mjs";
import { stageKeys } from "./project.mjs";

const { motion: m } = await load(process.env.V);
const base = mkdtempSync(join(tmpdir(), "media-"));
test.after(() => rmSync(base, { recursive: true, force: true }));
const ff = (...args) =>
  execFileSync("ffmpeg", ["-v", "error", "-y", "-nostdin", ...args]);
const src = (name) => join(base, name);
// Four distinct RGBA frames numbered from 1, with a clear and a soft corner.
mkdirSync(src("plate"));
ff(
  ..."-f lavfi -i".split(" "),
  "color=red@0.5:size=64x36:rate=30:duration=0.134,format=rgba,geq=r='40+N*50':g=200:b=90:a='if(lt(X,8),0,if(lt(X,16),128,255))'",
  ..."-frames:v 4 -start_number 1".split(" "),
  src("plate/f_%04d.png"),
);
ff(
  ..."-f lavfi -i color=blue:size=64x36 -frames:v 1".split(" "),
  src("card.png"),
);
ff(
  ..."-f lavfi -i testsrc2=size=64x36:rate=30:duration=0.4".split(" "),
  ..."-vf scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv".split(
    " ",
  ),
  ..."-color_primaries bt709 -color_trc bt709 -colorspace bt709 -color_range tv".split(
    " ",
  ),
  src("clip.mp4"),
);
ff(
  "-i",
  src("clip.mp4"),
  ..."-f lavfi -i sine=440:duration=0.4 -c:v copy -c:a aac".split(" "),
  src("loud.mp4"),
);
for (const [name, hz] of [
  ["a.wav", 220],
  ["b.wav", 440],
])
  ff(
    ..."-f lavfi -i".split(" "),
    `sine=${hz}:duration=1:sample_rate=48000`,
    ..."-c:a pcm_s16le".split(" "),
    src(name),
  );

function fixture(t, options = {}) {
  const root = mkdtempSync(join(base, "p-"));
  const plates = join(root, "plate");
  cpSync(src("plate"), plates, { recursive: true });
  for (const f of ["card.png", "clip.mp4", "loud.mp4"])
    copyFileSync(src(f), join(root, f));
  copyFileSync(src("a.wav"), join(root, "mix.wav"));
  const plate = describeSequence("plate", join(plates, "f_%04d.png"), {
    firstFrame: 1,
    frameCount: 4,
    fps: 30,
  });
  const card = describeImage("card", join(root, "card.png"));
  const clip = describeVideo(
    "clip",
    join(root, options.loud ? "loud.mp4" : "clip.mp4"),
  );
  const config = { width: 64, height: 36, fps: 30, frames: 6 };
  const mixed = m.comp({ id: "mixed", ...config }, (c) => {
    c.add(
      m.sequence("ghost", plate, { inPoint: 1, outPoint: 5, startFrame: 1 }),
    );
    c.add(m.video("footage", clip));
  });
  const still = m.comp({ id: "still", ...config }, (c) => {
    c.add(m.image("photo", card, { size: [64, 36] }));
  });
  const docs = { mixed, still };
  const media = {
    mixed: { plate: { alpha: "straight" }, clip: { alpha: "opaque" } },
    still: { card: { alpha: "opaque" } },
  };
  for (const id of ["mixed", "still"]) {
    mkdirSync(join(root, id));
    write(join(root, id, "composition.json"), docs[id]);
  }
  const jobs = [
    {
      id: "mixed",
      media: media.mixed,
      audio: { file: "mix.wav", firstSample: 0 },
    },
    { id: "still", media: media.still },
  ];
  write(join(root, "jobs.json"), jobs);
  const node = (script, ...args) => {
    try {
      return JSON.parse(
        execFileSync(
          process.execPath,
          [join(import.meta.dirname, script), ...args],
          { encoding: "utf8", stdio: "pipe" },
        ) || "null",
      );
    } catch (error) {
      throw new Error(error.stderr || error.message);
    }
  };
  return {
    root,
    docs,
    media,
    jobs,
    plate,
    file: (n) => join(plates, `f_${String(n).padStart(4, "0")}.png`),
    bind: () => node("bind.mjs", process.env.V, root),
    check: (...a) => node("runner.mjs", "check", process.env.V, root, ...a),
    inspect: (doc = mixed, use = media.mixed) =>
      inspectMedia(doc, use, join(root, "mixed")),
  };
}
const code = (value, extra = {}) => ({ code: value, ...extra });

test("a mixed-media job binds and maps source frames to the timeline", (t) => {
  const p = fixture(t);
  p.bind();
  const { fingerprint } = p.check();
  const map = read(join(p.root, "source-map.json"));
  assert.equal(map.version, 2);
  const [plate, clip] = ["plate", "clip"].map((id) =>
    map.maps.mixed.assets.find((a) => a.id === id),
  );
  // File 1 is source frame 0 and appears on composition frame 1.
  assert.deepEqual(plate.frames, [1, 5]);
  assert.deepEqual(plate.layers, [
    { layer: "ghost", scope: [], local: [1, 5], source: [0, 4], firstFile: 1 },
  ]);
  assert.equal(plate.alpha.mode, "straight");
  assert.equal(plate.alpha.maybePremultiplied, false);
  assert.equal(clip.layers[0].firstFile, 0);
  assert.deepEqual(p.check(fingerprint).fingerprint, fingerprint);
});

test("missing, changed, reordered and resized frames name the frame", (t) => {
  for (const n of [1, 2, 4]) {
    const p = fixture(t);
    rmSync(p.file(n));
    assert.throws(() => p.inspect(), code("missing-frame", { sourceFrame: n }));
  }
  const swapped = fixture(t);
  const [a, b] = [swapped.file(2), swapped.file(3)].map((f) => readFileSync(f));
  writeFileSync(swapped.file(2), b);
  writeFileSync(swapped.file(3), a);
  assert.throws(
    () => swapped.inspect(),
    (e) => e.code === "reordered-frame" && /listed for 3/.test(e.message),
  );
  const cut = fixture(t);
  truncateSync(cut.file(3), 90);
  assert.throws(() => cut.inspect(), code("stale-frame", { sourceFrame: 3 }));
  // A half-written frame that was already in the manifest fails while binding.
  const half = fixture(t);
  truncateSync(half.file(3), 90);
  rmSync(join(half.root, "plate/plate.sequence.json"));
  const plate = describeSequence("plate", half.plate.path, {
    firstFrame: 1,
    frameCount: 4,
    fps: 30,
  });
  const doc = {
    ...half.docs.mixed,
    assets: [plate, half.docs.mixed.assets[1]],
  };
  assert.throws(() =>
    inspectMedia(doc, half.media.mixed, half.root, { deep: true }),
  );
  const odd = fixture(t);
  ff("-i", src("plate/f_0002.png"), "-vf", "scale=32:18", odd.file(2));
  rmSync(join(odd.root, "plate/plate.sequence.json"));
  const mixedSize = describeSequence("plate", odd.plate.path, {
    firstFrame: 1,
    frameCount: 4,
    fps: 30,
  });
  assert.throws(
    () =>
      odd.inspect({
        ...odd.docs.mixed,
        assets: [mixedSize, odd.docs.mixed.assets[1]],
      }),
    code("wrong-dimensions", { sourceFrame: 2 }),
  );
});

test("a file changed after submission stops the queued command", (t) => {
  for (const change of [
    (p) => copyFileSync(p.file(1), p.file(4)),
    (p) => copyFileSync(src("loud.mp4"), join(p.root, "clip.mp4")),
    (p) => copyFileSync(src("plate/f_0001.png"), join(p.root, "card.png")),
    (p) => copyFileSync(src("b.wav"), join(p.root, "mix.wav")),
  ]) {
    const p = fixture(t);
    p.bind();
    const { fingerprint } = p.check();
    change(p);
    assert.throws(() => p.check(fingerprint), /stale|reordered/i);
    const diagnostic = read(join(p.root, "diagnostic.json"));
    assert.equal(diagnostic.stage, "preflight");
  }
});

test("wrong clocks, sizes and color claims are measured, not trusted", (t) => {
  const p = fixture(t);
  const clip = p.docs.mixed.assets.find((a) => a.id === "clip");
  const claim = (delta) =>
    p.inspect({
      ...p.docs.mixed,
      assets: p.docs.mixed.assets.map((a) =>
        a === clip ? { ...clip, ...delta } : a,
      ),
    });
  claim({});
  for (const [expected, delta] of [
    ["wrong-frame-rate", { frameRate: { numerator: 24, denominator: 1 } }],
    ["wrong-frame-count", { frameCount: 11 }],
    ["wrong-dimensions", { width: 62 }],
    ["wrong-color", { color: { ...clip.color, range: "pc" } }],
    ["stale-asset", { sha256: "sha256:" + "0".repeat(64) }],
  ])
    assert.throws(() => claim(delta), code(expected), expected);
  // The average rate still reads close to 30. The timestamps do not.
  const uneven = join(p.root, "uneven.mp4");
  ff(
    "-i",
    src("clip.mp4"),
    ..."-vf setpts=PTS+gt(N\\,5)*0.02/TB -fps_mode vfr".split(" "),
    uneven,
  );
  const vfr = describeVideo("clip", uneven);
  assert.throws(
    () => claim(vfr),
    (e) => ["variable-frame-rate", "wrong-frame-rate"].includes(e.code),
  );
});

test("alpha intent and sound ownership must be declared", (t) => {
  const p = fixture(t);
  const use = (delta) =>
    p.inspect(p.docs.mixed, { ...p.media.mixed, ...delta });
  assert.throws(
    () => use({ plate: { alpha: "opaque" } }),
    code("alpha-mismatch"),
  );
  assert.throws(() => use({ plate: {} }), code("undeclared-alpha"));
  assert.throws(() => use({ plate: undefined }), code("undeclared-media"));
  assert.throws(
    () => use({ clip: { alpha: "straight" } }),
    code("unsupported-alpha"),
  );
  assert.throws(
    () => p.inspect(p.docs.still, { card: { alpha: "straight" } }),
    code("alpha-mismatch"),
  );
  const loud = fixture(t, { loud: true });
  assert.throws(() => loud.inspect(), code("audio-ownership"));
  loud.inspect(loud.docs.mixed, {
    ...loud.media.mixed,
    clip: { alpha: "opaque", embeddedAudio: "ignored" },
  });
});

test("one translucent frame anywhere breaks an opaque sequence", (t) => {
  const p = fixture(t);
  for (const soft of [null, 1, 3, 4]) {
    const dir = mkdtempSync(join(p.root, "q-"));
    for (let n = 1; n <= 4; n++)
      ff(
        ..."-f lavfi -i".split(" "),
        // A single step below full alpha is already transparency.
        `color=red:size=16x16,format=rgba,geq=r=255:g=0:b=0:a=${n === soft ? 254 : 255}`,
        ..."-frames:v 1".split(" "),
        join(dir, `q_000${n}.png`),
      );
    const asset = describeSequence("q", join(dir, "q_%04d.png"), {
      firstFrame: 1,
      frameCount: 4,
      fps: 30,
    });
    const doc = m.comp(
      { id: "q", width: 16, height: 16, fps: 30, frames: 4 },
      (c) => c.add(m.sequence("plate", asset)),
    );
    const inspect = () => inspectMedia(doc, { q: { alpha: "opaque" } }, dir);
    if (soft === null) assert.equal(inspect()[0].alpha.mode, "opaque");
    else assert.throws(inspect, code("alpha-mismatch", { sourceFrame: soft }));
  }
});

test("hidden alpha and rotation tags are refused before the queue", (t) => {
  const p = fixture(t);
  const inspect = (path) => {
    const asset = describeVideo("clip", path);
    const assets = p.docs.mixed.assets.map((a) =>
      a.id === "clip" ? asset : a,
    );
    return () => p.inspect({ ...p.docs.mixed, assets });
  };
  const clear = join(p.root, "clear.webm");
  ff(
    ..."-f lavfi -i color=red@0.3:size=64x36:rate=30,format=yuva420p".split(
      " ",
    ),
    ..."-frames:v 12 -c:v libvpx-vp9".split(" "),
    ..."-color_primaries bt709 -color_trc bt709 -colorspace bt709".split(" "),
    ..."-color_range tv".split(" "),
    clear,
  );
  // The pixel format alone looks opaque.
  const [stream] = JSON.parse(
    execFileSync("ffprobe", [
      ..."-v error -show_streams -of json".split(" "),
      clear,
    ]),
  ).streams;
  assert.equal(stream.pix_fmt, "yuv420p");
  assert.throws(inspect(clear), code("unsupported-alpha"));
  for (const [name, flags] of [
    ["turned.mp4", ["-display_rotation", "90"]],
    ["flipped.mp4", ["-display_hflip"]],
  ]) {
    const file = join(p.root, name);
    ff(...flags, "-i", src("clip.mp4"), "-c", "copy", file);
    assert.throws(inspect(file), code("unsupported-rotation"), name);
  }
  inspect(join(p.root, "clip.mp4"))();
});

test("premultiplied looking artwork is reported", (t) => {
  const p = fixture(t);
  const dark = join(p.root, "dark.png");
  ff(
    "-i",
    src("plate/f_0001.png"),
    ..."-vf premultiply=inplace=1 -pix_fmt rgba".split(" "),
    dark,
  );
  const asset = describeImage("dark", dark);
  const doc = m.comp(
    { id: "x", width: 64, height: 36, fps: 30, frames: 1 },
    (c) => c.add(m.image("dark", asset, { size: [64, 36] })),
  );
  const [found] = inspectMedia(doc, { dark: { alpha: "straight" } }, p.root);
  assert.equal(found.alpha.maybePremultiplied, true);
});

test("a precomp reports the media it really uses", (t) => {
  const p = fixture(t);
  const inner = {
    id: "inner",
    width: 64,
    height: 36,
    frameCount: 6,
    layers: p.docs.mixed.layers,
  };
  const outer = {
    ...p.docs.mixed,
    precomps: [inner],
    layers: [{ id: "box", type: "precomp", comp: "inner" }],
  };
  const plate = p.inspect(outer).find((a) => a.id === "plate");
  assert.deepEqual(plate.layers[0].scope, ["box"]);
  rmSync(p.file(4));
  assert.throws(() => p.inspect(outer), code("missing-frame"));
});

test("a source shorter than its layer is refused", (t) => {
  const p = fixture(t);
  const doc = globalThis.structuredClone(p.docs.mixed);
  doc.layers.find((l) => l.id === "ghost").outPoint = 6;
  assert.throws(() => p.inspect(doc), code("source-too-short"));
  // Without startFrame the layer would silently skip the first drawing.
  const skipped = globalThis.structuredClone(p.docs.mixed);
  const ghost = skipped.layers.find((l) => l.id === "ghost");
  delete ghost.startFrame;
  assert.throws(() => p.inspect(skipped), code("source-too-short"));
  ghost.outPoint = 4;
  const plate = p.inspect(skipped).find((a) => a.id === "plate");
  assert.equal(plate.layers[0].firstFile, 2);
});

test("a source at another rate or speed must also last", (t) => {
  const p = fixture(t);
  // Twelve frames at 30 fps play for 0.4 s in any composition.
  const clip = p.docs.mixed.assets.find((a) => a.id === "clip");
  const play = (fps, frames, extra = {}) => {
    const doc = m.comp({ id: "x", width: 64, height: 36, fps, frames }, (c) =>
      c.add(m.video("footage", clip)),
    );
    Object.assign(doc.layers[0], extra);
    return () => p.inspect(doc, { clip: { alpha: "opaque" } });
  };
  const short = code("source-too-short", { layer: "footage" });
  play(24, 10)();
  assert.throws(play(24, 11), short);
  play(60, 24)();
  assert.throws(play(60, 25), short);
  play(30, 24, { stretch: 2 })();
  assert.throws(play(30, 12, { stretch: 0.5 }), short);
  // A held picture and an authored remap are choices, not accidents.
  play(30, 90, { holdFrame: 3 })();
  play(30, 90, { timeRemap: 0 })();
  assert.throws(play(30, 90, { holdFrame: 12 }), short);
});

// Stand-in stages let the dependency rules run without the render lease.
function finish(root) {
  const map = read(join(root, "source-map.json"));
  for (const id of map.jobs) {
    const keys = stageKeys(map, map.tools, id),
      frames = join(root, id, "frames"),
      proof = join(root, id, "proof");
    mkdirSync(frames);
    const files = Array.from({ length: map.maps[id].frames }, (_, i) => {
      const name = "frame_" + String(i).padStart(6, "0") + ".png";
      writeFileSync(join(frames, name), id + i);
      return [name, digest(join(frames, name))];
    });
    write(join(frames, "input.json"), {
      fingerprint: keys.frames,
      hash: digest(join(root, id, "composition.json")),
      files,
    });
    mkdirSync(proof);
    writeFileSync(join(proof, "preview.mp4"), id);
    write(join(proof, "verified.json"), {
      fingerprint: keys.proof,
      frames: digest(join(frames, "input.json")),
      output: digest(join(proof, "preview.mp4")),
    });
  }
}
function revise(t, p, change) {
  const next = mkdtempSync(join(base, "n-"));
  for (const id of ["mixed", "still"]) {
    mkdirSync(join(next, id));
    copyFileSync(
      join(p.root, id, "composition.json"),
      join(next, id, "composition.json"),
    );
  }
  copyFileSync(join(p.root, "mix.wav"), join(next, "mix.wav"));
  write(join(next, "jobs.json"), p.jobs);
  change(next);
  const node = (script, ...args) =>
    execFileSync(process.execPath, [
      join(import.meta.dirname, script),
      ...args,
    ]);
  node("bind.mjs", process.env.V, next);
  node("runner.mjs", "check", process.env.V, next);
  return next;
}
test("new sound keeps every picture and rebuilds only its own delivery", (t) => {
  const p = fixture(t);
  p.bind();
  p.check();
  finish(p.root);
  const next = revise(t, p, (dir) =>
    copyFileSync(src("b.wav"), join(dir, "mix.wav")),
  );
  assert.deepEqual(reuse(p.root, next), {
    mixed: ["frames"],
    still: ["frames", "proof"],
  });
  assert.ok(!existsSync(join(next, "mixed/proof")));
  const status = JSON.parse(
    execFileSync(process.execPath, [
      join(import.meta.dirname, "runner.mjs"),
      "check",
      process.env.V,
      next,
    ]),
  );
  assert.equal(status.complete, false);
});
test("one changed plate frame invalidates only the jobs that use it", (t) => {
  const p = fixture(t);
  p.bind();
  p.check();
  finish(p.root);
  const next = revise(t, p, (dir) => {
    copyFileSync(p.file(1), p.file(4));
    rmSync(join(p.root, "plate/plate.sequence.json"));
    const plate = describeSequence("plate", p.plate.path, {
      firstFrame: 1,
      frameCount: 4,
      fps: 30,
    });
    const file = join(dir, "mixed/composition.json"),
      doc = read(file);
    doc.assets = doc.assets.map((a) => (a.id === "plate" ? plate : a));
    writeFileSync(file, JSON.stringify(doc));
  });
  assert.deepEqual(reuse(p.root, next), {
    mixed: [],
    still: ["frames", "proof"],
  });
});
test("damaged earlier stages and partial takes are never reused", (t) => {
  const p = fixture(t);
  p.bind();
  p.check();
  finish(p.root);
  const next = revise(t, p, () => {});
  writeFileSync(join(p.root, "still/frames/frame_000002.png"), "damaged");
  assert.throws(() => reuse(p.root, next), /frame 2 changed/);
  // An interrupted take has another name and is not a stage.
  const fresh = revise(t, p, (dir) => mkdirSync(join(dir, "mixed/take-half")));
  assert.ok(!existsSync(join(fresh, "mixed/frames")));
});
test("layout rules run inside version 2 projects", (t) => {
  const rule = (rect) => {
    const p = fixture(t);
    p.jobs[1].bounds = [{ layer: "photo", rect }];
    writeFileSync(join(p.root, "jobs.json"), JSON.stringify(p.jobs));
    p.bind();
    return p;
  };
  const good = rule([0, 0, 64, 36]);
  good.check();
  const [report] = read(join(good.root, "source-map.json")).maps.still.layout;
  assert.equal(report.status, "pass");
  const bad = rule([0, 0, 60, 36]);
  assert.throws(() => bad.check(), /outside-bounds/);
  const diagnostic = read(join(bad.root, "diagnostic.json"));
  assert.equal(diagnostic.report.worst.overflow, 4);
});
test("a draft that failed to bind can be corrected in place", async () => {
  const { fontAsset } = await load(process.env.V);
  const font = await fontAsset(
    "display",
    join(
      process.env.V,
      "tools/editorial-titles-runtime/fonts/ibm-plex-sans-thai-bold.ttf",
    ),
    { weight: "700" },
  );
  const root = mkdtempSync(join(base, "b-"));
  for (const id of ["title", "other"]) {
    mkdirSync(join(root, id));
    write(
      join(root, id, "composition.json"),
      m.comp(
        { id, width: 64, height: 36, fps: 30, frames: 2, assets: [font] },
        (c) =>
          c.add(
            m
              .text("Hi", { id: "word", fontAsset: font.id, fontSize: 12 })
              .at(8, 20),
          ),
      ),
    );
  }
  const bounds = [{ layer: "word", rect: [0, 0, 64, 36] }];
  const draft = (media) =>
    writeFileSync(
      join(root, "jobs.json"),
      JSON.stringify([
        { id: "title", media: {}, bounds },
        { id: "other", media },
      ]),
    );
  const bind = () =>
    execFileSync(
      process.execPath,
      [join(import.meta.dirname, "bind.mjs"), process.env.V, root],
      { stdio: "pipe" },
    );
  draft({ typo: { alpha: "opaque" } });
  assert.throws(bind, /unknown-asset|not in the composition/);
  assert.ok(!existsSync(join(root, "title/measure.json")));
  draft({});
  bind();
  const [title] = read(join(root, "project.json")).jobs;
  assert.equal(title.measure, digest(join(root, "title/measure.json")));
});
test("version 1 projects keep refusing media", (t) => {
  const p = fixture(t);
  writeFileSync(join(p.root, "jobs.json"), JSON.stringify([{ id: "still" }]));
  p.bind();
  assert.equal(read(join(p.root, "project.json")).version, 1);
  assert.throws(() => p.check(), /only bound font assets/);
});
