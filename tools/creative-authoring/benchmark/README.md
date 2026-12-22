# P4 pilot

Metered follow-up: [benchmark v2](v2/README.md), not run yet.

This directory evaluates the authoring methods. Keep the private briefs,
session outputs, blind key, clips and responses under ignored
`dist/creative/p4`. Do not feed them back into the discovery routes, recipes,
or test fixtures. The original P0 holdout hash is checked before preparation.

## Scope

Twelve independent Codex contexts, three briefs and four cumulative methods.
The start order rotates the briefs and methods. The workers received the
same build contract, assets, timing grid and edit requests. Each authored
one original and two independent variants in one session. These are 24
parameter edits. They do not measure later conversational revision effort.

- A uses existing resources and the pinned native public API.
- B also runs compact discovery against the exact brief.
- C adds cue compilation and access to pilot helpers.
- D adds revision patches and source maps. The full P3 runner accepts the
  two prepared pilot formats only. All methods use the same neutral batch
  driver and native frame helper. D measures only the available subset.
  A D−C result cannot establish the incremental value of the full runner.

Each clip is 135 frames at 30 fps, 960 × 540. The same locally synthesized
Kanya and Samantha tracks are used across arms. Phrase onsets use fixed
sample positions. The English track reserves samples [59200, 116800)
for silence. The numerical exercise is silent. No provider calls.
The chart and dialogue share a single typeface. The brief contract specifies
baseline coordinates. Preparation converts these to native anchors using
strict font measurement. A common dark target background and the orange
color request constrain styling. Differences in palette alone are weak
evidence of variety.

## Reproduce and review

Use the [pinned setup](../README.md), the original private trial directories,
and a fresh batch directory when rebuilding. The protocol and per-session
notes stay with the local inputs. Only import trusted trial modules.

```sh
B=tools/creative-authoring/benchmark
O=dist/creative/p4-new
node "$B/prepare.mjs" "$V" "$O" THA ENB DATAC
node "$B/prepare.mjs" "$V" "$O"
```

Supplying IDs checks selected builds without sealing. Omitting IDs measures
and binds the whole batch once. The printed fingerprint is the third
argument to `render.mjs` after the vault and folder. Use one resumable
shared queue job under the render guard, with `complete.json` as the done
check. Do not submit a second job for the same batch. An interrupted
render reuses verified shot directories. Per-clip elapsed time includes
checking and encoding and excludes earlier interrupted attempts.

Save the batch hash printed by preparation as `BATCH` and the complete
hash printed by rendering as `COMPLETE` outside the batch folder. Use
these trusted values to check all 36 receipts and inspect the decoded clips.
Open `review/index.html` locally. It shows randomized method-blind originals
before either edit round. For a genuinely naive comprehension comparison,
use only the first exposure per brief per viewer. Download responses after
all clips. Keep the private key away from the reviewer.

```sh
node "$B/verify.mjs" "$O" "$BATCH" "$COMPLETE"
node "$B/results.mjs" "$O" "$RESPONSES" "$O/reviewed.json" "$BATCH" "$COMPLETE"
```

For a new ideas review, save the hash printed by `node "$B/ideas.mjs" "$O"`
as `IDEA_KEY` and pass it as the fourth argument after the output path when
importing responses. Omitting hashes selects the frozen job 243 records.

## Interpretation

A missing measurement stays null. Total input already includes cached input.
The scorer retains unsuccessful attempts, requires complete matched cells,
and reports acceptance, per-pass costs and B−A, C−B, D−C, D−A separately
for builds and edits. It also splits color from timing and reports each
task. Review decisions do not substitute for independent factual checks.
Compare structure, opening, signature, camera, rhythm and ending against
the prior two available pieces using the private notes and playback.

No isolated usage receipts or reliable cache state were available. The
25% build and 40% edit thresholds, break-even and equal-token creative
diversity are unscored. For §8.1, reserve 12,000 total input plus output
tokens per session in each of six fresh A/D sessions after the main trial.
Use identical inputs and response fields. Record viewer goal, before,
transition, after, audio change and implementation for each option.
Count only completed, feasible, reviewer-approved narrative groups within
budget. Without per-session metering leave the comparison open.

## Job 243 verification and review

Job 243 exited zero at 20:15:45 local time on 2026-12-21. Its single queue
attempt took 236 seconds. See the [technical record](record.json). Run
these commands with the original local folders and the pinned setup.

```sh
B=tools/creative-authoring/benchmark
O=dist/creative/p4
node "$B/verify.mjs" "$O"
node "$B/results.mjs" "$O" "$RESPONSES" "$O/reviewed.json"
node "$B/ideas.mjs" "$O" "$IDEA_RESPONSES" "$O/grouped.json"
```

The first command rechecks the frozen batch, source documents, native
frames, clips, actual presentation timestamps, edit spans and decoded
audio. The other two commands require completed review downloads and new
output paths. Open `review/index.html` before `ideas/index.html`. Reserve
N/A for silent clips. Save after all 36 decisions. Keep the same group
name for similar storytelling within each brief. All decisions stay local.
The ideas page is generated once by running `ideas.mjs` with just the folder.
Preserve its private key for matching downloads.

The six new sessions each proposed three ideas. The cap was requested but
unmetered. Count these as submissions only. The pages were exercised with
synthetic form responses in an isolated JavaScript simulation, including
the import step. No browser interaction or viewer answers were simulated
as evidence of comprehension.

### Observations to read after review

- Every original was sampled at three points at 360 px and every color
  edit at one point at 300 px. The timing edits were checked by frame
  differences. Both unique voice tracks were heard separately at 1×.
  The English decoded gap measured 1.218 s at −45 dB, consistent with
  1.2 s of inserted silence plus adjacent quiet samples. The Thai repeat
  sounds similar in both utterances. Judge the change in tone on playback.
- The original Thai pieces all show a parcel moving into a stop. Three
  accumulate the phrases. One replaces them and leaves a moving belt mark
  beyond the rail. At frame 134 the mark ends at x=942 and the rail at
  x=882. This affects all three variants of that piece. Retain the defect
  in the trial. Clip or wrap the marks before reusing the design.
- The English pieces use an overhead parcel, a quiet hold and an empty
  interior. The numerical pieces align two rows and isolate surplus marks.
  Some use sockets and others use tags. Their underlying reveal is similar.
  Compared with the P1 split dialogue and P2 two-bar comparison, the
  imagery changes more than the camera or the reveal order. The common
  brief constraints also limit variation. No method advantage follows.
- Retain the patch and verification helpers as experimental tools. Review
  discovery misses on independent development prompts before retesting.
  Defer Core promotion and cost claims until the full runner can handle
  new inputs, receipts exist and viewer decisions are available.
