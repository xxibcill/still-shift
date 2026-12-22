# Creative Authoring P5–P11: record and handoff

Date: 2026-12-22. Branch: `codex/creative-authoring-p5-p11` from `0bbab153`.
Thai summary for the Creator: [creative-authoring-p5-p11-summary-th.md](creative-authoring-p5-p11-summary-th.md).
How to use the tools: [authoring.md](../tools/creative-authoring/authoring.md).
Numbers and hashes: [p5-p11-results.json](../tools/creative-authoring/p5-p11-results.json).

## Status

| Phase                          | Implemented          | Technically verified              | Seen or heard                    | Open                                       |
| ------------------------------ | -------------------- | --------------------------------- | -------------------------------- | ------------------------------------------ |
| P5 timing fixes                | Yes                  | Yes                               | Not needed                       | None                                       |
| P6 speech compiler             | Yes                  | Yes, without a render             | No                               | Render and play both examples              |
| P7 discovery                   | Yes                  | Yes, on sets the author could see | Not needed                       | An unseen set by someone else              |
| P8 media                       | Yes                  | Yes, with stand-in renders        | No                               | Queue job 344 and its pixel check          |
| P9 layout, Director, diagnosis | Yes                  | Yes                               | Two stills inspected by an agent | Use on a real scene                        |
| P10 metering                   | Yes                  | Yes, on real logs                 | Not applicable                   | **Benchmark not run. Result inconclusive** |
| P11 recipes                    | Not started, by rule | Not applicable                    | Not applicable                   | Needs P10 evidence                         |

Nothing here has had a playback review or Creator acceptance. Nothing is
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

## Checks on commit `8edd6824`

Toolkit tests 131 of 131, isolated recovery test, Director tests 20 of 20,
repository unit tests 5,185 of 5,185, plus schema, boundaries, format, lint,
build and package types. Later commits change documents only. The full
`pnpm check` and the browser groups were not run, because no engine source
changed.

## Render queue

The shared lease was busy, so nothing was rendered.

| Job                                | State   | Note                                                                                                   |
| ---------------------------------- | ------- | ------------------------------------------------------------------------------------------------------ |
| `344-Still-Shift-37e26bd6fa2d7589` | Pending | Media example, 12 small frames. Keep this worktree and its `.mjs` files unchanged until it finishes    |
| `341-…`, `342-…`                   | Held    | Speech examples queued by mistake while the tools were still changing. Do not run. They can be deleted |

After job 344 finishes:

```bash
node tools/creative-authoring/media-example.mjs verify dist/creative/final-01/media
```

The speech examples are bound and checked in `dist/creative/final-01/speech`.
They are not queued. Render each once when the lease is free:

```bash
bash tools/creative-authoring/render.sh dist/creative/final-01/speech/thai
```

```bash
bash tools/creative-authoring/render.sh dist/creative/final-01/speech/english
```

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
3. Review the rendered examples in playback.

## Towards the Core package

Do not move anything yet. The best first candidates are the timing and edit-map
checks, because they are small and general. Before that, use them in two accepted
scenes, complete the media pixel check and write a public contract with
migration tests. Discovery, the Director adapter and the runner belong to this
vault and should stay outside Core.
