import assert from "node:assert/strict";
import process from "node:process";
import { join, resolve } from "node:path";
import { read, digest, hash, write } from "../runtime.mjs";
import { report } from "./score.mjs";
import { reviewInputs } from "./review-inputs.mjs";
const [folder, input, destination, ...keys] = process.argv.slice(2);
const root = resolve(folder),
  { batch: plan, key, receipts } = reviewInputs(root, keys),
  answers = read(input);
assert.equal(answers.length, 36);
assert.equal(receipts.length, 36);
const rows = plan.rows.map((row) => {
  const matches = (r) => r.code === row.code && r.variant === row.variant;
  const answer = answers.filter(matches),
    proof = receipts.filter(matches);
  assert.equal(answer.length, 1);
  assert.equal(proof.length, 1);
  assert.equal(
    proof[0].fingerprint,
    hash(JSON.stringify([key, row.composition, row.audio])),
    "receipt belongs to another batch",
  );
  const [a] = answer;
  assert.ok(["Yes", "No"].includes(a.decision));
  if (row.variant === "base") assert.ok(a.answer?.trim());
  for (const k of [
    "Accuracy",
    "Readability",
    "Character",
    "Preference",
    "Audio sync",
  ]) {
    assert.ok(
      /^[1-5]$/.test(a[k]) ||
        (k === "Audio sync" && !row.audio && a[k] === "N/A"),
      "missing rating " + k,
    );
  }
  assert.equal(
    proof[0].sha256,
    digest(join(root, "review", row.code + "-" + row.variant + ".mp4")),
  );
  return {
    ...row,
    accepted: a.decision === "Yes",
    review: a,
    renderMs: proof[0].elapsedMs,
  };
});
write(destination, { rows, comparisons: report(rows) });
