import console from "node:console";
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { join, resolve } from "node:path";
import { writeFileSync, readFileSync } from "node:fs";
import process from "node:process";
import { read, write, digest } from "../runtime.mjs";
const [folder, answers, output, expected] = process.argv.slice(2);
const dir = resolve(folder, "ideas");
const key = join(dir, "private-key.json");
const fields = ["goal", "before", "during", "after", "sound", "implementation"];
if (!answers) {
  const cards = [];
  for (const task of ["TH", "EN", "DATA"]) {
    const group = [];
    for (const method of ["A", "D"]) {
      const path = join(dir, task + method, "options.json");
      const options = read(path);
      assert.ok(options.length > 0 && options.length <= 3);
      for (const [index, option] of options.entries()) {
        assert.deepEqual(Object.keys(option).sort(), [...fields].sort());
        for (const value of Object.values(option))
          assert.ok(
            typeof value === "string" &&
              value.trim().length &&
              value.trim().split(/\s+/).length <= 28,
          );
        group.push({ task, method, index, hash: digest(path), option });
      }
    }
    for (let i = group.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [group[i], group[j]] = [group[j], group[i]];
    }
    cards.push(...group);
  }
  const data = cards.map(({ task, option }, i) => ({
    task,
    option,
    id: i + 1,
  }));
  const template = readFileSync(
    join(import.meta.dirname, "ideas.html"),
    "utf8",
  );
  const html = template.replace(/\/\*CARDS\*\/\s*\[\]/, () =>
    JSON.stringify(data).replaceAll("<", "\\u003c"),
  );
  assert.notEqual(html, template);
  write(key, cards);
  writeFileSync(join(dir, "index.html"), html, { flag: "wx" });
  console.log("review key", digest(key));
} else {
  assert.equal(
    digest(key),
    expected ??
      read(join(import.meta.dirname, "record.json")).equalBudget.reviewKey,
    "stale blind key",
  );
  const cards = read(key),
    responses = read(answers);
  assert.equal(cards.length, responses.length);
  const summaries = {};
  const details = cards.map(({ method, task, index, hash }, i) => {
    const [item, ...duplicates] = responses.filter((r) => r.id === i + 1);
    assert.ok(item && !duplicates.length);
    assert.equal(digest(join(dir, task + method, "options.json")), hash);
    assert.ok(["Keep", "Reject"].includes(item.decision) && item.note.trim());
    const groups = (summaries[task + method] ??= []);
    if (item.decision === "Keep") {
      const label = item.note.trim().toLowerCase();
      if (!groups.includes(label)) groups.push(label);
    }
    return { method, task, index, decision: item.decision, note: item.note };
  });
  write(output, { equalBudget: null, groups: summaries, details });
}
