// Rank routes for one request. No filesystem and no library access here.
import assert from "node:assert/strict";
import { effects, readIntent, repetition, sharedAmounts } from "./intent.mjs";
import { evidence, routes } from "./routes.mjs";

const known = ["text-motion", ...Object.keys(effects)];
export function match(request) {
  const {
    brief = "",
    task,
    forbid = [],
    assets,
    textFree = false,
    recent = [],
  } = request;
  assert.ok(typeof brief === "string", "expected a brief");
  assert.ok(brief.trim() || task, "expected a brief or a task");
  for (const name of forbid)
    assert.ok(known.includes(name), "unknown constraint " + name);
  if (task !== undefined)
    assert.ok(
      routes.some((r) => r.id === task),
      "unknown task " + task,
    );
  const intent = readIntent(brief || " ");
  const banned = new Set([...intent.forbid, ...forbid]);
  const noText = textFree || banned.has("text");
  const excluded = [],
    options = [];
  // Speech repeated in the script is evidence for emphasis, not an order.
  const repeated = !brief ? false : repetition(intent.positive);
  const amounts = sharedAmounts(intent.direction);
  for (const [order, route] of routes.entries()) {
    const total = (list = [], text) =>
      list.reduce((n, [w, re]) => n + (re.test(text) ? w : 0), 0);
    let score =
      total(route.signals, intent.positive) +
      total(route.literal, intent.direction);
    if (route.id === "KT05" && repeated) score += 2;
    if (route.quantity && amounts >= 2) score += 2;
    if (route.quantity === 1 && amounts === 1) score += 1;
    if (task === route.id) score += 10;
    const stop = (by) => excluded.push({ id: route.id, by });
    if (score < 2) {
      // Named only inside a prohibition. Report it so the caller sees why.
      if (
        intent.forbid.length &&
        score + total(route.signals, intent.direction) >= 2 &&
        route.uses.some((x) => banned.has(x))
      )
        stop("prohibited in the brief");
      continue;
    }
    if (noText && route.text === true) {
      stop("no on-screen text");
      continue;
    }
    if (banned.has("motion") && route.id !== "hold") {
      stop("no motion");
      continue;
    }
    if (
      banned.has("text-motion") &&
      (route.text === true || route.id === "hold")
    ) {
      stop("text stays still");
      continue;
    }
    let treatments = null;
    if (route.treatments) {
      treatments = Object.keys(route.treatments).filter(
        (name) => !banned.has(route.treatments[name]),
      );
      if (intent.asked.includes("color") && treatments.includes("color"))
        treatments = ["color"];
      // Refusing a loud delivery refuses emphasis unless another property was
      // explicitly requested.
      const refused =
        banned.has("emphasis") ||
        ((banned.has("shout") || banned.has("repeat")) &&
          !intent.asked.some((x) => ["color", "emphasis"].includes(x)));
      if (refused || !treatments.length) {
        stop("no emphasis");
        continue;
      }
    }
    const blocked = route.uses.find((x) => banned.has(x));
    if (blocked) {
      stop("no " + blocked);
      continue;
    }
    // A picture ban removes the primitives that show one. What is left must
    // still be able to draw the treatment.
    const api = route.api.filter(
      (x) => !(x === "text" && noText) && !banned.has(x),
    );
    const pictures = route.api.filter((x) => ["image", "video"].includes(x));
    if (
      pictures.some((x) => banned.has(x)) &&
      !api.some((x) => x !== "camera")
    ) {
      stop("no " + pictures.filter((x) => banned.has(x)).join(" or "));
      continue;
    }
    options.push({
      route,
      order,
      score,
      treatments,
      api: api.length ? api : ["solid"],
      missing: assets ? route.needs.filter((x) => !assets.includes(x)) : [],
      evidence: evidence[route.evidence],
    });
  }
  const used = recent.slice(-2);
  options.sort(
    (a, b) =>
      used.includes(a.route.id) - used.includes(b.route.id) ||
      b.score - a.score ||
      a.order - b.order,
  );
  // An empty list states whether the brief asked for stillness, was blocked by
  // its own limits, or simply was not understood.
  const outcome = options.length
    ? "options"
    : excluded.length || banned.has("motion") || banned.has("text-motion")
      ? "constrained"
      : "unmatched";
  return {
    outcome,
    options,
    excluded,
    constraints: { forbid: [...banned].sort(), textFree: noText },
    language: intent.language,
  };
}
