import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { digest, hash, read, write } from "./runtime.mjs";
import { methods, variants } from "./benchmark/score.mjs";

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), "fresh-review-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = (name) => join(root, name);
  const run = (script, ...args) =>
    execFileSync(
      process.execPath,
      [join(import.meta.dirname, "benchmark", script + ".mjs"), root, ...args],
      { encoding: "utf8", stdio: "pipe" },
    );
  return { path, run };
}

test("new reviews require both trusted hashes and matching clip receipts", (t) => {
  const { path, run } = setup(t);
  mkdirSync(path("review"));
  const rows = ["TH", "EN", "DATA"].flatMap((task) =>
    methods.flatMap((method) =>
      variants.map((variant) => ({
        task,
        method,
        variant,
        code: task + method,
        composition: task + method + variant,
        audio: null,
      })),
    ),
  );
  const batch = { rows },
    key = hash(JSON.stringify(batch));
  write(path("batch.json"), batch);
  const receipts = rows.map(({ code, variant, composition, audio }) => {
    const clip = path("review/" + code + "-" + variant + ".mp4");
    write(clip, { code, variant });
    return {
      code,
      variant,
      sha256: digest(clip),
      fingerprint: hash(JSON.stringify([key, composition, audio])),
    };
  });
  write(path("complete.json"), receipts);
  const complete = digest(path("complete.json"));
  write(
    path("answers.json"),
    rows.map(({ code, variant }) => ({
      code,
      variant,
      answer: "test",
      decision: "Yes",
      Accuracy: 5,
      Readability: 5,
      Character: 5,
      Preference: 5,
      "Audio sync": "N/A",
    })),
  );
  const score = (...keys) =>
    run("results", path("answers.json"), path("results.json"), ...keys);
  assert.throws(() => score(), /stale frozen/);
  assert.throws(() => score(key), /supply both/);
  assert.throws(() => score(key, "wrong"), /stale review/);
  score(key, complete);
  assert.equal(read(path("results.json")).rows.length, 36);
  receipts[0].fingerprint = "another run";
  writeFileSync(path("complete.json"), JSON.stringify(receipts));
  assert.throws(
    () => score(key, digest(path("complete.json"))),
    /another batch/,
  );
});

test("a newly shuffled idea key works only with its saved digest", (t) => {
  const { path, run } = setup(t);
  for (const task of ["TH", "EN", "DATA"])
    for (const method of ["A", "D"]) {
      const dir = path("ideas/" + task + method);
      mkdirSync(dir, { recursive: true });
      write(join(dir, "options.json"), [
        {
          goal: "test",
          before: "a",
          during: "b",
          after: "c",
          sound: "quiet",
          implementation: "text",
        },
      ]);
    }
  const key = run("ideas").trim().split(" ").at(-1);
  write(
    path("answers.json"),
    Array.from({ length: 6 }, (_, i) => ({
      id: i + 1,
      decision: "Keep",
      note: "test",
    })),
  );
  const score = (...keys) =>
    run("ideas", path("answers.json"), path("output.json"), ...keys);
  assert.throws(() => score(), /stale blind key/);
  assert.throws(() => score("wrong"), /stale blind key/);
  score(key);
  assert.equal(read(path("output.json")).details.length, 6);
});
