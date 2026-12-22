# Creative Authoring P5–P11: record and handoff

Date: 2026-12-22. Branch: `codex/creative-authoring-p5-p11` from `0bbab153`.
Thai summary for the Creator: [creative-authoring-p5-p11-summary-th.md](creative-authoring-p5-p11-summary-th.md).
How to use the tools: [authoring.md](../tools/creative-authoring/authoring.md).
Numbers and hashes: [p5-p11-results.json](../tools/creative-authoring/p5-p11-results.json).

## Status

| Phase                          | Implemented          | Technically verified              | Seen or heard                       | Open                                       |
| ------------------------------ | -------------------- | --------------------------------- | ----------------------------------- | ------------------------------------------ |
| P5 timing fixes                | Yes                  | Yes                               | Not needed                          | None                                       |
| P6 speech compiler             | Yes                  | Yes, real renders                 | Both examples passed by the Creator | Use on a real scene                        |
| P7 discovery                   | Yes                  | Yes, on sets the author could see | Not needed                          | An unseen set by someone else              |
| P8 media                       | Yes                  | Yes, one real render              | 12 stills inspected by an agent     | Play it back and use it on a real scene    |
| P9 layout, Director, diagnosis | Yes                  | Yes                               | Two stills inspected by an agent    | Use on a real scene                        |
| P10 metering                   | Yes                  | Yes, on real logs                 | Not applicable                      | **Benchmark not run. Result inconclusive** |
| P11 recipes                    | Not started, by rule | Not applicable                    | Not applicable                      | Needs P10 evidence                         |

The Creator passed the two speech examples in playback on 2026-12-22. That covers
those two files only. Nothing else has been reviewed in playback, and nothing is
production ready. The Core package, the production runtime, the Director and the
P4 evidence are unchanged.

## What changed

- **P5.** Three defects were reproduced before the fix. An offset of −30 or −22
  put a word's peak outside its shot, an offset of 0.5 gave frame 6.5, and a cue
  past its source lost its audio span without a warning. Direct compiles and
  patches now share one check. Against the frozen pilot maps only `reply-1`
  changes. It starts in the shot before.
- **P6.** Clocks, sources, cuts, language and the visual event come from the
  spec. The pilots compile to the same frames and samples through the new path.
- **P7.** Matching works from what the viewer must understand, with limits kept
  apart from requests. The old matcher found 0 of 12 Thai and 1 of 12 English
  briefs in the new set. The new one finds all 24, but its author wrote that set.
  On text written by others the first score was 7 of 9 Thai and 4 of 16 English.
  After changes it was 9 of 9 and 15 of 16, which is no longer an unseen result.
  About a third of unrelated English passages still return a suggestion.
- **P8.** Project version 2 accepts images, PNG sequences and video, and names
  the exact frame that is missing, changed or swapped. New sound keeps finished
  pictures valid.
- **P9.** Layout rules cover text, groups, gaps and rotation on every frame, and
  say when geometry cannot decide. Only 11 of 18 cues agreed with the Director
  before the adapter. Now every difference carries a reason. Production jobs need
  the Director's stage 5 gate. A diagnosis tool ranks frames worth opening.
- **P10.** Receipts come from local Claude Code and Codex logs, with numbers
  only. Failed attempts are charged and unknown stays unknown. Three new tasks
  and six revision requests are frozen in [benchmark v2](../tools/creative-authoring/benchmark/v2/README.md).
- **P11.** [Decision and ordered backlog](../tools/creative-authoring/benchmark/v2/recipe-backlog.md).

## Checks

On `ed941da8`: toolkit tests 133 of 133, isolated recovery test, format and lint.

On `8edd6824`: Director tests 20 of 20, repository unit tests 5,185 of 5,185,
schema, boundaries, build and package types. Only toolkit files and documents
changed after it. The full `pnpm check` and the browser groups were not run,
because no engine source changed.

After the review fixes, on `2e2e03e8`: toolkit tests 154 of 154, recovery test,
schema, boundaries, build, package types and lint. Repository unit tests 5,184 of
5,185. One engine test timed out under load and passed alone. The finished jobs
355, 367 and 357 still pass `audit`. No new render ran.

The token meter then learned to refuse damaged log lines (2026-12-23). Toolkit
tests 155 of 155, recovery test and lint. Repository unit tests were not run
again.

## Render queue

| Job                                | State  | Note                                                                                                   |
| ---------------------------------- | ------ | ------------------------------------------------------------------------------------------------------ |
| `367-…`, `357-…`                   | Done   | Final Thai and English speech examples                                                                 |
| `356-…`                            | Done   | First Thai version. Replaced by 367                                                                    |
| `355-Still-Shift-0ddd207c8bd202b1` | Done   | Corrected media example. Pixel check passed                                                            |
| `344-Still-Shift-37e26bd6fa2d7589` | Failed | First media example. Replaced by 355. Do not run it again                                              |
| `341-…`, `342-…`                   | Held   | Speech examples queued by mistake while the tools were still changing. Do not run. They can be deleted |

Job 344 drew all 12 frames and was then refused. It exposed two defects, both
fixed in `ed941da8`:

- **Runner.** The final input check left out the purpose gate's answer, so no
  version 2 project could ever complete. Stand-in stages had hidden this. A test
  now runs the real worker to its completion record.
- **Example.** The white backdrop was added first, which puts it on top. It hid
  the right half of the picture. The pixel checker caught it.

Job 355 is the corrected run. All 12 frames are identical to the independent
FFmpeg reference in every pixel. The MP4 differs by at most 5 of 255, and the
click is on sample 9,600. This covers one small scene with a straight-alpha
image, a PNG sequence, an opaque video and one sound. Repeat the check with:

```bash
node tools/creative-authoring/media-example.mjs verify dist/creative/final-02/media
```

The final speech examples are job 367 in `dist/creative/final-03/speech/thai` and
job 357 in `dist/creative/final-02/speech/english`. Each word is absent one frame
before its mapped range, complete on the first and last frame, and gone on the
next. Speech in the mix equals its source sample for sample, and the MP4 sound
has no shift.

Job 356 showed a flaw in the first Thai version. The tone mark of ให้ met the
vowel of รีบ and the two read as one shape. HarfBuzz draws the same shape, so the
bold font causes it. Tracking of 50 thousandths now leaves 6 empty pixels between
them, and every mark stays on its own letter.

## Known limits

- One speech speed only. Straight-alpha PNG and opaque constant-rate video only.
- Masks, 3D, motion blur and some effects need a picture review.
- The Director adapter needs whole milliseconds and lists what it cannot match.
- Previews are tagged with the sRGB transfer although BT.709 was requested. This
  was already so in the pilot and was not changed.
- Discovery has no evidence on unseen briefs.

## Decisions for the owner

1. Approve metered benchmark sessions with a token budget. The full design is
   3 tasks × 4 arms, plus 2 revisions each, so 12 first builds and 24 revisions.
2. Name reviewers, and someone to write unseen discovery briefs, who did not
   build the toolkit.

## Towards the Core package

Do not move anything yet. The best first candidates are the timing and edit-map
checks, because they are small and general. Before that, use them in two accepted
scenes and write a public contract with
migration tests. Discovery, the Director adapter and the runner belong to this
vault and should stay outside Core.
