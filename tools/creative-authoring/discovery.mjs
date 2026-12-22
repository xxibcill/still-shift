import assert from "node:assert/strict";
import console from "node:console";
import process from "node:process";
import { join, relative, resolve } from "node:path";
import { existsSync } from "node:fs";
import { read, run, digest, load, checkPin } from "./runtime.mjs";
import { pathToFileURL } from "node:url";
import { match } from "./match.mjs";
import { catalog, questions } from "./routes.mjs";

export async function connect(vault) {
  const { pin, motion } = await load(vault);
  const kb = join(vault, "Knowledge Base/Motion Graphics");
  const root = join(kb, "library");
  const ledger = join(root, "ledger.json");
  const entries = new Map(read(ledger).items.map((i) => [i.id, i]));
  const cache = new Map();
  function lookup(id) {
    if (!cache.has(id)) {
      const hits = JSON.parse(
        run("python3", "-I", join(root, "tools/recall.py"), "--json", id),
      );
      cache.set(
        id,
        hits.find((h) => h.id === id),
      );
    }
    return cache.get(id);
  }
  // Resolve a route to files that exist today. A missing reference, a draft or
  // an absent runtime function removes the option instead of weakening it.
  function resolveRoute({ route, treatments, api, missing, evidence }) {
    const recipe = route.recipe
      ? join(kb, "typography/recipes", route.recipe + ".md")
      : null;
    const pattern = route.pattern
      ? join(kb, "patterns", route.pattern + ".md")
      : null;
    const item = route.ref ? entries.get(route.ref) : null;
    if (route.ref && (!item || item.status === "draft" || !lookup(route.ref)))
      return [];
    const source = item ? join(root, item.path) : (pattern ?? recipe);
    if (![source, recipe, pattern].every((f) => f === null || existsSync(f)))
      return [];
    if (!api.every((name) => motion[name])) return [];
    return [
      {
        id: route.id,
        task: route.task,
        ref: route.ref ?? route.id,
        referenceStatus: item?.status ?? evidence,
        implementation: "native " + api.join(" and ") + " primitives",
        evidence,
        reason: route.reason,
        limit: route.limit,
        needs: route.needs,
        missing,
        ...(treatments && { treatments }),
        api: api[0],
        apis: api,
        backend: "canvas2d",
        referenceHash: digest(source),
        recipe: recipe ?? pattern,
        board: item?.boards?.[0] ? join(root, item.boards[0]) : null,
        alternative:
          route.text === true
            ? "Use a static phrase or propose an original treatment"
            : "Show the first and last state as stills or propose an original treatment",
        reviewed: false,
      },
    ];
  }
  function query(request) {
    const { only, expected = pin } = request;
    checkPin(expected);
    assert.ok(
      only === undefined || Array.isArray(only),
      "expected a reference list",
    );
    const result = match(request);
    const options = result.options
      .filter((o) => !only || only.includes(o.route.ref ?? o.route.id))
      .flatMap(resolveRoute)
      .slice(0, 3);
    return { ...result, options };
  }
  return {
    pin,
    ledger: digest(ledger),
    search: (request) => query(request).options,
    discover(request) {
      const { outcome, options, excluded, constraints } = query(request);
      // The library route is for briefs that were not understood. It never
      // answers a request that a hard limit has already closed.
      const manual =
        !options.length &&
        outcome === "unmatched" &&
        !constraints.textFree &&
        !request.only;
      return {
        outcome: options.length
          ? "options"
          : outcome === "options"
            ? "constrained"
            : outcome,
        options,
        constraints,
        excluded,
        ...(outcome === "constrained" && {
          fallback: {
            treatment: "static",
            reason: "The brief rules out the matching motion",
          },
        }),
        manual: manual
          ? {
              index: join(root, "LEDGER.md"),
              guide: join(root, "READ-FIRST.md"),
            }
          : null,
      };
    },
  };
}
// Small answer for an agent. Paths are relative to the vault and full records
// stay available through `--full`.
export function compact(result, vault) {
  const local = (p) => (p ? relative(vault, p) : null);
  return {
    ...result,
    options: result.options.map((o) => ({
      id: o.id,
      why: o.reason,
      limit: o.limit,
      ...(o.missing.length ? { missing: o.missing } : { needs: o.needs }),
      ...(o.treatments && { treatments: o.treatments }),
      ref: o.ref,
      status: o.referenceStatus,
      evidence: o.evidence,
      api: o.apis.join("+"),
      read: local(o.recipe),
      otherwise: o.alternative,
    })),
    // An agent reads the brief better than any word list. Offer the task names
    // before the full library index.
    ...(result.manual && {
      askAgain: { with: "task", tasks: questions() },
      manual: Object.values(result.manual).map(local),
    }),
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [vault, input, mode] = process.argv.slice(2);
  if (input === "--tasks") console.log(JSON.stringify(catalog()));
  else {
    const connector = await connect(vault);
    const result = connector.discover(JSON.parse(input));
    console.log(
      JSON.stringify({
        pin: connector.pin.commit,
        ...(mode === "--full" ? result : compact(result, resolve(vault))),
      }),
    );
  }
}
