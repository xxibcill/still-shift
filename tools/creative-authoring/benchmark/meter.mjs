#!/usr/bin/env node
// node meter.mjs receipt META.json OUT.json LOG... [--from ISO] [--to ISO]
// node meter.mjs report FOLDER [--development TOKENS] [--maintenance TOKENS]
import assert from "node:assert/strict";
import console from "node:console";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { read, write } from "../runtime.mjs";
import { compare } from "./compare.mjs";
import { receipt } from "./usage.mjs";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    from: { type: "string" },
    to: { type: "string" },
    development: { type: "string" },
    maintenance: { type: "string" },
  },
});
const [command, ...args] = positionals;
const instant = (text, fallback) => {
  if (text === undefined) return fallback;
  const at = Date.parse(text);
  assert.ok(Number.isFinite(at), "invalid time " + text);
  return at;
};
// An unstated cost stays unknown, and then there is no break-even.
const cost = (name) => {
  if (values[name] === undefined) return null;
  const tokens = Number(values[name]);
  assert.ok(
    values[name].trim() && Number.isSafeInteger(tokens) && tokens >= 0,
    `--${name} needs a whole number of tokens`,
  );
  return tokens;
};
if (command === "receipt") {
  const [meta, out, ...logs] = args;
  assert.ok(logs.length, "supply at least one log");
  // A receipt is evidence. Write a corrected one under a new name.
  assert.ok(!existsSync(out), "receipt already exists: " + out);
  const row = receipt(logs, read(meta), {
    from: instant(values.from, -Infinity),
    to: instant(values.to, Infinity),
  });
  write(out, row);
  console.log(JSON.stringify(row, null, 2));
} else if (command === "report") {
  const [folder] = args;
  const files = readdirSync(folder).filter((f) => f.endsWith(".json"));
  console.log(
    JSON.stringify(
      compare(
        files.map((f) => read(join(folder, f))),
        { development: cost("development"), maintenance: cost("maintenance") },
      ),
      null,
      2,
    ),
  );
} else {
  console.error(
    "Usage: meter.mjs receipt META OUT LOG... | report FOLDER [--development TOKENS] [--maintenance TOKENS]",
  );
  process.exitCode = 2;
}
