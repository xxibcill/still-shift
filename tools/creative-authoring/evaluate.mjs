// Score one frozen discovery set. `--sealed` prints totals only, so whoever
// tunes the matcher can score an independent file without reading its cases.
import console from "node:console";
import { join, resolve } from "node:path";
import process from "node:process";
import { compact, connect } from "./discovery.mjs";
import { digest, read } from "./runtime.mjs";

const args = process.argv.slice(2);
const sealed = args.includes("--sealed");
const [vault, given] = args.filter((x) => x !== "--sealed");
const file = resolve(given ?? join(import.meta.dirname, "evaluation.json"));
const { discover, ledger, pin } = await connect(vault);
const set = read(file);
// Version 1 is a bare list with one target. Version 2 adds constraint cases.
const retrieval = Array.isArray(set) ? set : set.retrieval;
const ask = (brief) => {
  const result = discover({ brief });
  return {
    result,
    ids: result.options.map((o) => o.id),
    bytes: globalThis.Buffer.byteLength(
      JSON.stringify(compact(result, resolve(vault))),
    ),
  };
};
const cases = retrieval.map(([language, brief, target]) => {
  const { result, ids, bytes } = ask(brief);
  const targets = [target].flat();
  return {
    language,
    target,
    options: ids,
    hit: ids.some((id) => targets.includes(id)),
    first: targets.includes(ids[0]),
    manual: result.manual !== null,
    bytes,
  };
});
export function checkConstraint(result, expected) {
  const ids = result.options.map((o) => o.id),
    { include = [], exclude = [], forbid = [] } = expected;
  return (
    (expected.options === undefined || ids.length === expected.options) &&
    include.every((id) => ids.includes(id)) &&
    !exclude.some((id) => ids.includes(id)) &&
    forbid.every((x) => result.constraints.forbid.includes(x)) &&
    (!expected.textFree ||
      (result.constraints.textFree &&
        result.options.every((o) => !o.apis.includes("text")))) &&
    (!expected.treatment ||
      result.options.some((o) => o.treatments?.join() === expected.treatment))
  );
}
const constraints = (set.constraints ?? []).map(
  ([language, brief, expected]) => {
    const { result, ids } = ask(brief);
    return {
      language,
      expected,
      options: ids,
      outcome: result.outcome,
      pass: checkConstraint(result, expected),
      falsePositive: expected.options === 0 && ids.length > 0,
    };
  },
);
const by = (rows, language) => rows.filter((x) => x.language === language);
const count = (rows, key) => rows.filter((x) => x[key]).length;
const summary = Object.fromEntries(
  [...new Set([...cases, ...constraints].map((x) => x.language))].map(
    (language) => {
      const rows = by(cases, language),
        hard = by(constraints, language);
      return [
        language,
        {
          total: rows.length,
          top3: count(rows, "hit"),
          first: count(rows, "first"),
          manual: count(rows, "manual"),
          meanOptions:
            Math.round(
              (10 * rows.reduce((n, r) => n + r.options.length, 0)) /
                (rows.length || 1),
            ) / 10,
          meanAnswerBytes: Math.round(
            rows.reduce((n, r) => n + r.bytes, 0) / (rows.length || 1),
          ),
          constraints: `${count(hard, "pass")}/${hard.length}`,
          falsePositives: count(hard, "falsePositive"),
        },
      ];
    },
  ),
);
console.log(
  JSON.stringify(
    {
      fixture: digest(file),
      ledger,
      pin: pin.commit,
      ...(!sealed && { cases, constraints }),
      summary,
    },
    null,
    2,
  ),
);
