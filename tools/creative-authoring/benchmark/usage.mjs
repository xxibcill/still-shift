// Read measured token usage from local agent logs. Only numbers, model names,
// effort and times leave the log. Prompts, replies and tool text are ignored.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { hash } from "../runtime.mjs";

// A running session may end in a partial line, which has no line break yet. Any
// other unreadable line would hide tokens. The parser's own message quotes the
// log, so the error gives only the line number.
const lines = (file) =>
  readFileSync(file, "utf8")
    .split("\n")
    .flatMap((line, i, all) => {
      if (!line.trim()) return [];
      try {
        return [JSON.parse(line)];
      } catch {
        assert.ok(i === all.length - 1, `${file}: line ${i + 1} is damaged`);
        return [];
      }
    });
const count = (n) => {
  assert.ok(Number.isSafeInteger(n) && n >= 0, "invalid token count " + n);
  return n;
};

// Claude Code repeats one API message on several rows, one per content block.
// Keep the last row of each message. Its input fields are disjoint.
function claude(rows) {
  const seen = new Map();
  for (const row of rows) {
    const { message: m } = row;
    if (row.type !== "assistant" || !m?.usage || m.model === "<synthetic>")
      continue;
    const old = seen.get(m.id);
    const u = m.usage;
    const cached = count(u.cache_read_input_tokens ?? 0),
      written = count(u.cache_creation_input_tokens ?? 0);
    const tools = new Set(old?.tools);
    for (const block of m.content ?? [])
      if (block.type === "tool_use") tools.add(block.id);
    seen.set(m.id, {
      id: m.id,
      at: old?.at ?? Date.parse(row.timestamp),
      model: m.model,
      effort: row.effort ?? null,
      input: count(u.input_tokens) + cached + written,
      cached,
      cacheWritten: written,
      output: count(u.output_tokens),
      tools,
    });
  }
  return [...seen.values()].map(({ tools, ...e }) => ({
    ...e,
    toolCalls: tools.size,
  }));
}
// Codex reports a running total and the latest step. Equal totals are repeats.
// Its input already includes cached input, and output includes reasoning.
function codex(rows) {
  const events = [];
  let model = null,
    effort = null,
    calls = 0,
    last = null;
  for (const { type, payload: p, timestamp } of rows) {
    if (type === "turn_context") {
      model = p.model ?? model;
      effort = p.effort ?? p.reasoning_effort ?? effort;
    }
    if (
      type === "response_item" &&
      ["function_call", "custom_tool_call", "local_shell_call"].includes(p.type)
    )
      calls++;
    if (type !== "event_msg" || p.type !== "token_count" || !p.info) continue;
    const total = p.info.total_token_usage;
    if (last && total.total_tokens === last.total_tokens) continue;
    const step = (key) => count(total[key] ?? 0) - (last?.[key] ?? 0);
    const event = {
      id: "total-" + total.total_tokens,
      at: Date.parse(timestamp),
      model,
      effort,
      input: count(step("input_tokens")),
      cached: count(step("cached_input_tokens")),
      cacheWritten: count(step("cache_write_input_tokens")),
      output: count(step("output_tokens")),
      toolCalls: calls,
    };
    events.push(event);
    calls = 0;
    last = total;
  }
  return events;
}
export function readUsage(file) {
  const rows = lines(file);
  const isCodex = rows.some((r) => r.type === "session_meta");
  const events = isCodex ? codex(rows) : claude(rows);
  for (const e of events)
    assert.ok(e.cached <= e.input, "cached input exceeds input");
  const session = isCodex
    ? rows.find((r) => r.type === "session_meta").payload.id
    : rows.find((r) => r.sessionId)?.sessionId;
  return { source: isCodex ? "codex" : "claude-code", session, events };
}

const phases = ["author", "revise", "repair", "maintain"];
const outcomes = ["accepted", "rejected", "failed", "pending"];
export const required = [
  "runId",
  "taskId",
  "arm",
  "phase",
  "revision",
  "attempt",
  "pin",
  "briefHash",
];
// One receipt covers one attempt, bounded by [from, to) in one or more logs.
// Fields nobody measured stay null.
export function receipt(files, meta, { from = -Infinity, to = Infinity } = {}) {
  for (const key of required)
    assert.ok(
      meta[key] !== undefined && meta[key] !== "",
      "receipt needs " + key,
    );
  assert.ok(phases.includes(meta.phase), "unknown phase " + meta.phase);
  const logs = files.map(readUsage);
  const found = new Map();
  for (const { source, session, events } of logs)
    for (const e of events) {
      if (e.at < from || e.at >= to) continue;
      // Claude message IDs are unique across sessions. Codex counts steps.
      const key = source === "codex" ? session + "/" + e.id : e.id;
      const old = found.get(key);
      assert.ok(
        !old || old.session !== session,
        "one usage event was supplied twice",
      );
      // A forked session copies earlier messages into its own log. The most
      // complete copy is charged once.
      if (!old || e.output > old.output) found.set(key, { ...e, key, session });
    }
  const events = [...found.values()];
  const sum = (key) =>
    events.length ? events.reduce((n, e) => n + e[key], 0) : null;
  const one = (key) => {
    const values = [...new Set(events.map((e) => e[key]))];
    return values.length === 1 ? values[0] : values.length ? values : null;
  };
  return {
    version: 1,
    ...Object.fromEntries(required.map((key) => [key, meta[key]])),
    features: meta.features ?? [],
    model: one("model"),
    effort: one("effort"),
    cacheState: meta.cacheState ?? null,
    inputTokens: sum("input"),
    cachedInputTokens: sum("cached"),
    cacheWriteTokens: sum("cacheWritten"),
    outputTokens: sum("output"),
    messages: events.length || null,
    toolCalls: sum("toolCalls"),
    wallSeconds: events.length
      ? Math.round(
          (Math.max(...events.map((e) => e.at)) -
            Math.min(...events.map((e) => e.at))) /
            1000,
        )
      : null,
    humanMinutes: meta.humanMinutes ?? null,
    renderSeconds: meta.renderSeconds ?? null,
    actualCost: meta.actualCost ?? null,
    outcome: meta.outcome ?? "pending",
    reviewRef: meta.reviewRef ?? null,
    // One short hash per event, so receipts can be checked for overlap.
    eventRefs: events.map((e) => hash(e.key).slice(0, 16)),
    // Identifies the exact events without naming the session.
    receiptRef: events.length
      ? hash(JSON.stringify(events.map((e) => [e.key, e.input, e.output])))
      : null,
  };
}

export function checkReceipts(list) {
  const attempts = new Set(),
    refs = new Set(),
    charged = new Map();
  for (const r of list) {
    for (const key of required)
      assert.ok(r[key] !== undefined, "receipt needs " + key);
    assert.ok(outcomes.includes(r.outcome), "unknown outcome " + r.outcome);
    // Work outside both groups would be charged to neither.
    const base = r.revision === "base";
    assert.ok(
      !(r.phase === "author" && !base) && !(r.phase === "revise" && base),
      `${r.runId}: phase ${r.phase} cannot have revision ${r.revision}`,
    );
    if (["accepted", "rejected"].includes(r.outcome))
      assert.ok(r.reviewRef, `${r.runId}: ${r.outcome} needs a review record`);
    const id = [r.runId, r.taskId, r.arm, r.phase, r.revision, r.attempt].join(
      "/",
    );
    assert.ok(!attempts.has(id), "duplicate attempt " + id);
    attempts.add(id);
    const { inputTokens: i, cachedInputTokens: c, outputTokens: o } = r;
    assert.ok(
      [i, c, o].every((n) => n === null) ||
        [i, c, o].every((n) => Number.isSafeInteger(n) && n >= 0),
      id + ": token fields are measured together or not at all",
    );
    if (i !== null) {
      assert.ok(c <= i, id + ": cached input exceeds input");
      assert.ok(r.receiptRef, id + ": measured tokens need a receipt");
      assert.ok(!refs.has(r.receiptRef), "receipt counted twice: " + id);
      refs.add(r.receiptRef);
      assert.ok(
        Array.isArray(r.eventRefs) && r.eventRefs.length,
        id + ": measured tokens need their event list",
      );
      // Overlapping time windows would charge the same work to two attempts.
      for (const event of r.eventRefs) {
        assert.ok(
          !charged.has(event),
          `${id} charges usage already counted in ${charged.get(event)}`,
        );
        charged.set(event, id);
      }
    }
  }
  return list;
}
