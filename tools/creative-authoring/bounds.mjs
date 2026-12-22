// Compute where layers really are on every active frame. The renderer supplies
// parents, rotation, repeaters, strokes, paths and effect growth. This file adds
// measured text ink, groups, gaps between layers and an honest verdict when the
// geometry cannot settle what is visible.
import { CueError } from "./cue-window.mjs";

const epsilon = 1e-6;
const isRect = (r) =>
  Array.isArray(r) &&
  r.length === 4 &&
  r.every(Number.isFinite) &&
  r[2] > r[0] &&
  r[3] > r[1];
const fail = (code, message, details) => {
  throw new CueError(code, message, details);
};

// `comp measure` output to renderer bounds. Ink includes Thai vowels and tone
// marks. Animated type uses its larger motion envelope.
export function textBounds(doc, measurement) {
  const animated = new Set(
    [doc, ...(doc.precomps ?? [])].flatMap((scope) =>
      (scope.textAnimators ?? []).map((a) => a.target ?? a.node ?? a.layer),
    ),
  );
  return Object.fromEntries(
    (measurement?.layers ?? []).map((l) => [
      l.key,
      l.states.map((s) => (animated.has(l.layer) ? s.motionBounds : s.ink)),
    ]),
  );
}
const runs = (frames) => {
  const out = [];
  for (const f of frames)
    if (out.length && out.at(-1)[1] === f) out.at(-1)[1] = f + 1;
    else out.push([f, f + 1]);
  return out;
};
const union = (a, b) =>
  a && {
    left: Math.min(a.left, b.left),
    top: Math.min(a.top, b.top),
    right: Math.max(a.right, b.right),
    bottom: Math.max(a.bottom, b.bottom),
  };
const px = (n) => Math.round(n * 1000) / 1000;

// The renderer reports no bounds for effects that paint new content, because
// culling must not trust them. A drop shadow has a known reach (offset plus
// three times its blur, plus one pixel), so add that to the plain artwork.
const shadowName = "light.drop-shadow";
function shadowed(box, effects) {
  let out = box;
  for (const { effect, enabled, params } of effects) {
    if (effect !== shadowName || !enabled || params.opacity === 0) continue;
    const [x, y] = params.offset,
      r = Math.ceil(params.blur * 3) + 1;
    out = union(out, {
      left: out.left + x - r,
      top: out.top + y - r,
      right: out.right + x + r,
      bottom: out.bottom + y + r,
    });
  }
  return out;
}
function frames(doc, renderer, options) {
  const hasShadow = (l) => l.effects?.some((e) => e.effect === shadowName);
  const plain = doc.layers.some(hasShadow) && {
    ...doc,
    layers: doc.layers.map((l) =>
      hasShadow(l)
        ? { ...l, effects: l.effects.filter((e) => e.effect !== shadowName) }
        : l,
    ),
  };
  const cache = new Map();
  return (f) => {
    if (!cache.has(f)) {
      const { layers } = renderer.evaluateComp(doc, f, options);
      const bare = plain && renderer.evaluateComp(plain, f, options).layers;
      cache.set(
        f,
        layers.map((s, i) =>
          !s.bounds && bare && bare[i].bounds
            ? { ...s, bounds: shadowed(bare[i].bounds, s.effects) }
            : s,
        ),
      );
    }
    return cache.get(f);
  };
}
// A group is a null layer. Its extent is every drawable descendant.
function members(doc, id) {
  const found = [id],
    children = [];
  for (let i = 0; i < found.length; i++)
    for (const l of doc.layers)
      if (l.parent === found[i] && !found.includes(l.id)) {
        found.push(l.id);
        if (l.type !== "null") children.push(l.id);
      }
  return children;
}
function subject(doc, id) {
  const layer = doc.layers.find((l) => l.id === id);
  if (!layer)
    fail("unknown-layer", "bounds rule names a missing layer " + id, {
      layer: id,
    });
  if (layer.type !== "null") return [id];
  const parts = members(doc, id);
  if (!parts.length)
    fail("unknown-layer", `group ${id} has no drawable layers`, { layer: id });
  return parts;
}
// null when hidden. `limit` when no extent can be computed.
function extent(states, id) {
  const s = states.find((x) => x.id === id);
  if (!s.visible || s.opacity === 0 || s.transform.opacity === 0) return null;
  const { layer } = s;
  if (layer.threeD || layer.native3D) return { limit: "3D projection" };
  if (!s.bounds)
    return {
      limit: s.effects.some((e) => e.enabled)
        ? "effect extent " + s.effects.map((e) => e.effect).join(", ")
        : layer.type === "text"
          ? "text was not measured"
          : layer.type,
    };
  if (layer.type === "precomp") return { limit: "precomp contents" };
  return {
    box: s.bounds,
    // A mask or matte can only remove picture, never add it.
    cropped: Boolean(s.masks?.length || layer.trackMatte),
    // The shutter smear reaches past the position sampled at the frame.
    ...(layer.motionBlur && { smear: true }),
  };
}
// `firm` holds only what surely shows. More members can only grow an extent or
// close a gap, so a rule broken by the firm part is broken whatever the rest is.
function combined(states, ids) {
  const parts = ids.map((id) => extent(states, id)).filter(Boolean);
  if (!parts.length) return null;
  const join = (list) =>
    list.reduce((box, e) => (box ? union(box, e.box) : e.box), null);
  const known = parts.filter((e) => !e.limit);
  return {
    firm: join(known.filter((e) => !e.cropped)),
    box: join(known),
    limit: parts.find((e) => e.limit)?.limit,
    smear: known.some((e) => e.smear),
  };
}
function window(doc, ids, local) {
  const own = ids.map((id) => {
    const l = doc.layers.find((x) => x.id === id);
    return [l.inPoint ?? 0, l.outPoint ?? doc.frameCount];
  });
  const range = local ?? [
    Math.min(...own.map((r) => r[0])),
    Math.max(...own.map((r) => r[1])),
  ];
  if (
    !Array.isArray(range) ||
    !range.every(Number.isSafeInteger) ||
    range[0] < 0 ||
    range[0] >= range[1] ||
    range[1] > doc.frameCount
  )
    fail("invalid-range", `bounds range [${range}) is outside the composition`);
  return range;
}
const fields = (rule, allowed) => {
  for (const key of Object.keys(rule))
    if (!allowed.includes(key))
      fail("unknown-field", "unknown bounds field " + key);
};

// Rules: {layer, rect} keeps a layer or group inside a rectangle.
// {layers: [a, b], gap} keeps two subjects apart. {layer, bleed: "reason"}
// records intentional overscan. `local` narrows any rule to a frame range.
export function checkLayout(doc, rules, renderer, options = {}) {
  const at = frames(doc, renderer, options);
  return rules.map((rule) => {
    const pair = Object.hasOwn(rule, "layers");
    const name = pair ? rule.layers.join(" / ") : rule.layer;
    const base = {
      subject: name,
      ...(rule.cue && { cue: rule.cue }),
    };
    if (rule.bleed !== undefined) {
      fields(rule, ["layer", "bleed", "cue"]);
      if (typeof rule.bleed !== "string" || rule.bleed.trim().length < 3)
        fail("missing-reason", `full bleed on ${name} needs a reason`);
      subject(doc, rule.layer);
      return { ...base, status: "exempt", reason: rule.bleed };
    }
    let test, groups;
    if (pair) {
      fields(rule, ["layers", "gap", "local", "cue"]);
      if (rule.layers.length !== 2 || !(rule.gap >= 0))
        fail("invalid-rule", `${name}: name two layers and a gap >= 0`);
      groups = rule.layers.map((id) => subject(doc, id));
      test = ([a, b]) => {
        const dx = Math.max(a.left - b.right, b.left - a.right),
          dy = Math.max(a.top - b.bottom, b.top - a.bottom);
        const gap = Math.max(dx, dy);
        return gap + epsilon < rule.gap
          ? { overflow: rule.gap - gap, side: "gap", actual: [a, b] }
          : null;
      };
    } else {
      fields(rule, ["layer", "rect", "local", "cue"]);
      if (!isRect(rule.rect))
        fail("invalid-rule", name + ": invalid rectangle");
      const [left, top, right, bottom] = rule.rect;
      groups = [subject(doc, rule.layer)];
      test = ([a]) => {
        const over = {
          left: left - a.left,
          top: top - a.top,
          right: a.right - right,
          bottom: a.bottom - bottom,
        };
        const [side, overflow] = Object.entries(over).sort(
          (x, y) => y[1] - x[1],
        )[0];
        return overflow > epsilon ? { overflow, side, actual: a } : null;
      };
    }
    const [first, last] = window(doc, groups.flat(), rule.local);
    const bad = [],
      cropped = [],
      limits = new Map();
    let worst = null,
      hidden = null,
      active = 0;
    const deeper = (old, hit, frame) =>
      !old || hit.overflow > old.overflow ? { frame, ...hit } : old;
    for (let f = first; f < last; f++) {
      const found = groups.map((ids) => combined(at(f), ids));
      if (found.some((e) => !e)) continue;
      active++;
      const proven =
        found.every((e) => e.firm) && test(found.map((e) => e.firm));
      if (proven) {
        bad.push(f);
        worst = deeper(worst, proven, f);
        continue;
      }
      const limit = found.find((e) => e.limit)?.limit;
      if (limit) {
        limits.set(limit, [...(limits.get(limit) ?? []), f]);
        continue;
      }
      const hit = test(found.map((e) => e.box));
      if (hit) {
        cropped.push(f);
        hidden = deeper(hidden, hit, f);
      } else if (found.some((e) => e.smear))
        limits.set("motion blur", [...(limits.get("motion blur") ?? []), f]);
    }
    const detail = {
      ...base,
      frames: [first, last],
      ...(rule.rect && { expected: rule.rect }),
    };
    const report = (hit) => ({
      worst: {
        ...hit,
        overflow: px(hit.overflow),
        actual: [hit.actual]
          .flat()
          .map((b) => [b.left, b.top, b.right, b.bottom].map(px)),
      },
    });
    const around = (list) =>
      [...new Set(runs(list).flatMap(([a, b]) => [a - 1, a, b - 1, b]))].filter(
        (f) => f >= 0 && f < doc.frameCount,
      );
    if (bad.length)
      return {
        ...detail,
        status: "fail",
        violations: runs(bad),
        ...report(worst),
        inspect: around([worst.frame]),
      };
    // Geometry leaves the rectangle but a mask may hide it, or no geometry
    // exists. Say so and name the frames that need a picture.
    if (cropped.length || limits.size) {
      const review = [...cropped, ...[...limits.values()].flat()].sort(
        (a, b) => a - b,
      );
      return {
        ...detail,
        status: "unsupported",
        reasons: [
          ...(cropped.length ? ["masked or matted overflow"] : []),
          ...limits.keys(),
        ],
        review: runs(review),
        ...(cropped.length && report(hidden)),
        inspect: around(review),
      };
    }
    if (!active)
      return { ...detail, status: "unsupported", reasons: ["never visible"] };
    return { ...detail, status: "pass", active };
  });
}

// Throw on the first proven violation. Undecided rules stay in the result.
export function requireLayout(reports) {
  const bad = reports.find((r) => r.status === "fail");
  if (bad)
    fail(
      "outside-bounds",
      `${bad.subject} ${bad.worst.side === "gap" ? "is too close" : "outside bounds"} at frame ${bad.worst.frame} by ${bad.worst.overflow} px`,
      { report: bad },
    );
  return reports;
}
