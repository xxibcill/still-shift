# Benchmark v2: metered authoring

Status: **not run**. The measurement tools work and are tested. No arm has been
run, so there is no result about savings. The P4 record, evaluation and holdout
are unchanged.

## Question

Does the toolkit lower the tokens spent per accepted scene and per accepted
revision, without lowering acceptance? Targets for arm D against arm A are 25%
less for the first build and 40% less for a revision. They are targets, not
expected results.

| Arm | May use                                                          |
| --- | ---------------------------------------------------------------- |
| A   | Still Shift and the vault documents only                         |
| B   | A, plus `discovery.mjs`                                          |
| C   | B, plus the compiler and recipes                                 |
| D   | C, plus the project runner, source maps, patches and diagnostics |

Each receipt lists the features that were used. Every scene, with its revisions,
must use all features of its arm. An arm that missed part of its definition is
reported as partial, such as `D-partial`, and the decision stays
inconclusive.

## Tasks

[tasks.json](tasks.json) has one Thai speech scene, one English speech scene and
one qualified data scene. [revisions.json](revisions.json) has two requests per
scene. The toolkit's author wrote both files, so they are new but not
independent. An overlap check found no shared text with the P4 holdout beyond
one 12-character run in two briefs.

## Running it

1. Get the owner's approval for the sessions, the token budget and the reviewers.
2. Start one fresh session per task, arm and attempt with the same model and
   effort. Give it only its brief and the tools of its arm. Never include
   `revisions.json`, another arm's work or this repository's results.
3. Run arm order as a Latin square, so no arm is always first.
4. Close the original before sending its first revision. Send revisions one at a
   time in the same session. A time window separates them in the receipt.
5. Write one receipt per attempt, including failed ones:

   ```bash
   node tools/creative-authoring/benchmark/meter.mjs receipt META.json receipts/th-ferry-A-1.json SESSION.jsonl --from 2027-01-05T09:00:00Z --to 2027-01-05T09:40:00Z
   ```

6. Render under the shared lease. Reviewers see coded clips. They answer what
   the scene said before they say which one they prefer.
7. Record `accepted` or `rejected` with a `reviewRef`, then compare:

   ```bash
   node tools/creative-authoring/benchmark/meter.mjs report receipts --development TOKENS --maintenance TOKENS
   ```

   Both costs are in tokens. Maintenance is per scene. Leave them out when they
   are unknown, and the report gives no break-even.

## What a receipt counts

- Tokens are input plus output. Input includes cached input, so cached input is
  reported beside it and never added again.
- Claude Code logs repeat a message on several rows. Each message counts once.
  Its cache reads and writes are added to input because the log keeps them apart.
- Codex logs report a running total. Each step is the difference between totals.
- A forked or resumed session copies earlier messages into a new log. Each
  message still counts once.
- Two receipts may not share usage. Overlapping time windows are refused.
- A subagent writes its own log. Supply every log of the attempt.
- A damaged line is refused, because it could hide tokens. Only an unfinished
  last line is skipped, since a running session may still be writing it.
- A failed attempt is charged to its scene. Unknown stays `null`, and a scene
  with unknown usage has no cost per accepted output.
- Receipts hold numbers, model, effort and hashes. They hold no prompt, reply,
  session name or price. `actualCost` stays `null` without a bill.

Both readers were checked against real local logs. A separate count of one
Claude Code session matched exactly, and the steps of one Codex session added up
to its last running total.
