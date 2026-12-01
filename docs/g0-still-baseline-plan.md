# G0 still-animation baseline plan

**Recorded:** 2026-11-24
**Status:** G0.1 set approved by the owner on 2026-11-30. G0.2 tool setup
and calibration done on 2026-11-30 (§ 4.1); the calibration levels await owner
approval. Nothing rated. Owner decisions in [§ 8](#8-owner-decisions) still
block G0.3.

## 1. Purpose

G0 decides whether G1 (automatic layered-plane preparation) is worth building.
It does this by measuring, on the owner's own stills, how often Still Shift's
current automatic route gives a usable clip, compared with:

- a layered-inpainting tool;
- a displacement tool;
- plain 2D motion.

The decision rules in § 6 are agreed before any render, so the results cannot
be tuned after the fact.

G0 answers three questions:

1. **Usable rate.** Is `animate --preset auto` rated usable less often than
   layered inpainting (Parallax Anything)? A clear gap justifies G1. No gap
   redirects effort to G2/G3 (move selection and variety).
2. **Failure mix.** Which defects dominate: edge tearing, exposed borders,
   subject deformation or wrong depth order? The answer sets G1's design
   targets.
3. **Build or reuse.** Is DepthFlow good enough to make building unnecessary?
   Its AGPL-3.0 license already limits reuse, so this records quality only.

G0 is not a product acceptance gate, does not revive the Phase 0 corpus, and
does not claim that one tool is better in general.

## 2. Inputs

**30 stills**, matching the existing corpus schema's minimum size, with 4–5
per category of `CorpusCategorySchema`:

- `portrait_person`
- `landscape_environment`
- `architecture_interior`
- `product_object`
- `illustration_anime`
- `text_heavy_diagram`
- `difficult_edges`

Hair, wires, fences, foliage and glass fall under `difficult_edges`.

- **Source.** Stills of the kind the owner would actually put in a faceless
  explainer, such as Flow/Imagen stills and illustrations from current
  projects. At least 10 must be photoreal and at least 8 illustrated. Vary
  where the subject sits; the retired Phase 0 set failed partly because it
  came from two styles and one storyboard.
- **Metadata.** Record each still in a `corpus-manifest` file with
  `corpusId: "g0-still-baseline"`. Each entry includes SHA-256, dimensions,
  rights (`owned`, `licensed` or `private_internal`, never `unknown`),
  category and notes. `expectedShotDurationMs` is 5000 for every entry, so
  duration does not vary between tools.
- **Storage.** Image files go in `benchmarks/corpus/g0/`, which is git-ignored
  (`tracked: false`). Only the manifest, without image bytes, may be
  committed, and only if the owner wants it tracked.
- **Selection timing.** Images are chosen and hashed before any baseline is
  rendered. Replacing an image afterwards is recorded as a deviation.

### 2.1 Generated set (2026-11-29)

The owner asked for new stills to be designed and generated instead of
supplied from current projects. This is a recorded change from the source
bullet above.

- **Design:** [`benchmarks/g0/still-design.json`](../benchmarks/g0/still-design.json)
  defines 30 rows, 4–5 per category: 18 photoreal and 12 illustrated (flat
  vector, gouache, watercolor, anime, comic ink, children's book, 3D clay and
  infographic). Each row records the category, style, subject placement, depth
  structure, assigned move class, test intent and exact prompt. Move classes
  rotate push → lateral → float, so every category gets all three.
- **Generation:** one generator for every image, so generator style is not a
  variable: `bytedance-seedream-5.5` through the owner's ElevenLabs creative
  account, at the default 16:9 / 2K setting, which returned 2720×1536 PNGs.
  Each prompt produced 4 variants: 120 generations at 98 credits each, 11,760
  credits in total, with no failures. IDs are in
  [`benchmarks/g0/generation-log.json`](../benchmarks/g0/generation-log.json).
- **Selection rule:** take the first variant, in returned order, that meets
  the row's placement and depth spec and has no unrequested caption,
  watermark or border and no obvious defect. 28 rows used variant 1.
  `g0-ia-02` used variant 3, because variants 1 and 2 had perspective streets
  instead of flat layers. `g0-de-01` used variant 2, because variant 1 put the
  subject left of center. Minor deviations, such as partly open sails and a
  window position, are noted per row in
  [`benchmarks/g0/selections.json`](../benchmarks/g0/selections.json).
- **Manifest:**
  [`benchmarks/g0/g0-still-baseline.corpus.json`](../benchmarks/g0/g0-still-baseline.corpus.json)
  passes `CorpusManifestSchema`. It has 30 entries with 30 unique SHA-256
  hashes, all matching the files. Rights are `private_internal`. The images
  stay untracked in `benchmarks/corpus/g0/` (184 MB). A labelled contact
  sheet is at `benchmarks/results/g0/g0-stills-contact-sheet.jpg`, also
  ignored.
- **Known limitations:**
  - Schema 0.1 only allows the provenance kind `real_explainer_project`. The
    entries are synthetic, so `projectRef` starts with `synthetic:`, and the
    manifest lists this as an outstanding requirement for the owner to accept
    or to resolve with a schema extension.
  - The set comes from a single generator. Results may not carry over to
    Flow/Imagen stills or to real photographs.

## 3. Conditions

Each image gets **one assigned move class**. Classes rotate across images so
that each class covers every category at least once.

| Move class | Still Shift (matched) | Parallax Anything 0.1.0 | DepthFlow 1.0.1                 |
| ---------- | --------------------- | ----------------------- | ------------------------------- |
| Push       | `slow_push`           | `dolly`                 | upstream example `ZoomInSmooth` |
| Lateral    | `horizontal_drift`    | `swing`                 | upstream example `Horizontal`   |
| Float      | `cinematic_float`     | `orbit`                 | upstream example `Circle`       |

DepthFlow 0.8.0 shipped a built-in preset system (`Vertical`, `Horizontal`,
`Zoom`, `Circle`, `Dolly` and `Orbital`), selectable from its CLI. Version
1.0.0, released 2026-06-15, removed it, and its docs say a simpler animation
system will come in a future release. The same motions now live as upstream
example classes in `examples/presets.py`, which is bundled into the wheel. G0
uses those classes unchanged rather than writing its own DepthFlow motion. The
DepthFlow column therefore shows upstream's own moves, and all G0 adds is a
small runner that loads an image, applies the shared output settings and
renders.

Each image is rendered under **five conditions**, giving 150 clips:

| ID  | Condition                                            | Why it is included                                                                      |
| --- | ---------------------------------------------------- | --------------------------------------------------------------------------------------- |
| A   | `still-shift animate --preset auto`, fixed seed      | Current unattended product behaviour (checksum and seed pick).                          |
| B   | Still Shift matched preset (table above)             | Isolates displacement quality from the choice of move.                                  |
| C   | Parallax Anything, matched move                      | The layered-inpainting approach that G1 would build natively.                           |
| D   | DepthFlow, matched move                              | Displacement baseline already named in [product positioning](./product-positioning.md). |
| E   | 2D Ken Burns (`evaluation:baselines` ken-burns mode) | The pan-and-zoom treatment faceless pipelines ship today.                               |

`auto` resolves to one of the three presets in B's column. For about a third
of images it will resolve to the image's matched preset, and A and B are then
the same clip. Render it once, show it once in review and give both conditions
its rating. Record the preset that `auto` resolved for every image.

**Shared output settings:** 1920×1080, 30 fps, 5.0 s, H.264 CRF 20, yuv420p,
`standard` intensity and Parallax Anything `--strength 1.0`. The same depth
model, Depth Anything V2 **Small** (Apache-2.0), is used everywhere, so depth
quality is not a confound:

- Still Shift's depth worker already pins it.
- Parallax Anything uses `--model vits`.
- DepthFlow uses `da2 --model small`.

**Motion calibration (G0.2).** Travel amplitude is not comparable across tools.
Before the main run, three calibration images outside the set are rendered at
a few strengths for C and D. The level whose peak screen-space motion is
closest to Still Shift's `standard` is recorded and then fixed for the whole
run. Calibration clips are kept but not rated.

**Optional ceiling subset (owner decision).** Prepare 5 images by hand as
cinematic scenes (Layered Parallax or Foreground Reveal) and record the active
preparation minutes. This shows the quality that G1 would automate, and what
preparing it by hand costs.

## 4. Tool setup and safety

- **Isolation.** Each external tool runs in its own `uv` virtual environment
  outside the repository, under `~/still-shift-g0-tools/<tool>/`, and is
  pinned:
  - Parallax Anything: at a recorded commit SHA. The checkpoint checksum is
    verified by its download script.
  - DepthFlow: `depthflow==1.0.1` with Python ≥ 3.10. Its `batch.py` example
    asks for Python 3.14; use the lowest version that installs, and record it.
  - Both tools write outputs only to the run directory.
- **Review before running.** Parallax Anything is a 2-star repository. Read its
  `infer.py`, `pipeline.py` and `scripts/download_checkpoints.sh` before
  running it, and confirm it makes no network calls other than downloading the
  checkpoint.
- **Licence boundary.** External code is never copied into Still Shift. The
  DepthFlow runner imports AGPL code, so it lives with the tool environment and
  not in the repository. Parallax Anything (Apache-2.0) may later inform G1's
  design; any code reuse would need NOTICE attribution and a separate decision.
- **Machine.** Apple M5 Pro on the MPS backend. Record:
  - OS, Python, PyTorch, ffmpeg (8.0.1) and uv versions;
  - wall-clock time per clip;
  - peak resident memory per process.

### 4.1 G0.2 setup record (2026-11-30)

Full record: [`g0-calibration-results-2026-11-30.json`](./g0-calibration-results-2026-11-30.json).

- **Tools.** Everything lives outside the repository in
  `~/still-shift-g0-tools/`:
  - Parallax Anything at commit `ba4646d` (Python 3.12.11, torch 2.15.0,
    OpenCV 5.1.0.95). The `vits` checkpoint's SHA-256 matched.
  - DepthFlow 1.0.1 (shaderflow 0.13.0, transformers 5.24.1, torch 2.15.0).
  - The machine is an Apple M5 Pro with 24 GB running macOS 26.6.2. Both
    tools ran on MPS.

  Package lists are in each tool's `freeze.txt`, and the runner and
  calibration scripts are hashed in the record.

- **Code review.**
  - Parallax Anything: the only network access is the Hugging Face checkpoint,
    which is SHA-256-checked and loaded with `weights_only=True`. Its only
    subprocesses are ffmpeg calls with list arguments.
  - DepthFlow: it fetches the Hugging Face model through `transformers`
    (`from_pretrained`, no remote code). A demo-wallpaper download happens only
    when no image is given, and the runner always gives one. shaderflow
    `eval`s `ffprobe` output on local files, which is low risk; noted.
- **Deviations from § 4:**
  - Parallax Anything imports its package from its own folder, so it cannot
    run under `python -I`. It runs from its directory instead.
  - The DepthFlow runner adds an amplitude scale. It multiplies the preset's
    motion values after the upstream `update()`, so the shape of the motion
    is unchanged.
- **Shared input.** All tools receive the same 16:9 center crop of each still,
  2720×1530, in `benchmarks/results/g0/inputs-16x9/` with hashes in
  `inputs.json`. Without it, Parallax Anything would output 1920×1084. The
  smoke test passed for all three tools: H.264, 1920×1080, 30 fps, 150 frames.
- **Calibration method.**
  - Six images outside the set, taken from Parallax Anything's own examples.
    The first three gave too few depth references, so I added three more.
  - Metric: peak 95th-percentile optical-flow excursion over all pairs of 11
    sampled frames, in 1920-px units.
  - Choice: per tool and move, the level whose median ratio to Still Shift
    `standard` is closest to 1.
- **Finding.** Still Shift fell back to 2D (`DEPTH_EDGE_RISK_HIGH`) on 4 of the
  6 calibration images, for every move. The other two rendered depth motion
  but with `MOTION_CLAMPED`. Conditions A and B may therefore often be 2D in
  the main run. That is product behaviour G0 should measure, but it makes any
  amplitude match approximate.
- **Calibrated levels.** These are a recommendation pending owner approval.

  | Move    | Parallax Anything `--strength` | DepthFlow scale | Ratio range across images    |
  | ------- | ------------------------------ | --------------- | ---------------------------- |
  | Push    | 0.375                          | 0.15            | PA 0.92–3.22×, DF 0.87–3.73× |
  | Lateral | 0.5                            | 0.375           | PA 0.26–1.51×, DF 0.39–1.61× |
  | Float   | 0.5                            | 0.75            | PA 0.38–2.46×, DF 0.72–3.16× |

  These levels use all six references, including the 2D fallbacks, because
  that is the motion viewers would actually get from Still Shift.

  The alternative uses only the two depth references (n = 2):
  - Parallax Anything: 0.1875 push, 0.5 lateral, 0.375 float.
  - DepthFlow: 0.0625 push, 0.375 lateral, 0.375 float.

  Lateral comes out the same under both.

## 5. Measurements

**Automatic, per clip:**

- success or failure, with the cause;
- wall-clock time, split into preparation and render;
- peak memory;
- output hash.

For Still Shift, also record the `status` (depth or 2D fallback) and any
warnings. Keep failed runs and reruns; nothing is dropped.

**Human, per clip.** Reuse `RATING_FIELDS` from
`scripts/evaluation/ratings.ts`:

- edge artifacts, subject deformation, exposed borders and depth order, each
  rated None, Minor or Severe;
- motion fit and editorial usability, each rated Poor, Needs work or Usable;
- manual repair needed.

Add one field, **perceived depth**: Flat, Some or Convincing. Without it, a
clip that never moves would score well on artifacts.

**Blind review.** The owner built Still Shift, so the gallery must hide tool
identity. For each image, the five clips appear side by side in a random order
under neutral labels (`clip 1`–`clip 5`). The label-to-condition key is
written to a separate file and joined only after the ratings JSON is exported.
Expected review time: about 140 distinct clips, after A/B duplicates are merged, at about 30 s each, roughly 70–90 minutes.
Splitting it into two sittings is fine.

## 6. Decision rules (agree before rendering)

"Usable" means editorial usability is rated Usable and none of the four
artifact fields is Severe.

| Outcome               | Rule                                                                                                          | Next step                                                                           |
| --------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| **G1 justified**      | C's usable rate exceeds A's by ≥ 15 percentage points, **or** C's severe-edge-or-border rate is ≤ half of A's | Plan G1 with the dominant failure categories as its targets.                        |
| **G1 not justified**  | Neither condition holds                                                                                       | Skip G1; plan G2 (move selection) and G3 (variety) on current displacement.         |
| **2D is competitive** | E's usable rate is within 10 points of A's                                                                    | Flag it: depth motion may not be paying for itself. G2 should choose 2D more often. |
| **Reuse question**    | D beats both A and C on usable rate                                                                           | Record it. Adoption needs a separate owner decision on AGPL.                        |

With n = 30, a difference smaller than about 15 points is within noise. The
report gives counts as well as percentages and per-category breakdowns, and
does not claim significance for small gaps.

## 7. Steps and effort

| Step | Work                                                                                                                                                                                                                                                                                                                                    | Output                                                      | Estimate                 |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------ |
| G0.1 | **Done 2026-11-29, owner review pending (§ 2.1).** Owner supplies 30 stills. Write and validate the manifest; hash and freeze the selection.                                                                                                                                                                                            | `g0-still-baseline` manifest                                | 0.5 day, plus owner time |
| G0.2 | **Done 2026-11-30; levels pending approval (§ 4.1).** Install both tools in isolation, review their code, write a thin DepthFlow runner around its upstream preset examples, calibrate amplitude.                                                                                                                                       | Tool versions, calibration record                           | 1 day                    |
| G0.3 | Render runner: extend `evaluation:baselines` with external-tool modes (C and D) next to the existing static and Ken Burns modes. Render A and B with a `still-shift batch` JSONL manifest; `evaluation:prepare` only writes a request plan, and its preset list excludes `auto`. Record timing, memory and hashes in one results JSONL. | 150 clips plus failures, in `benchmarks/results/g0-<date>/` | 1 day                    |
| G0.4 | Blind gallery mode in `evaluation:gallery` (random order, neutral labels, separate key file), plus the perceived-depth field.                                                                                                                                                                                                           | Review page                                                 | 0.5 day                  |
| G0.5 | Owner blind review; export the ratings JSON.                                                                                                                                                                                                                                                                                            | Ratings                                                     | Owner, about 1.5 h       |
| G0.6 | Join the key, apply § 6, write the report and results JSON, update the dev log.                                                                                                                                                                                                                                                         | `docs/g0-still-baseline-results.{md,json}`                  | 0.5 day                  |

The total is about 3.5 active engineering days plus owner time. Tooling changes
in G0.3 and G0.4 stay under `scripts/evaluation/`, which is not part of the npm
package. Run `pnpm check:fast` after them, which includes `check:boundaries`; a full
`pnpm check` is not needed.

## 8. Owner decisions

1. **Images.** Supply 30 new stills from current explainer work (recommended).
   The alternative is to reuse some of the 43 retired Phase 0 images, which
   are cleared for private local evaluation only and are concentrated in two
   styles.
2. **Decision thresholds.** Accept § 6 as written, or set other values,
   **before** G0.3.
3. **Reviewer.** Confirm you will do the blind review yourself. A second
   reviewer is optional and would be reported separately.
4. **Ceiling subset.** Prepare 5 cinematic scenes by hand: yes or no. This adds
   about 0.5–1 day plus the measured preparation minutes.
5. **Priority.** G0 runs ahead of, or alongside, roadmap MS0. The roadmap
   currently lists MS0 first.
