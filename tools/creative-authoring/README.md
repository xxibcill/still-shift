# Creative authoring pilot

Local shared-tool experiment for Creative Authoring Plan v2.2. It uses the
public exports and CLI of an external installation. It does not install a
preset, change the ledger, or ship the fixture media. The production pin is
`258c64ae`. The development branch starts at `25166740`.

For new inputs start with [the authoring guide](authoring.md) and
[the general project runner](projects.md). The rest of this page records the
P0–P4 pilot. Later work is in the
[P5–P11 record](../../docs/creative-authoring-p5-p11-handoff.md).

## P0 discovery

Set `V` to the absolute vault root and use Node 22.23.1, pnpm 10.29.3,
Python 3.12.11 and FFmpeg 8.0.1. From the checkout root run

```sh
export V
T=tools/creative-authoring
node "$T/discovery.mjs" "$V" '{"brief":"เปลี่ยนผู้พูด แล้วเน้นคำซ้ำ","recent":["KT05"]}'
node --test "$T"/*.test.mjs
```

The connector maps a small bilingual vocabulary to existing recall IDs,
checks the archive, public functions, recipe and reference files, and returns
up to three options. Supply structured constraints (`textFree`, `only` for
allowed ledger IDs, `expected` for a saved pin). All suggestions are unreviewed.
Reject the shortlist if an original treatment explains the exchange better.
Record that choice in the passage brief. KT06 covers labels only.

The CLI and `connector.discover(request)` return an explicit manual library
route on an unrestricted miss. Text-free and allow-listed requests never
fall back outside their constraints. The array-only `search` API remains
available. Reference status is distinct from an available native text
implementation. A reference-only recipe stays reference-only.

Run `node "$T/evaluate.mjs" "$V"` for the new bilingual checks. The
[frozen set](evaluation.json) was authored and scored before matcher
changes. It is a developer regression set with visible targets, separate
from P4. The [before and after results](general-results.json) do not
establish performance on unseen work.

[Local results](pilot-results.json) record the ten fixed prompts, reference
hashes and three withheld tasks' combined fingerprint. Raw whole-prompt
recall had zero hits, the connector retrieved the expected option in ten.
Four refusal tests passed. This is a regression set with known terminology.
Raw recall is a lookup control, not a measure of the current creative workflow.
No model usage receipt or tokenizer was available. No savings or 600-token
limit is claimed. Keep the three P4 briefs out of the routes and tests.

## P1 passage brief

No house card. Following MG-LIBRARY-READ-v001, inspected the two boards
`ex:ho-roles-shared-object-p07-v007` and `ex:ho-p07-v005-single-hold-counter`.
The former gives the parties separate spaces before bringing them together.
The latter keeps adding labels to one picture. Use the spatial distinction
for competing voices. The History Offstage v1 card remains draft.
`move:mp/008` at bd6bf08 motivates word-level scale. The single focus in
`recipe:huashu/y5_kinetic_type` at 8a0d7d7 motivates a still punchline.
Keep Thai clusters together. No fixed beat cycle or per-letter stagger.

The question is who controls the exchange and when the joke turns.
Use warm impact shapes against a cool reply, split the field for overlap,
then clear it for the quiet answer. The alternative keeps both voices
in one position and changes weight. Only the split treatment is prepared.
The English transfer uses a measured landing and lunar horizon.
These are new native treatments of the excerpts, not remakes of the artwork.

The fixture spec follows the KT READMEs and display events in KT-003 type.js.
All times are integer edit milliseconds. Source spans are editorial intervals,
not ASR measurements. Word IDs index the fixture transcript within each cue.
The `peak` field marks the target beat. For entrances without pre-roll it
marks onset. Stress-2 alone is evaluated for a physical scale maximum.
The prior word exits four frames early to free the space. Patch tests use
independent copies of the same revision. The muted bus is kick, hat and clap.
Speech, original music and the separate mallet cue stay in the mix.

## Reproduce with local inputs

Use a fresh ignored output directory. Supply the held-out brief file and
three hash-bound paths explicitly. SCORE is the original KT-003 score.cjs,
VOICE its mono 48 kHz float32 source decode, and RADIO the verified KT-002
mix WAV. The adapter checks the exact script before deriving an isolated
copy. The source folders are unnecessary after preparation.

```sh
T=tools/creative-authoring
O=dist/creative/new-run
mkdir -p "$O"
cp "$HOLDOUT" "$O/holdout.txt"
node "$T/baseline.mjs" "$V" "$O"
node "$T/prepare.mjs" "$V" "$O"
node "$T/sound.mjs" "$O" "$SCORE" "$VOICE" "$RADIO"
node "$T/record.mjs" "$V" "$O" "$O/baseline.json" "$O/bindings.json"
bash "$T/render.sh" "$O"
```

Run under the shared render policy. On BUSY the wrapper registers one pending job
and stops with exit 75. Exit 76 means incomplete. Do not duplicate a queued
run. Completed frame directories and verified encodes resume by hash.
A changed source or renderer needs a fresh run.

The job checks all 684 PNGs, 30 fps and 48 kHz stream durations, full decode,
audio equality for the color edit, changed frame ranges and an outer mask
around the color edit. Inspect each proof/preview.mp4 at 1× and full size,
then proof/mobile.png at 360 px per tile. Check Thai marks, overlap, the
13.53–16.01 s break, English spacing, and sync against the actual mixes.
No automatic check establishes visual, listening or owner acceptance.

## Run record

On 2026-12-21 strict measurement reported no fallback in five layouts.
The first exploratory measurement needed localhost access. An early
layout had an overlapping pre-roll and a one-frame reply collision.
They were corrected before rendering. The first audio adapter changed
the final mix accumulator by mistake. Its second attempt missed the RMS
initialization and produced no beat stem. The corrected run checked
the dry speech and percussion hashes and limited mix differences to the
sweep interval. The color variant reuses the same PCM. The initial render
lease returned BUSY before any frame was rendered.

### Render recovery and review

- **v4, job 189** wrote five files, but the image comparison failed. Only
  three distinct pictures appeared in the 162-frame loop. Full-frame solids
  covered the words. Still Shift paints the first layer last. The pilot now
  reverses the drawing list before adding layers and checks that every cue
  sits above the artwork. The stack check rejects all five v4 inputs.
- **v5** passed verification across 684 frames. Color changed only frames
  149–174 inclusive. Pixels outside the masked region and decoded audio
  matched. Timing changed frames 149–161. The scale maximum moved from
  frame 153 to 156 and the sweep endpoint moved by 4,800 samples. Dry speech
  and percussion were identical. See [hashes and intervals](pilot-results.json).
- **Review** covered sampled native frames, 1:1 crops of decoded frames,
  360 px boards and each entire decoded mono downmix at normal speed.
  The grouped reply and overlapping voices are distinct on the split screen.
  The added percussion drops while the flute continues, then returns with
  the red burst. SMALL and STEP remain separated on the scale. Continuous
  synchronized stereo playback was left for Creator review.
- **v6, job 195** completed after the initial BUSY response. Reducing maximum
  bar travel by 60 px changed only local frames 1–39 of the punchline.
  The other four MP4s and all five decoded audio hashes match v5. The
  measurement predicted 49.24 px of clearance. Decoding all 40 frames
  before the cut found at least 48 clear rows at 1920×1080 and nine at
  360×202. The regression check runs on the final two frames at full size
  and all 40 at phone size. It rejects v5. The grayscale cutoff of 80 is
  specific to this panel's dark background and bright bars.
- **Timing** All 684 video presentation timestamps match the 30 fps grid.
  Each decoded mono mix was compared with its aligned PCM source near the
  beginning, middle and end. Within ±1,600 samples, zero offset minimized
  squared error at all 15 probes. This checks timing independently of the
  subjective review. The revised stereo audio was heard at normal speed
  separately from the frame samples. The Creator approved P1 v6 on 2026-12-21.

### Review the proofs

Open `review.html` in the verified output directory. It starts with Punchline.
Jump to emphasis to inspect full-timeline frame 405, then play through the
cut at 406. Switch among Baseline, Color edit and Timing edit to compare the
same instant. The 360 px control previews phone scale. Listen at normal speed
for the handoff, the flute under the reply and the return of percussion.

## P2 quantity comparison

See the [numeric pilot, static control and negative fixtures](comparison/README.md).

The Creator approved the P2 proof on 2026-12-21. The original technical
receipt remains unchanged. No separate viewer responses were supplied.

## P3 shared runner

Both render scripts now use [dispatch.py](dispatch.py). Prepare a fresh
folder as above or with the [chart adapter](comparison/README.md). Use
the pinned toolchain and absolute vault path. Check can run independently.

```sh
node tools/creative-authoring/runner.mjs check "$V" "$O"
bash tools/creative-authoring/render.sh "$O"
```

- The first check binds a clean prepared folder. Existing unbound media
  are refused. Keep the original approved proof folders for review.
  `source-map.json` records tool versions, input hashes and cue IDs joined
  to layers. Local and full ranges are zero-based with an exclusive end.
  Passage source spans use milliseconds. Chart cues can cover several
  layers. Background decoration stays separately addressable by layer ID.
- Change an input, runtime or runner and prepare a new folder. A queued
  command carries the original fingerprint. The same run rechecks every
  completed frame directory and delivery hash. Interrupted takes stay
  in staging and restart at the shot boundary. The runner checks
  `complete.json` before skipping all work. The two adapters keep their
  own delivery and comparison checks. The KB evidence step stays separate.
- A failed runner check writes `diagnostic.json` with stage, message and
  details. Resolve the indicated frame through the layer ranges. Treat
  this as the last error record, even after later success.
- The dispatcher takes a folder lock and attempts the shared guard once.
  BUSY adds a pending standalone job using job 195's EU convention and
  prints its key and position. Stop there. Queued attempts return 75 or
  76 to the owning queue. A direct yield leaves the folder resumable.
  Keep the exact worktree available until verification. Use the shared
  queue directly for planned long jobs and pass the fingerprint as the
  third argument to `dispatch.py VAULT FOLDER FINGERPRINT` in the job.
  Use `complete.json` as the done check.
- [Patch transactions](patch.mjs) use stable IDs and an adapter's field
  validators. A patch can change several distinct fields atomically.
  Passage edits support color and integer frame offset. The chart accepts
  a color for the difference label in both versions. Pass a JSON file as
  the optional third argument to `comparison/prepare.mjs`. For example,
  with the default theme revision from `plan.json`

```json
{
  "revision": "c375d34dd8b9184374886dd547bcb647c6f8034dca092ab7126ac552e76e7e88",
  "edits": [{ "id": "difference", "field": "color", "value": "#112C40" }]
}
```

Run `node --test tools/creative-authoring/*.test.mjs` and, on the Mac with
`V` exported, `python3 tools/creative-authoring/recovery_test.py`. The
second test copies the guard and queue scripts into a temporary directory,
uses a dummy worker, and exercises contention, duplicate prevention,
yield, HOLD, release and a single-job restart. See the [P3 record](p3-results.json).

### Verify job 223 against the approved proof

The queue finished on 2026-12-21 at 15:12:43 local time with exit 0.
Both deliveries and all native frames matched P2. The refactor moved
builder source locations in both composition files. The comparison
checks each file's own hash before allowing that one metadata difference.
Reproduce from the worktree root with the original proof folders in place.

```sh
T=tools/creative-authoring
O=dist/creative/p3-chart-02
node "$T/comparison/evidence.mjs" "$V" "$O"
node "$T/verify-resume.mjs" "$V" dist/creative/p2-01 "$O"
```

The first command refreshes the review page and checks the decoded evidence
against the local receipt. The second checks the completed cache, compares
each frame with P2, then truncates and restores files only in a temporary
copy. It uses the runner's read-only audit mode throughout. No render is dispatched.

## P4 benchmark

The Creator approved P3 on 2026-12-21. See the [benchmark protocol](benchmark/README.md)
and [P4 record](benchmark/record.json). The private inputs and review key stay
in the pilot worktree.
