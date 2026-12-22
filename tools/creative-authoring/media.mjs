// Measured picture inputs for project version 2. Every claim in a composition
// is checked against the actual files here, before a job can enter the queue.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  readSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { CueError } from "./cue-window.mjs";
import { digest, hash, run } from "./runtime.mjs";

const fail = (code, asset, message, details = {}) => {
  throw new CueError(code, `asset ${asset}: ${message}`, { asset, ...details });
};
const srgb = {
  primaries: "bt709",
  transfer: "iec61966-2-1",
  matrix: "gbr",
  range: "pc",
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// PNG header: size, 8-bit RGB or RGBA. Cheap enough for every sequence frame.
export function pngHeader(file, asset) {
  const head = globalThis.Buffer.alloc(33);
  const fd = openSync(file, "r");
  try {
    readSync(fd, head, 0, 33, 0);
  } finally {
    closeSync(fd);
  }
  if (
    head.toString("latin1", 1, 4) !== "PNG" ||
    head.toString("latin1", 12, 16) !== "IHDR"
  )
    fail("invalid-image", asset, basename(file) + " is not a PNG");
  const [depth, type] = [head[24], head[25]];
  if (depth !== 8 || ![2, 6].includes(type))
    fail(
      "unsupported-pixels",
      asset,
      `${basename(file)} needs 8-bit RGB or RGBA, found depth ${depth} type ${type}`,
    );
  return {
    width: head.readUInt32BE(16),
    height: head.readUInt32BE(20),
    alpha: type === 6,
  };
}
const rgba = (file) =>
  execFileSync(
    "ffmpeg",
    [
      ..."-v error -xerror -nostdin -i".split(" "),
      file,
      ..."-frames:v 1 -f rawvideo -pix_fmt rgba -".split(" "),
    ],
    { maxBuffer: 2 ** 30 },
  );
// PNG alpha is straight by definition, so premultiplied artwork cannot declare
// itself. Report the tell-tale: no translucent pixel is brighter than its alpha.
export function measureAlpha(file) {
  const px = rgba(file);
  let translucent = 0,
    transparent = 0,
    brighter = 0;
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3];
    if (a === 0) transparent++;
    else if (a < 255) {
      translucent++;
      if (Math.max(px[i], px[i + 1], px[i + 2]) > a) brighter++;
    }
  }
  return {
    transparent,
    translucent,
    maybePremultiplied: translucent > 0 && brighter === 0,
  };
}
function checkAlpha(asset, mode, header, sample) {
  if (!["straight", "opaque"].includes(mode))
    fail("undeclared-alpha", asset, "declare alpha as straight or opaque");
  if (mode === "straight" && !header.alpha)
    fail(
      "alpha-mismatch",
      asset,
      "declared straight alpha has no alpha channel",
    );
  if (!header.alpha) return { mode, maybePremultiplied: false };
  const found = measureAlpha(sample);
  if (mode === "opaque" && found.transparent + found.translucent)
    fail("alpha-mismatch", asset, "declared opaque but contains transparency");
  return { mode, maybePremultiplied: found.maybePremultiplied };
}
// One pass over a numbered sequence. Returns the lowest alpha of every frame.
const lowestAlpha = (pattern, first, count) =>
  run(
    "ffmpeg",
    ..."-v error -xerror -nostdin -start_number".split(" "),
    String(first),
    "-i",
    pattern,
    "-frames:v",
    String(count),
    "-vf",
    "alphaextract,format=gray,signalstats,metadata=print:key=lavfi.signalstats.YMIN:file=-",
    ..."-f null -".split(" "),
  )
    .split("\n")
    .filter((line) => line.startsWith("lavfi.signalstats.YMIN="))
    .map((line) => Number(line.split("=")[1]));
export const framePath = (pattern, number) =>
  pattern.replace(/%0?(\d*)d/, (_, width) =>
    String(number).padStart(Number(width || 0), "0"),
  );

function inspectImage(a, use, path, deep) {
  const sha256 = digest(path);
  if (a.sha256 !== "sha256:" + sha256)
    fail("stale-asset", a.id, "file does not match its SHA-256");
  const header = pngHeader(path, a.id);
  if (header.width !== a.width || header.height !== a.height)
    fail(
      "wrong-dimensions",
      a.id,
      `declares ${a.width}x${a.height}, file is ${header.width}x${header.height}`,
    );
  if (deep) rgba(path);
  return { sha256, alpha: checkAlpha(a.id, use.alpha, header, path) };
}
function inspectSequence(a, use, path, resolvePath, deep) {
  const manifest = resolvePath(a.manifestPath);
  if (!existsSync(manifest)) fail("missing-file", a.id, "no manifest file");
  const sha256 = digest(manifest);
  if (a.sha256 !== "sha256:" + sha256)
    fail("stale-asset", a.id, "manifest does not match its SHA-256");
  const listed = JSON.parse(readFileSync(manifest, "utf8")).frames;
  if (!Array.isArray(listed) || listed.length !== a.frameCount)
    fail(
      "wrong-frame-count",
      a.id,
      `declares ${a.frameCount} frames, manifest lists ${listed?.length}`,
    );
  if (!same(a.color, srgb))
    fail("wrong-color", a.id, "PNG sequences must declare full-range sRGB");
  if (!/%0?\d*d/.test(path))
    fail("invalid-pattern", a.id, "path needs one %04d style frame number");
  let first;
  for (const [i, expected] of listed.entries()) {
    const number = a.firstFrame + i,
      file = framePath(path, number);
    if (!existsSync(file))
      fail("missing-frame", a.id, `frame ${number} is missing`, {
        file: basename(file),
        sourceFrame: number,
      });
    const actual = "sha256:" + digest(file);
    if (actual !== expected) {
      const other = listed.indexOf(actual);
      fail(
        other < 0 ? "stale-frame" : "reordered-frame",
        a.id,
        other < 0
          ? `frame ${number} changed`
          : `frame ${number} holds the picture listed for ${a.firstFrame + other}`,
        { file: basename(file), sourceFrame: number },
      );
    }
    const header = pngHeader(file, a.id);
    if (header.width !== a.width || header.height !== a.height)
      fail(
        "wrong-dimensions",
        a.id,
        `frame ${number} is ${header.width}x${header.height}, declared ${a.width}x${a.height}`,
        { sourceFrame: number },
      );
    first ??= header;
    if (header.alpha !== first.alpha)
      fail("alpha-mismatch", a.id, `frame ${number} changes its alpha channel`);
    if (deep) rgba(file);
  }
  if (use.alpha === "opaque" && first.alpha) {
    const alpha = lowestAlpha(path, a.firstFrame, listed.length);
    const bad = alpha.findIndex((x) => x < 255);
    if (bad >= 0 || alpha.length !== listed.length)
      fail(
        "alpha-mismatch",
        a.id,
        `declared opaque but frame ${a.firstFrame + (bad < 0 ? alpha.length : bad)} contains transparency or cannot be read`,
        { sourceFrame: a.firstFrame + (bad < 0 ? alpha.length : bad) },
      );
  }
  // One frame is enough for the premultiplied hint, which is never a verdict.
  const middle = framePath(path, a.firstFrame + (listed.length >> 1));
  return {
    sha256,
    frames: [a.firstFrame, a.firstFrame + listed.length],
    alpha: checkAlpha(a.id, use.alpha, first, middle),
  };
}
function readVideo(path) {
  return JSON.parse(
    run(
      "ffprobe",
      ..."-v error -count_frames -show_streams -show_entries packet=stream_index,pts -of json".split(
        " ",
      ),
      path,
    ),
  );
}
const colorOf = (v) => ({
  primaries: v.color_primaries ?? "unspecified",
  transfer: v.color_transfer ?? "unspecified",
  matrix: v.color_space ?? "unspecified",
  range: v.color_range ?? "unspecified",
});
// The renderer accepts only an identity display matrix.
const upright = "65536,0,0,0,65536,0,0,0,1073741824";
const matrixOf = (text) =>
  text
    .split("\n")
    .flatMap((line) => line.split(":")[1]?.match(/-?\d+/g) ?? [])
    .map(Number)
    .join();
function inspectVideo(a, use, path) {
  const sha256 = digest(path);
  if (a.sha256 !== "sha256:" + sha256)
    fail("stale-asset", a.id, "file does not match its SHA-256");
  const { streams, packets } = readVideo(path);
  const picture = streams.filter((s) => s.codec_type === "video"),
    sound = streams.filter((s) => s.codec_type === "audio");
  if (picture.length !== 1)
    fail("unsupported-video", a.id, "expected one picture stream");
  const [v] = picture;
  if (v.width !== a.width || v.height !== a.height)
    fail(
      "wrong-dimensions",
      a.id,
      `declares ${a.width}x${a.height}, file is ${v.width}x${v.height}`,
    );
  const rate = a.frameRate.numerator + "/" + a.frameRate.denominator;
  if (v.r_frame_rate !== rate || v.avg_frame_rate !== rate)
    fail(
      "wrong-frame-rate",
      a.id,
      `declares ${rate}, file reports ${v.r_frame_rate} and average ${v.avg_frame_rate}`,
    );
  if (Number(v.nb_read_frames) !== a.frameCount)
    fail(
      "wrong-frame-count",
      a.id,
      `declares ${a.frameCount}, decoded ${v.nb_read_frames}`,
    );
  const pts = packets
    .filter((p) => p.stream_index === v.index)
    .map((p) => Number(p.pts))
    .sort((x, y) => x - y);
  const [num, den] = v.time_base.split("/").map(Number);
  const tick = (i) =>
    (i * a.frameRate.denominator * den) / (a.frameRate.numerator * num);
  const bad = pts.findIndex((p, i) => Math.abs(p - pts[0] - tick(i)) > 1);
  if (pts.length !== a.frameCount || bad >= 0)
    fail("variable-frame-rate", a.id, `uneven timestamp at frame ${bad}`, {
      sourceFrame: bad,
    });
  if (Number(v.start_time) !== 0)
    fail("nonzero-start", a.id, "picture must start at zero");
  if (
    Number(v.tags?.rotate ?? 0) % 360 ||
    v.side_data_list?.some(
      (d) => d.displaymatrix && matrixOf(d.displaymatrix) !== upright,
    )
  )
    fail(
      "unsupported-rotation",
      a.id,
      "carries a rotation or flip tag. Re-encode it upright first",
    );
  if (!["1:1", "0:1", undefined].includes(v.sample_aspect_ratio))
    fail("unsupported-pixels", a.id, "normalize nonsquare pixels first");
  if (!same(colorOf(v), a.color))
    fail(
      "wrong-color",
      a.id,
      `declares ${Object.values(a.color)}, file is ${Object.values(colorOf(v))}`,
    );
  if (
    use.alpha !== "opaque" ||
    /^(yuva|.*rgba|bgra|argb|abgr|gbrap|ya\d|ayuv|vuya|pal8)/.test(v.pix_fmt) ||
    // WebM keeps alpha in a second stream that the pixel format never shows.
    Object.entries(v.tags ?? {}).some(
      ([k, x]) => k.toLowerCase() === "alpha_mode" && x === "1",
    )
  )
    fail(
      "unsupported-alpha",
      a.id,
      "video must be opaque. Use a PNG sequence for transparency",
    );
  if (sound.length && use.embeddedAudio !== "ignored")
    fail(
      "audio-ownership",
      a.id,
      "contains sound. Declare embeddedAudio ignored, the job WAV owns all sound",
    );
  return { sha256, alpha: { mode: "opaque", maybePremultiplied: false } };
}

// Every asset name used by a layer, including inside reachable precomps.
export function mediaUses(doc) {
  const precomps = new Map((doc.precomps ?? []).map((p) => [p.id, p]));
  const uses = [];
  const names = (value, key = "") =>
    typeof value === "string"
      ? /assets?$|^fallbacks$/i.test(key)
        ? [value]
        : []
      : Array.isArray(value)
        ? value.flatMap((x) => names(x, key))
        : value && typeof value === "object"
          ? Object.entries(value).flatMap(([k, x]) => names(x, k))
          : [];
  function walk(scope, path, seen) {
    for (const layer of scope.layers) {
      for (const asset of new Set(names(layer)))
        uses.push({
          asset,
          layer: layer.id,
          scope: path,
          node: layer,
          comp: scope,
        });
      if (layer.type !== "precomp") continue;
      const inner = precomps.get(layer.comp);
      assert.ok(inner, "missing precomp " + layer.comp);
      assert.ok(!seen.includes(layer.comp), "recursive precomp " + layer.comp);
      walk(inner, [...path, layer.id], [...seen, layer.comp]);
    }
  }
  walk(doc, [], []);
  return uses;
}

const kinds = ["image", "sequence", "video"];
// `declared` carries facts a file cannot prove: alpha intent and sound owner.
// Returns records that go into the source map and every dependent fingerprint.
export function inspectMedia(doc, declared, folder, { deep = false } = {}) {
  const at = (p) => (isAbsolute(p) ? p : join(folder, p));
  const uses = mediaUses(doc);
  const names = new Set(doc.assets.map((a) => a.id));
  for (const id of Object.keys(declared))
    if (!names.has(id)) fail("unknown-asset", id, "is not in the composition");
  return doc.assets.map((a) => {
    const users = uses.filter((u) => u.asset === a.id);
    if (a.type !== "font" && !kinds.includes(a.type))
      fail(
        "unsupported-asset",
        a.id,
        `${a.type} is not supported by project version 2`,
      );
    const path = at(a.path);
    if (a.type !== "sequence" && !existsSync(path))
      fail("missing-file", a.id, "file is missing");
    if (a.type === "font") {
      const sha256 = digest(path);
      if (a.sha256 !== "sha256:" + sha256)
        fail("stale-asset", a.id, "file does not match its SHA-256");
      return { id: a.id, type: a.type, sha256 };
    }
    const use = declared[a.id];
    if (!use)
      fail(
        "undeclared-media",
        a.id,
        "declare it by ID in the job's media object",
      );
    for (const key of Object.keys(use))
      if (!["alpha", "embeddedAudio"].includes(key))
        fail("unknown-field", a.id, "unknown media field " + key);
    const facts =
      a.type === "image"
        ? inspectImage(a, use, path, deep)
        : a.type === "sequence"
          ? inspectSequence(a, use, path, at, deep)
          : inspectVideo(a, use, path);
    const layers = users.map(({ layer, scope, node, comp }) => {
      const local = [node.inPoint ?? 0, node.outPoint ?? comp.frameCount];
      const row = { layer, scope, local };
      if (a.type === "image") return row;
      const first = node.sourceInFrame ?? 0,
        end = node.sourceOutFrame ?? a.frameCount;
      if (first < 0 || end > a.frameCount || first >= end)
        fail("source-overrun", a.id, `layer ${layer} trims [${first}, ${end})`);
      const rate = a.frameRate.numerator / a.frameRate.denominator,
        fps = comp.fps ?? doc.fps;
      const native =
        node.timeRemap === undefined &&
        node.holdFrame === undefined &&
        (node.stretch ?? 1) === 1 &&
        rate === fps;
      // Source frame 0 plays at startFrame, which defaults to composition frame
      // 0 even when the layer appears later.
      const origin = node.startFrame ?? 0;
      // The renderer's own clock. It holds the last picture when a source runs
      // out, which looks like a freeze. An authored remap is left to the author.
      const sourceFrame = (f) => {
        const content = node.holdFrame ?? (f - origin) / (node.stretch ?? 1);
        return Math.floor(
          Math.round(((content * rate) / fps) * 2 ** 32) / 2 ** 32,
        );
      };
      const shown = [local[0], local[1] - 1]
        .map(sourceFrame)
        .sort((x, y) => x - y);
      if (
        node.timeRemap === undefined &&
        (shown[0] < 0 || shown[1] >= end - first)
      )
        fail(
          "source-too-short",
          a.id,
          `layer ${layer} needs source frames [${shown[0]},${shown[1] + 1}) of [0, ${end - first}). Check startFrame, inPoint and outPoint`,
          { layer },
        );
      return {
        ...row,
        source: [first, end],
        // Physical number shown at the first visible frame, when 1:1.
        firstFile: native ? (a.firstFrame ?? 0) + first + shown[0] : null,
      };
    });
    return { id: a.id, type: a.type, ...facts, layers };
  });
}

// Describe files once from measurements, so authors never type metadata.
export function describeImage(id, path) {
  const { width, height } = pngHeader(path, id);
  return {
    id,
    type: "image",
    path,
    sha256: "sha256:" + digest(path),
    width,
    height,
  };
}
export function describeSequence(id, pattern, { firstFrame, frameCount, fps }) {
  const frames = [];
  for (let i = 0; i < frameCount; i++) {
    const file = framePath(pattern, firstFrame + i);
    if (!existsSync(file))
      fail("missing-frame", id, `frame ${firstFrame + i} is missing`);
    frames.push("sha256:" + digest(file));
  }
  const { width, height } = pngHeader(framePath(pattern, firstFrame), id);
  const text = JSON.stringify({
    schemaVersion: "composition-sequence-1",
    frames,
  });
  const manifestPath = join(dirname(pattern), id + ".sequence.json");
  if (!existsSync(manifestPath))
    writeFileSync(manifestPath, text, { flag: "wx" });
  else if (digest(manifestPath) !== hash(text))
    fail(
      "stale-asset",
      id,
      "an older manifest exists. Use a new version folder",
    );
  return {
    id,
    type: "sequence",
    path: pattern,
    manifestPath,
    sha256: "sha256:" + hash(text),
    firstFrame,
    frameCount,
    width,
    height,
    frameRate: { numerator: fps, denominator: 1 },
    color: srgb,
  };
}
export function describeVideo(id, path) {
  const { streams } = readVideo(path);
  const v = streams.find((s) => s.codec_type === "video");
  if (!v) fail("unsupported-video", id, "has no picture stream");
  const [numerator, denominator] = v.r_frame_rate.split("/").map(Number);
  return {
    id,
    type: "video",
    path,
    sha256: "sha256:" + digest(path),
    width: v.width,
    height: v.height,
    frameCount: Number(v.nb_read_frames),
    frameRate: { numerator, denominator },
    color: colorOf(v),
  };
}
