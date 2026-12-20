import process from "node:process";
import { read, write, run, digest } from "./runtime.mjs";
import { join } from "node:path";
const [vault, out] = process.argv.slice(2);
const lib = join(vault, "Knowledge Base/Motion Graphics/library");
export function recall(q) {
  try {
    return JSON.parse(
      run(
        "python3",
        "-I",
        join(lib, "tools/recall.py"),
        "--json",
        "--limit",
        "3",
        q,
      ),
    );
  } catch (e) {
    if (e.status === 1 && e.stdout.trim() === "[]") return [];
    throw e;
  }
}
const cases = read(new globalThis.URL("cases.json", import.meta.url));
const raw = cases.queries.map(([q]) => {
  const start = globalThis.performance.now();
  const ids = recall(q).map((x) => x.id);
  return { q, ids, ms: globalThis.performance.now() - start };
});
write(join(out, "baseline.json"), {
  ledger: digest(join(lib, "ledger.json")),
  raw,
  usage: null,
  accepted: null,
  holdout: digest(join(out, "holdout.txt")),
});
