# Still Shift CLI

The CLI handles native compositions, image animation, prepared story/cinematic/
commerce scenes, image batches, narration timing and soundtrack projects. This
reference covers the current checkout; the published `0.1.0` archive keeps its
original documentation until a new version is verified and published.

Examples below use `pnpm [--silent] still-shift` from a repository checkout. For an
installed npm project use `npx still-shift` with your own inputs. Repository-only
commands such as `pnpm story:passage`, fixture maintenance scripts and `pnpm lab`
need the checkout and its assets. The installed program preview is available through
`npx still-shift comp preview`.

Use the [full user guide](../../docs/user-guide.md) to choose a workflow and find
the local Lab workbenches. The [ask-still-shift skill](../../skills/ask-still-shift/SKILL.md)
provides feature discovery; [compose-with-still-shift](../../skills/compose-with-still-shift/SKILL.md)
provides composition authoring instructions.

| Route                                       | Commands                                                                                | Inputs                                              |
| ------------------------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Custom compositions                         | `comp validate`, `preview`, `render`, `lint`, `export-json`, `normalize`, `bake`        | `composition-1` JSON or `.ts`/`.mts`/`.cts` program |
| One image                                   | `animate`                                                                               | A supplied still and chosen preset                  |
| Prepared illustration/story/cinematic scene | `animate-scene`                                                                         | Verified scene, layers and assets                   |
| Commerce                                    | `prepare-commerce`, `animate-scene`                                                     | Brief, product imagery, copy and sources            |
| Color correction of flat SDR clips          | `comp color-stats`, `look fit`, `look apply`, `look export`, `auto-color`               | MP4/MOV clips or a folder; optional graded example  |
| Color measurement                           | `comp scopes`, `probe`, `grade diff`                                                    | Clips, or a composition and one layer               |
| Multiple independent images                 | `batch`                                                                                 | JSONL manifest                                      |
| Passage timing and portrait checks          | `passage import-narration`, `passage lint`                                              | Passage plan and measured word/SRT timing           |
| Saved audio project                         | `soundtrack validate`, `inspect`, `edit`, `render`, `retime`, `package`, `from-passage` | `soundtrack-project-1`, optional passage/narration  |
| Optional provider SFX                       | `sfx generate`                                                                          | Prompt and configured ElevenLabs key                |
| Installed optional runtimes                 | `setup browser`, `setup depth`, `setup soundtrack`                                      | npm package, `uv` for Python runtimes               |

The pinned toolchain is in [toolchain.json](../../toolchain.json). Install the
checkout with the [repository setup](../../README.md#install). In an npm project:

```sh
npm install still-shift
npx still-shift setup browser
npx still-shift --help
```

Video rendering requires FFmpeg/ffprobe on `PATH`; depth and soundtrack Python
runtimes are explicit opt-ins. Installation does not infer or install missing
models, generate art or obtain project assets.

## Native compositions

Use native compositions for a mixed scene: still/depth artwork, solids, vector
shapes, shaped text, groups/precomps, video, image sequences, audio, puppet meshes,
cameras and flat lights. Native features also include keyed/procedural motion,
drivers and constraints, masks/mattes, blend modes, pixel effects, motion blur,
holds/loops/remapping, reusable instances and timeline/text presets. The
[composition reference](../../docs/composition-reference.md) describes the bounded
contracts, backend support and property paths; the
[media guide](../../docs/composition-media.md) describes video/sequence/audio assets.

Builder motion presets are `settle`, `press`, `recoil`, `handoff`, `breathe`,
`drawOn` and `land`; text presets are `reveal`, `emphasize`, `correct`, `qualify`,
`retype`, `count`, `redact` and `release`. Use the
[small programs](../../examples/composition/) for timeline placement, instances,
compositing, masks/effects, pinned text, expressions, cameras, shapes and lighting.

```sh
pnpm --silent still-shift comp validate --input program.ts
pnpm --silent still-shift comp preview --input program.ts --watch
pnpm --silent still-shift comp export-json --input program.ts --output composition.json
pnpm --silent still-shift comp export-json --scene prepared-story.json --output native.json
pnpm --silent still-shift comp normalize --input composition.json --output normalized.json
pnpm --silent still-shift comp bake --input composition.json --output baked.json
pnpm --silent still-shift comp render --input composition.json --output clip.mp4 --backend webgl2
```

With color-managed log or HDR footage, add `--view none` to see the
working-space values, or `--view clip` / `--view aces-2.0-sdr-100nit-rec709`
to compare output transforms. The view is preview only; `comp render` never
takes it.

`export-json --scene` accepts supported story, commerce, cinematic and legacy
illustrated inputs. It prepares family content and rebases the saved asset paths.
`normalize` retains expression source and adds canonical AST data while preserving
authored behaviours; `bake` replaces expressions/drivers
with sampled keys. Files and pinned assets are checked before rendering. Watch
preview keeps the last valid state when compilation fails. The preview inspector
supports layer/key inspection, eligible property edits, undo/redo, JSON save and
draft export; edits to the live preview do not overwrite the original program.

For perspective cameras, native depth-image displacement and ambient/point/spot
flat lighting, choose `--backend webgl2`. Canvas supports the documented 2D/affine
subset. Cameras project authored xyz planes; lights shade flat surfaces. Supply
your own model/rendered sequences when a scene needs volumetric geometry.

Puppet deformation is available on native images and solids. Supply fixed artwork
and authored pin tracks, then add starch regions to keep parts stiff and overlap
regions for ordering. Start with the self-contained
[puppet acting example](../../examples/composition/12-puppet-acting/README.md);
its separate prop-follow example shows solved constraints driving a hand pin.
Pose/action libraries, walk/knock/offer/receive/react passage actions and caption/
speech/thought containers are documented in [acting](../../docs/story-acting.md).

### Output formats and rendering controls

```sh
pnpm --silent still-shift comp render --input composition.json --output alpha.mov --backend webgl2 --format prores4444 --workers 4 --cache-static true --transport raw_rgba
```

| `--format`      | Delivery                          |
| --------------- | --------------------------------- |
| `h264`          | 8-bit MP4; default video delivery |
| `hevc10`        | 10-bit HEVC MP4                   |
| `prores422hq`   | ProRes 422 HQ MOV                 |
| `prores4444`    | ProRes 4444 MOV with alpha        |
| `vp9alpha`      | VP9 WebM with alpha               |
| `png8`, `png16` | Numbered PNG sequence with alpha  |

Composition dimensions and FPS are authored in the source. Use a suffix matching
the delivery container; PNG delivery requires a filename pattern such as
`frames/frame.%06d.png` and publishes its ordered checksum manifest. H.264 and HEVC require
even dimensions. Higher-depth delivery converts the rendered 8-bit samples; it
does not invent missing source precision. Transparent output requires an
alpha-capable format and a transparent composition background.

`--workers 1|2|3|4` controls bounded parallel frame workers. `--cache-static true|false`
controls eligible static prefix/subtree reuse. Explicit delivery profiles require
lossless `--transport png_pipe|raw_rgba`; the legacy MP4 path also supports the
recorded JPEG evaluation transport. Output/profile/cache/source identities and
checksums are retained in the result and scene metadata. New paths are required;
exports preserve existing files.

## Single-image animation

Run one existing explainer still through the full local pipeline:

```bash
pnpm --silent still-shift animate \
  --input ./path/to/still.png \
  --output ./outputs/still.mp4 \
  --duration 5 \
  --fps 30 \
  --preset auto \
  --intensity standard \
  --seed 1842
```

The command writes a 1920×1080 H.264 MP4 by default, or a 1080×1920 MP4 with `--format vertical`, plus `still.mp4.scene.json`. `--silent` keeps pnpm's script banner off stdout, so stdout contains one JSON `AnimationResult` with the output path, scene path, rendered/fallback status, selected preset, stable warnings, source/depth/scene/output SHA-256 checksums, cache status, timings, and tool versions. The output and manifest paths must not already exist. The result's `checksums.source` hashes the original input file. The scene manifest identifies the normalized source and depth by checksum so its bytes and scene checksum do not depend on the local cache directory. The result's `assetPaths` gives the current normalized source and depth paths for local reproduction. Both the result and scene manifest record the depth model ID, revision, and weight checksum, or `null` when depth preparation failed.

Depth, flat and fallback video results include `metrics.renderEnvironment`: the pinned
browser profile, Chromium version, WebGL renderer, raster fingerprint, platform and CPU
architecture. The field is optional when parsing older results or no-op results.

`--preset auto` chooses among the three presets using the normalized source checksum and seed. Durations are 3–8 seconds in whole 30-FPS frames. The default depth model is Depth Anything V2 Small; preparation is cached. Valid images whose depth preparation or safety analysis fails produce a deterministic 2D MP4 with `DEPTH_PREPARATION_FAILED` or `DEPTH_SAFETY_ANALYSIS_FAILED`, respectively. Invalid inputs and export failures are errors. The CLI does not overwrite outputs.

Source-normalization warnings use the stable `SOURCE_NORMALIZATION_WARNING` code and include the depth worker's specific reason in `context.workerCode`.

Set `STILL_SHIFT_CACHE_DIR` to choose another preparation cache. Relative paths are resolved from the CLI caller's working directory, including when the depth worker runs from the repository root.

Four explicit editorial presets—`locked_hold`, `story_settle`,
`panel_reveal`, and `comparison_step`—normalize the source and render in flat
2D without running depth inference. They return a normal rendered result, with
`depth: null` in the scene manifest. Choose a reveal only for a composition
authored for its reading order; see the
[illustrated-motion trial](../../docs/history-offstage-presets.md).

Exit code 0 means a complete result, including a valid 2D fallback. Exit code 2 means invalid command options or request constraints. Exit code 1 means an input, preparation, render, encode, or publication failure; stderr contains one JSON `AnimationFailure`. `--adapter noop` keeps the v0.1 fake path available for compatibility checks. For local fixtures, `STILL_SHIFT_DEPTH_ADAPTER=fake` selects the deterministic fake depth worker.

`pnpm test:browser:cli` exercises an explainer-shaped fixture, cache reuse, repeated checksums, intentional flat 2D, depth-failure fallback, invalid input, and existing-output protection.

For vertical crops, depth motion estimates a focal point when `--focus` is absent.
Pass `--focus 0.55,0.42` to choose a normalized source point explicitly. Flat
presets and source-only vertical rendering require this focus value. The
resolved crop and focal source are recorded in the scene manifest.

## Prepared illustrated scenes

`animate-scene` renders four prepared families: frozen legacy
`illustrated-scene-1`, cinematic `illustrated-scene-2`, `story-scene-1` and
`commerce-scene-1`. Use their actual schema/recipe rather than passing a family
recipe name to the single-image `--preset` option. Their adapters can also compile
to `composition-1` with `comp export-json --scene`.

Story recipes use `story-scene-1` with integer `frameCount`, explicit cue frames
and the same `animate-scene` command. They return `story-result-1` and support
fractional derived milliseconds, including 646 frames at 24 fps. See the
[seven-recipe guide](../../docs/story-motion-implementation.md) and
[fixtures](../../benchmarks/fixtures/story-motion/catalog.json). Legacy v1/v2
contracts retain their duration limits.

The six richer History Offstage presets use a scene JSON containing supplied image
layers, paths, text, and authored states:

```bash
pnpm still-shift animate-scene \
  --scene benchmarks/fixtures/history-offstage-v2/resource-flow.json \
  --output /tmp/resource-flow-new.mp4
```

The scene supplies its preset, duration, and explicit 24 or 30 fps frame rate.
Clips must span 3–8 seconds in whole frames. Assets are resolved relative to the
JSON and checked against their SHA-256 hashes and dimensions. Missing roles,
invalid paths/crops, and missing alternate states produce errors before export.
`animate-scene --format vertical` selects a catalog-declared variant when the
base scene has one. The [Chronicle Reveal portrait fixture](../../benchmarks/fixtures/history-offstage-v2/vertical/chronicle-reveal.json)
is one example. Standalone illustrated scenes require an already resolved
1080×1920 input. A `story-scene-1` file can carry `formats.vertical`; the CLI
resolves that authored override before rendering. Cinematic scenes without a catalog variant run the
automatic vertical reframe; it fails with a coverage or source-resolution report
when the supplied art cannot fill a safe portrait camera path. Story passage
plans use `story:passage --format vertical` to resolve authored template
overrides. `still-shift passage lint --plan <plan.json> --format vertical`
checks the resolved story scene and reports all vertical layout diagnostics.
Passage exports include `metrics.renderEnvironment` in `render-report.json` for both
fresh renders and cache hits, recording the pinned browser profile, Chromium version,
WebGL renderer, raster fingerprint, platform and CPU architecture.

This command writes the MP4, `.mp4.scene.json`, and `.mp4.result.json`; the legacy
illustrated family returns `illustrated-result-1`. Story, cinematic and commerce
inputs return their corresponding result schemas. Output files must not already exist.
Prepared input is separate from `animate --input` and the existing image batch
format. See the [six preset guide](../../docs/history-offstage-motion-implementation.md)
for the lab, reusable examples, and review reel. `pnpm illustrated:render
--output-dir <new-directory>` renders the six prepared fixtures through this CLI.

The prepared-scene command also accepts `illustrated-scene-2` for the cinematic
`layered_parallax` recipe. It supports `dramatic`, `standard`, and `restrained` intensity in
the scene JSON and returns `illustrated-result-2` with camera-validation metrics.
Every frame must satisfy declared background coverage and subject framing;
unsafe or insufficiently separated planes fail explicitly. See the
[cinematic guide](../../docs/cinematic-parallax-implementation.md) for examples.
For coverage or source-resolution failures, the JSON failure's
`error.context.diagnosticsJson` and `error.context.reportJson` preserve the
structured diagnostic and the affected layer, edge, frame and pixel shortage.
`cinematic:preview --format vertical` applies the same catalog selection and
automatic reframe, returning JSON diagnostics and a coverage report on failure.

The same command accepts the `threshold_push` recipe with `camera.push`, two
foreground sides, a subject assembly, and a distant plate. It checks source
resolution after magnification on every frame. Run `pnpm threshold:render
--output-dir <new-directory>` for its two compositions and Standard comparison;
see the [Threshold Push guide](../../docs/threshold-push-implementation.md).

The `lateral_track` recipe uses nonzero X travel, zero Y/Z travel, fixed scale,
and visible subject drift. Run `pnpm lateral:render --output-dir <new-directory>`
for two grounded room compositions and a Standard comparison. See the
[Lateral Track guide](../../docs/lateral-track-implementation.md).

The `foreground_reveal` recipe adds an authored vessel polygon and validates actual
foreground alpha before rendering. It clears the subject and holds the ending.
Run `pnpm reveal:render --output-dir <new-directory>`; see the
[Foreground Reveal guide](../../docs/foreground-reveal-implementation.md).

The complete cinematic recipe set also includes `rising_vista`, `curved_approach`,
`detail_to_world`, `focus_handoff` and `dolly_zoom_tension`. These respectively rise
past cover, approach on a curved path, pull back into context, transfer focus and
combine forward travel with a compensating focal change. All nine choices use
prepared planes and the shared coverage/source-resolution checks. See the
[cinematic gallery route](../../docs/user-guide.md#cinematic-scenes),
[fixture catalog](../../benchmarks/fixtures/cinematic-illustrated/catalog.json)
and [Dolly Zoom guide](../../docs/dolly-zoom-implementation.md).

Story's seven narrative recipes are `unequal_margins`, `access_constraint`,
`relationship_build`, `evidence_boundary`, `dated_system_break`, `category_swap`
and `motif_resolve`. Linked passage authoring, continuous motion and supplied
character poses/actions add coordination across beats; see
[continuous storytelling](../../docs/story-motion-continuous-implementation.md)
and [character acting](../../docs/story-acting.md).

## Commerce briefs

Use **prepare-commerce --brief <brief.json> --output <scene.json>** to resolve a
commerce brief, hash its image and bundled font, and create commerce-scene-1.
Pass the scene to **animate-scene**. The command returns commerce-result-1
with exact frame count, dimensions, checksums and render metrics.

```bash
pnpm still-shift prepare-commerce --brief benchmarks/fixtures/ecommerce-motion/a01-landscape.brief.json --output /tmp/commerce-scene.json
pnpm still-shift animate-scene --scene /tmp/commerce-scene.json --output /tmp/commerce-ad.mp4
```

Selections H03/H01/H04/A01 support 24/30 fps in landscape, portrait, square and
4:5 feed (1080×1350).
The brief controls integer frame count; the legacy 3–8 second restriction does
not apply. Image paths are relative to the brief; prepared dependencies are
relative to the scene. Existing files are never overwritten. Missing sources,
required cutouts, unsupported selections and invalid callout geometry are errors.
Text fitting is checked with the loaded font during preview/export.

The browser source ZIP contains a prepared scene.json, brief and exact dependencies:
unzip and render its scene directly. See the [Commerce guide](../../docs/ecommerce-motion-implementation.md).

H03/H01/H04/A01 remain **Experimental** complete treatments; unimplemented catalog
formats stay **Reference only**. A01 supports an intact cutout floating above a
stationary palm photograph. The reusable atomic components are available, including
product entrance/float, draw-on annotations, counters, detail windows, masks,
light/blur effects and authored spatial paths. See
[atomic components](../../docs/ecommerce-atomic-components-implementation.md),
[effects](../../docs/ecommerce-motion-effects-implementation.md) and
[spatial components](../../docs/ecommerce-spatial-components-implementation.md).

Story and commerce share [reusable components](../../docs/reusable-components.md)
for values, state cuts, path travel, visibility, sequences, pins, fitted text and
alpha masks. [Typography](../../docs/typography-engine.md) adds pinned variable/
OpenType styles, grapheme-safe spans, wrapping, glyph/word/line selectors,
decoration, text transitions and semantic text presets. These are authored scene
features; the CLI renders or compiles their data, while Lab provides galleries and
selected controls.

## Unattended batch

Create a UTF-8 JSONL file with one object per line. IDs must be unique regardless of letter case and use letters, digits, underscores, or hyphens (1–80 characters). Paths are resolved relative to the JSONL file. Blank lines are ignored.

```jsonl
{"id":"shot-001","inputPath":"./stills/first.png","durationMs":5000,"preset":"auto","intensity":"standard","seed":1842}
{"id":"shot-002","inputPath":"./stills/second.png","durationMs":3000}
{"id":"shot-003","inputPath":"./stills/third.png","durationMs":3000,"preset":"locked_hold","focus":[0.5,0.5],"formats":["landscape","vertical"]}
```

```bash
pnpm still-shift batch \
  --manifest ./shots.jsonl \
  --output-dir ./outputs \
  --concurrency 2
```

`durationMs`, `preset`, `intensity`, and `seed` default to the single-image CLI values. Concurrency is bounded to 1–2 renders; it defaults to 1. Each item writes `<id>.mp4`, `<id>.mp4.scene.json`, and a private `.batch-checkpoints/<id>.json` checkpoint. After all items finish, the command atomically writes `batch-results.jsonl` in input order and `batch-summary.json`. Each result record includes line number, ID, input path, request hash, reuse flag, status, and either the full `AnimationResult` (paths, warnings, checksums, timings, selected preset) or an `AnimationFailure`. The summary contains counts, reuse count, success rate, elapsed time, and paths.

`--format vertical` sets a batch-wide default. An item can set `format` for one
render, or `formats: ["landscape", "vertical"]` to render both. The latter writes
`<id>-landscape.mp4` and `<id>-vertical.mp4`, with separate result and checkpoint
IDs. Give flat vertical items a normalized `focus: [x, y]`.

The batch keeps going after an individual item fails. Exit code 0 means every manifest item has a result record, including any per-item failures; check `batch-summary.json` and `batch-results.jsonl` for their status. Exit code 2 means invalid batch configuration, and 1 means batch execution stopped before the results were complete. For a partial failure, fix the source or manifest and rerun the same command. Completed items are reused only when their request, source, scene, MP4, normalized source, and depth hashes match the checkpoint. A changed request or damaged artifact is reported as an item failure to avoid silently overwriting earlier work. An interrupted run leaves an owner lock and per-item progress markers; the next run reclaims a lock whose process has exited and rerenders an uncheckpointed item only when its request and source still match the marker. If an uncheckpointed MP4 or scene manifest exists, the batch preserves it and reports an item failure because the progress marker cannot prove who created it. Inspect and move those files before retrying. To intentionally rerender one ID, move its MP4, scene manifest, and checkpoint out of the output directory before retrying. Concurrent batch commands targeting one output directory are rejected.

The WebGL path uses the lossless in-memory PNG frame pipe by default. `STILL_SHIFT_FRAME_TRANSPORT=jpeg_pipe` selects the faster 95%-quality JPEG evaluation path. The transport is recorded in the scene manifest and result metrics; transport, depth adapter, and requested depth device are included in batch checkpoint identity. `batch-runs.jsonl` preserves each run summary so a fast retry does not replace the full-render wall-time measurement.

`pnpm test:browser:batch` verifies mixed success/failure, bounded execution, retry identity, and artifact tamper detection.

## Composition motion lint

```sh
pnpm --silent still-shift comp lint --input composition.json
pnpm --silent still-shift comp lint --input composition.json --policy policy.json --pixels true
```

Returns structured JSON diagnostics with inclusive frame ranges, severity and
property paths. Errors or failed input/measurement exit 1; warnings alone exit 0.
State checks run without a browser. `--pixels true` measures all frames using pinned
export Chromium and the continuous-motion grayscale-energy gate; it also measures
text bounds. The report distinguishes unmeasured pixels and incomplete text framing.
Use the [composition reference](../../docs/composition-reference.md#motion-linting-ce12)
for configurable thresholds, reading roles, cuts, shot partitions and severity overrides.

A `shotColor` block in the policy also checks the presenter's skin and each shot's
overall tone against a target and across cuts. No tolerance is built in: without one,
the numbers are reported and nothing is flagged. See
[skin and shot colour](../../docs/composition-reference.md#skin-and-shot-colour-cg10a).

## Composition text measurement

```sh
pnpm --silent still-shift comp measure --input program.ts
pnpm --silent still-shift comp measure --input program.ts --output program.measure.json --font-coverage strict
```

Reports every text layer's geometry as rendering lays it out, without
rendering a frame: ink and line boxes, baselines, cap and x-height lines,
per-span font metrics and boxes, word boxes, outline extent and decoration
boxes, in layer-local pixels. See the
[composition reference](../../docs/composition-reference.md#text-measurement-et6a).

## Automatic color for flat clips

These commands correct flat 8-bit SDR clips, such as Google Flow output, with
ordinary editable effects on a video layer
([CGA plan](../../docs/color-grading-engine-plan.md#cga--automatic-exposure-contrast-saturation-and-white-balance-for-flat-sdr-clips),
[effects](../../docs/composition-effect-plugins.md#grade-corrections-cga)).
Every frame is read through the composition media path, so BT.601 (`smpte170m`)
sources decode correctly.

`comp auto-color`, `comp look fit`, and `comp look apply` default to
`--engine grade`. Automatic correction uses solver 2, and look fitting writes
`still-shift-look-2`. Use `--engine legacy` to reproduce the CGA pipeline with
solver 1, Look 1, and `color.*` effects.

```sh
pnpm --silent still-shift comp color-stats --input clip.mp4 --frames 12
pnpm --silent still-shift comp look fit --before raw-clips/ --after graded-edit.mp4 --output my.look.json
pnpm --silent still-shift comp look apply --look my.look.json --input raw-clips/ --output fixed/ --strength 0.8
pnpm --silent still-shift comp look export --look my.look.json --cube my-look.cube
pnpm --silent still-shift comp look fit --engine legacy --before raw-clips/ --after graded-edit.mp4 --output my.look1.json
pnpm --silent still-shift comp auto-color --input clip.mp4 --output fixed.mp4
pnpm --silent still-shift comp auto-color --input clip.mp4 --write-composition clip.composition.json --white-balance false
pnpm --silent still-shift comp auto-color --input raw-clips/ --output fixed/ --diff review/
```

- **`color-stats`** prints deterministic statistics of evenly sampled frames:
  luma percentiles and mean, clipped/crushed shares, the saturation
  distribution, a near-neutral cast estimate and per-frame median luma.
- **`look fit`** learns one look from your own grade. `--before` takes clips
  or folders (comma-separated); `--after` is the graded edit, which may be a
  concatenation of shots cut from those clips with the same framing. It detects
  cuts, matches each shot to its source clip and frames, and writes Look 2.
  With `--engine legacy` it fits one encoded-sRGB 3×3 + offset transform and
  writes `still-shift-look-1` with per-pixel
  and 4×4-block residuals, overall and with each shot held out (`null` when
  only one shot matched, so there is nothing to hold out), plus the graded
  edit's measured `targets` (median luma, median and 90% saturation). A graded edit
  tagged BT.709 transfer is compared in its code values (as players show it and
  as `comp render` writes it); `--after-interpretation media-path` reads it
  through the composition media path instead, which since decoder 3 (D-colour)
  gives the same code values for BT.709 and sRGB transfer.
- **`look apply`** applies a look as editable `grade.*` operators. The grade
  engine reads Look 1 as a single `grade.rgb-mixer`. With `--engine legacy`,
  a compatible look applies through `color.matrix`. `--strength` defaults
  to 0.6. Use `--strength 1` for the full transform.
- **Look 2** is an ordered list of float
  `grade.*` operators (a serial node list) with its fit report, targets,
  sources and any LUT asset pinned by SHA-256. `look fit` fits three models,
  each in encoded sRGB and in linear light (a 2.2 power applied by an
  unclamped `grade.cdl` before the model and inverted after): `matrix`
  (3×3 + offset → `grade.rgb-mixer`, look 1's fit), `cdl` (slope, offset,
  power and saturation → `grade.cdl`) and `matrix-curves` (3×3 + offset, then
  a 16-point monotone curve per channel → `grade.rgb-mixer` + `grade.curves`).
  Each is measured per pixel through the renderer's own float ops, in sample
  and with each shot held out, and the lowest score wins: the mean held-out
  RMS (of 255) plus 0.002 per free parameter (12, 10 and 60). Every
  candidate's figures are in `fit.candidates`. `--model matrix|cdl|matrix-curves`
  forces a model (its better space); `--model lut` also fits a 33³
  `grade.lut` as a smoothed correction of `matrix-curves` and writes the table
  beside the look as `<output stem>.cube` (refused if it exists). Table nodes
  no sample reaches keep `matrix-curves` and are counted in `fit.lut`
  (`filledFromModel3`). The LUT is fitted once, on `matrix-curves` in its
  better space (`fit.lut.baseSpace`), and maps encoded values whichever space
  that was. A pair rarely covers the gamut, so LUT looks are only fitted on
  request. `--model` requires the grade engine. With `--engine legacy`, the
  only compatible Look 2 is a single encoded `grade.rgb-mixer`
  (`comp-look-engine` for other Look 2 models). For a LUT look, the grade
  engine reads the LUT relative to the look file and checks its pin
  (`comp-lut-checksum`). Below full strength, a
  one-operator look mixes by its own parameter (`strength`, `intensity`); a
  longer look sits behind a constant `grade.key` (`gain` = strength), closed
  by a neutral key when adaptive corrections follow.
- **`look export`** writes a look (either version) for other grading
  applications: `--cube <new.cube>` through `comp grade bake`'s bake (default
  33 points, `--size`, `--title`, `--strength` bakes that mix), reporting the
  written table's round trip through `grade.lut` against the look
  (`roundTrip.maxCodes` over 8-bit colors, with a note when it exceeds CG5's
  2-code bound); `--cdl <new.cc|.ccc|.cdl>` through `comp grade cdl-export`
  when the look is one encoded `grade.cdl` (otherwise `comp-look-export`).
- **`auto-color`** solves one static correction per clip from its statistics:
  white balance removes part of the near-neutral cast. Exposure and contrast
  adjust white and black points and use gamma to place the median in the
  0.40–0.52 midtone range, raising it by at most 0.08 or lowering it by at most
  0.05. A narrow range gets a median-pivoted S-curve. The saturation correction
  boosts muted colors while protecting strong colors and skin. Each correction is bounded, has a dead band
  and a `--strength` scale; a balanced clip is left unchanged and a high-key
  clip (median luma ≥ 0.6) keeps its exposure, so its key is kept. `--exposure`, `--contrast`,
  `--saturation` and `--white-balance` take `true`, `false` or a 0–1 scale for
  that correction alone (`--saturation 0.5` halves the vibrance boost). With
  `--look`, `--strength` scales the look (default 0.6) and only the look is
  applied unless a correction is switched on or `--adaptive true` is given;
  adaptive corrections then follow the look, scaled by `--adaptive-strength`,
  and aim for the look's `targets` instead of the defaults (the midtone range is
  centered on its median). `--strength 0 --adaptive true` uses only the
  targets.
  Default targets: median/90% HSV saturation 0.185/0.36 (vibrance ≤ 80, gain
  ≤ 1.65), an S-curve of 0.75 × (0.625 − spread), at most 0.13, when the 5–95%
  luma spread is below 0.625, and 50–90% of the near-neutral cast removed
  (≤ 20–35) depending on how much the near-neutral pixels agree. When it cools
  a cast it cannot trust, it also lowers green slightly (magenta tint 0.4 × the
  cooling), so cream stays beige instead of turning yellow.
- **Solver 2** writes automatic correction as one float `grade.*` run that
  quantizes on exit. RGB `grade.curves` hold the white-balance gains,
  unclamped `grade.cdl` handles levels, and a `grade.curves` master curve
  holds the S-curve. `grade.primary` uses `colorBoost` behind an HSL
  `grade.key` that protects skin. Solver 2 re-measures each stage through
  the grade engine. On the synthetic CGA fixtures the automatic correction
  meets the solver 1 equivalence bounds (4×4 block-mean RMS ≤ 1 and
  per-pixel p99 ≤ 3, of 255). Explicit legacy emits the original
  `color.white-balance`, `color.levels`, `color.curves`, and `color.vibrance`
  effects as applicable. See the [equivalence results](../../docs/color-grading-cga2-results.json)
  for measured differences on owner footage.
- **`--protect-highlights true`** (grade engine with adaptive correction) tries a `grade.tonal` highlight roll-off before reducing
  the strength of adaptive corrections. It applies only when the predicted
  grade exceeds the 0.3% added-clipping budget, and keeps the roll-off when
  the new prediction fits the budget. The knee is 0.9 on each channel, so the
  roll-off also lowers highlights the correction did not raise: source white
  (1.0) lands at 0.9632 (about 246 of 255). The report records the knee, that
  white level (`whitePeak`), the source clipped share, the added clipped share
  before and after (negative when the roll-off removed source clipping), and
  the 99.5% luma before and after. When using a look, enable
  adaptive correction with `--adaptive true` or a correction switch.
- **`--white-balance-model adaptation`** uses `grade.white-balance` for
  Bradford adaptation to D65. Automatic estimation uses the same conservative
  cast estimate as `gains`, the default. **`--neutral-region x,y,w,h`** selects
  a known neutral patch in source pixels and defaults to Bradford. The solver
  samples the full-resolution rectangle across its sampled frames, after any
  look, skipping clipped and extreme-luma pixels. It records coordinates,
  sample count, temperature, and tint. Omit the region to restore automatic
  estimation or choose `--white-balance-model gains` for the original model.
- **`--luma-contrast true`** applies the adaptive S-curve to luma, keeping
  chroma differences through that curve. **`--zone-exposure true`** replaces
  global white-point and gamma moves with midtone exposure. The exposure
  stage leaves luma at or above 0.85 untouched and skips high-key clips.
  Both options default to `false`. These options and Bradford require
  the grade engine and adaptive correction.
- **`--per-shot true`** (CGA2 A5) detects hard cuts and holds one editable
  adaptive grade across each shot. Keys change on the first frame of the next
  shot. It requires the grade engine. If applying a look, also pass
  `--adaptive true` or a correction switch. `--frames` is shared across shots, with up to three
  required samples per shot to include both sides of each cut and an interior
  sample, so `--frames` is a floor per shot rather than a total. A run that
  needs more than the larger of `--frames` and 96 full-resolution samples
  stops before decoding; pass a larger `--frames` to allow it. A clip with one
  detected shot uses the ordinary adaptive grade.
  `--per-shot` rejects `--neutral-region`, since one rectangle cannot mark a
  neutral in every shot.
  The report's `temporal` block lists frame ranges (end exclusive), each
  shot's effects and decisions, the authored tracks, and any strength
  reductions for neutral drift or cut mismatch.
- **`--match-frame <n>`** (CGT T4, with `--per-shot true`) matches every
  detected shot to the hero shot, the one containing source frame `n`
  (0-based), instead of correcting each shot toward the solver's defaults.
  Each other shot gets one editable `grade.cdl` (`auto-shot-match`), held
  from its cut, that matches the hero's median luma (through the power, so
  black and white stay put), neutral balance (red/green and blue/green of
  the near-neutral pixels, through the slopes) and mean saturation, after
  any look. Contrast is not matched: the darkest and brightest pixels depend
  on what is in frame. The hero gets no correction. A dimension is matched
  only inside its bound: median luma within ±0.12 of the hero's, each
  neutral ratio within ±10 %, and a saturation ratio of 0.8–1.25. Outside
  it, that dimension stays at source and is listed under `outside`, so a
  deliberately different shot (a high-key studio shot among room shots) is
  not forced to match. The added-clipping budget and the per-shot cut and
  drift safeguards still apply. The report's `temporal.match` block gives
  the hero and, per shot, the tone before, the target and the prediction;
  `solver` is `still-shift-shot-match-1`. A clip with one detected shot is
  its own hero and is left unchanged. `--match-frame` takes one clip, not a
  folder. `--adaptive-strength` (or `--strength` without a look) scales the
  match, and `--exposure`, `--white-balance` and `--saturation` switch or
  scale the luma, neutral and saturation matches. `--contrast`,
  `--protect-highlights`, `--white-balance-model adaptation`,
  `--luma-contrast` and `--zone-exposure` are A4 solver options and fail
  with `--match-frame`.
- **`--skin-matte <m.%06d.png|auto> --skin-reference <still>
--skin-reference-matte <mask|auto>`** (CGT T4, with `--per-shot true`) match
  the presenter's skin in every shot to one reference still, after any look
  and `--match-frame`.
  - **Inputs:**
    - `--skin-matte` is the clip's skin matte: one opaque gray PNG per source
      frame (white is skin), numbered from 0, made on this input.
      `auto` makes it with the local matte worker (see below).
    - `--skin-reference` is a PNG or JPEG of the presenter, and
      `--skin-reference-matte` is its skin mask at the same size, or
      `auto`.
    - The still's pixels are read as sRGB. A still with an embedded ICC
      profile that is not sRGB (Display P3 or Adobe RGB, for example) is
      refused; convert it to sRGB first. So is a JPEG stored rotated or
      mirrored (many phone photos are); save an upright copy first.
  - **`auto`:** the [matte worker](../../services/matte-worker/README.md)
    finds skin with MediaPipe and follows it through each detected shot with
    SAM 2.1, on this computer.
    - Install its runtime once with `still-shift setup matte`. In a
      repository checkout, `uv sync --frozen` does the same. The first run
      downloads about 340 MB of model weights.
    - It takes about 3 seconds a frame on the CPU, and is cached by the
      clip's content. `STILL_SHIFT_MATTE_DEVICE=mps` uses an Apple GPU, which
      does not promise the same bytes every time.
    - The frames are copied to `<report>.skin-matte/`. The report's
      `matte.worker` block records the models and each shot's verdict. A shot
      the worker rejects has a black matte and is reported `no-skin`.
    - Look at the matte before you rely on it. Skin-coloured objects next to
      skin can be included. MediaPipe is weaker on the darkest skin (Monk tones
      9–10, by its [model card](../../docs/cgt-t5-matte-models.md)); pass your
      own matte if the automatic one misses skin or is rejected.
    - `auto` takes all the skin in the reference still, legs and arms
      included, so a full-length photo's target can differ from its face's
      colour. Pass a mask, or a still cropped to the face, to aim at the face.
  - **Target:** the mean CIELAB a\* and b\* of the mask's core (more than
    10 px inside it). Lightness is not matched, so each shot keeps its own
    L\* and lighting.
  - **What is written:** one `grade.key` (`auto-skin-match-key`) reads the
    matte through a hidden `skin-matte` sequence layer and scopes one
    `grade.cdl` (`auto-skin-match`). Its per-channel slopes are fitted to
    each shot's skin core and held from the shot's cut, so pixels outside
    the matte are unchanged.
  - **Bounds:**
    - A shot is moved at most 6 Δab. A shot further away moves 6 Δab
      toward the reference and is reported `outside`.
    - A shot within 0.5 Δab is left alone (`within-dead-band`).
    - A shot with fewer than 2,000 core pixels over its samples is
      reported `no-skin`.
    - Slopes stay within 0.8–1.25. A move that would clip more than 0.3 %
      of the skin core is scaled ×0.75, up to four times. A shot that still
      clips too much is left uncorrected and reported `clipped`.
  - **Feathering:** every corrected shot reads a feathered copy of its
    matte frames, blurred with the engine's three-box Gaussian for σ 3 px.
    On LST121 a hard edge failed the engine plan's decision 15(a) flicker
    bound even at a 1.15 Δab move, so the owner chose a soft edge for
    every corrected shot.
  - **Files:** beside the report, `<report>.skin-matte.json` pins the matte
    frames, and `<report>.skin-matte-feathered/` with its `.json` holds the
    feathered copy. Both must be new paths, and a failed run removes them.
  - **Report:** `temporal.skin` (`still-shift-skin-match-1`) gives the
    reference's hashes and Lab, the matte manifests, and per shot the
    status, core pixels, the before, target and predicted Lab, the distance
    to the reference before and after, the correction, the clip scale, the
    feather and the slopes. The prediction reads the matte exactly as the
    renderer draws it.
  - **Other options:** `--adaptive-strength` (or `--strength` without a
    look) scales the move. The options go together and take one clip, not
    a folder.
- **`--scopes`** and **`--diff <folder>`** (CGA2, both commands) measure the
  correction on scopes. Report 2 (`still-shift-auto-color-report-2`) adds
  `engine`, `solver` (when the solver ran; not for `look apply`) and a
  `scopes` block: the `comp scopes` measurement
  (`still-shift-color-scopes-1`: channel black/white points, the 10° hue
  histogram, the skin line and its deviation from 123°, false-color shares
  and exposure zones) of the sampled frames before and predicted after, and
  `change.absoluteSkinDeviation` (|after| − |before| deviation, degrees;
  negative moves skin toward the line). Grade always writes report 2.
  Explicit legacy writes report 1 with the original bytes, or report 2
  with `--scopes true`. Use `--scopes false` only with legacy.
  `--diff` writes `comp grade diff`'s split
  still and contact sheet for each clip as `<stem>.still.png` and
  `<stem>.sheet.png` in the folder; after is the rendered output (exactly the
  images `comp grade diff` gives for input and output), or the exact
  prediction when only `--write-composition` is given. Existing files are
  refused before any work. The CGA owner-sheet script
  (`scripts/color/cga-owner-evaluation.ts`) stays for legacy runs.

`auto-color` and `look apply` keep the source audio as a native audio layer and
render H.264 with the Canvas backend by default (`--backend webgl2` gives the same
bytes for these effects). They write `<output>.auto-color.json` (validated by
`AutoColorReportSchema` before it is written): the effects,
solver decisions, statistics before and predicted after, the rendered output's
frame count, duration and measured statistics, the prediction-to-output RMS and
an audio comparison. `--write-composition` saves the editable composition (asset
paths relative to it) instead of, or as well as, rendering. A folder input needs a
folder `--output` (and/or `--write-composition`); each clip is processed in turn,
failures are recorded and the rest continue, and `auto-color-summary.json` lists
the results (exit 1 when any clip failed). Outputs must not already exist. The
source must have an integer frame rate up to 60 fps. Software checks are not
visual acceptance: review the result yourself.

## Color measurement: scopes, probe and grade diff

These commands measure what a grade does, so a person or an AI can check a
change by numbers
([CG3 plan](../../docs/color-grading-engine-plan.md#cg3--scopes-probes-and-machine-readable-measurement)).
`probe` and `product-color` render native-video layers as well as images.
Reports are deterministic JSON; outputs are never overwritten.

```sh
pnpm --silent still-shift comp scopes --input clip.mp4 --frames 12 --images scopes/
pnpm --silent still-shift comp scopes --input clip.mp4 --frame-range 48:96 --region 400,300,200,200
pnpm --silent still-shift comp probe --input graded.composition.json --layer clip --at 512,300 --radius 2 --frame 24
pnpm --silent still-shift comp grade diff --before raw.mp4 --after graded.mp4 --still split.png --sheet sheet.png
pnpm --silent still-shift comp product-color --input graded.composition.json --spec product.json
```

- **`scopes`** reads a clip through the composition media path (the pixels the
  renderer draws). Select evenly sampled `--frames` (default 12) or a
  `--frame-range start:end` (end exclusive), and optionally a `--region
x,y,w,h`. The report (`still-shift-color-scopes-1`, validated by a schema)
  embeds the `color-stats` statistics unchanged and adds per-channel black and
  white points (0.5% and 99.5%), a 10° hue histogram of chromatic pixels, the
  skin-tone line (mean vectorscope angle of skin-like pixels and its deviation
  from 123°), false-color shares and ten exposure zones. `--images` writes
  `waveform.png`, `parade.png` (RGB), `parade-yrgb.png`, `parade-ycbcr.png`
  (chroma centred), `vectorscope.png` (with the skin line) and
  `cie1931.png` into a new folder. Frames are decoded in batches within the
  media limit for live decoded pictures (`mediaLimits.decodedFrameBytes`, 128
  MiB by default), so long ranges fit; a single frame over the limit fails
  with `comp-scope-limit` before decoding.
- **`probe`** renders a composition frame once per stage of one layer's effect
  stack (the input, then after each effect) and reports the pixel at `--at` (a
  square of side 2·`--radius`+1) or a `--region`, in encoded, linear, HSL,
  CIELAB and OKLab coordinates, plus suggested HSL qualifier ranges for the
  region (at most 3840×2160 pixels; a larger one fails with
  `comp-probe-region`). Other layers are disabled unless `--isolate false`; the layer's
  parents stay, and so does a group's content (the layers parented into it).
  Values are the renderer's 8-bit output (`--backend canvas2d` is the float64
  grade reference exactly). The qualifier suggestion (and CG6's `gradeKey` and
  `gradeKeySampled`) reads what a `grade.key` reads: the layer's straight
  value, at full opacity with the normal blend over no background, and only
  the pixels the layer covers (null when it covers none of the region).
  A `grade.chroma` stage also reports `gamutReduced`: the `pixels` (and their
  `fraction` of the covered ones) that asked for more chroma than the working
  gamut holds. The renderer counts them from the unclamped value that stage
  reads, before any `grade.key` mixes the result.
- **`grade diff`** compares two clips of one size: both statistics and their
  changes (luma percentiles, saturation, neutral cast), a split still of the
  middle sampled frame (before left, after right) and a contact sheet (one row
  per sampled frame, before | after).
- **`product-color`** measures a product's colour per shot against a
  reference colour, before and after one layer's grade
  ([CGT T1](../../docs/color-grading-engine-plan.md#t1--measurement-comp-probe-on-video-and-a-product-colour-report)).
  The `--spec` file (`still-shift-product-color-spec-1`) names the `layer`;
  the `reference` as CIELAB values (`{ "lab": [L, a, b] }`) or a region of an
  image (`{ "image": "listing.jpg", "region": {…} }`, relative to the spec,
  decoded by FFmpeg as sRGB; an embedded ICC profile is not applied); and the
  `shots`, each an `id`, its `frames` `[start, end)` and the product's
  `region`. Optional: `samples` per shot (default 3, at bin centres inside
  the shot, away from its cuts), a `gate` on the source pixels (`lightness`
  `[min, max]` L\*, `chromaMax` C\*), `hueMinChroma` (default 6: below it no
  hue angle is reported, because it is unstable near neutral) and a
  `tolerance`. Each sampled frame is rendered twice with the layer isolated
  as a key reads it: with no effects (source) and with its whole stack
  (graded). Pixels are selected from the source only (fully covered and
  inside the gate), so the grade cannot change which pixels are measured; if
  the graded render does not fully cover every selected pixel, the run fails
  with `comp-product-color-coverage`.
  Per shot the report (`still-shift-product-color-1`) gives, as means of the
  frames' per-channel medians: the source and graded L\*a\*b\*, chroma, hue,
  offset and a\*b\* distance to the reference, the grade's a\*b\* shift
  (the graded median minus the source median, so source offset plus shift is
  exactly the graded offset) with the median per-pixel shift beside it
  (`pixelShift`; the two differ when pixels move unevenly), ΔL\*
  apart (never judged), and the spread across sampled frames (null when only
  one frame was sampled). A reference image region also reports its a\* and
  b\* interquartile ranges. Verdicts
  appear only for bounds given in `tolerance`. A distance bound
  (`sourceDistance`, `gradeShift`, `totalDistance`, `addedDistance`, each
  `{ pass, fail }`) gives `pass` up to `pass`, `fail` above `fail` and
  `review` between. `grade.addedDistance` is the graded distance to the
  reference minus the source distance: how much farther the grade left the
  product (negative when it moved it closer). It does not charge the scene's
  own light to the grade, which `totalDistance` does, so prefer it for
  judging a grade. The `gradedA` range (`{ min, max }` of graded a\*) gives
  `pass` inside it and `review` outside; it never fails. No bound has a
  default, so calibrate them on frames you have reviewed; the first owner
  calibration (one Reel of cream trousers) is recorded in the
  [engine plan](../../docs/color-grading-engine-plan.md#owner-decisions)
  (decision 11). The grade measured is the layer's own
  stack, which may hold only colour effects (`grade.*` and `color.*`); any
  other enabled effect (a blur, a transform, grain) fails with
  `comp-product-color-effects`, because it moves or mixes pixels. A grade on
  an adjustment layer is not included.

## Edge flicker of a matted correction

A correction bound to a matte can flicker along the matte's edge. `comp
matte-flicker` (CGT T5) measures how much flicker the correction adds in each
shot, and shows the shots worth a look:

```bash
pnpm --silent still-shift comp matte-flicker --input fixed.composition.json --output flicker-review
```

- **What it compares:** the composition as it is, and the same composition
  with one effect switched off. The default is skin matching
  (`auto-skin-match`, matte `skin-matte`). Name another with `--effect` and
  `--matte`. Give `--before <composition>` instead of `--effect` for a hold
  that is built from layers.
- **The number:** the worst frame's 95th percentile of added flicker, in Δab,
  over the pixels within 6 px of the matte's edge. Movement is taken out with
  optical flow (RAFT) first. It is measured at the correction the shot
  actually gets.
- **A flag is not a failure.** A shot above 0.5 Δab is listed in
  `flaggedShots` and gets a close-up of its worst area,
  `shot-NN.before-after.mp4` (before on the left). A person decides whether the
  flicker shows. The number alone cannot tell: accepted shots have measured up
  to 2.4 Δab.
- **Matte and shots:** the matte needs one frame per composition frame, at the
  composition's size. Shots are the video's hard cuts unless given, as in
  `--shots 0:72,72:144`.
- **Output:** a new folder with `matte-flicker.json` and the close-ups.
- **Cost:** the composition is rendered twice, to temporary PNG frames in the
  output folder. The flow model (20 MB) is downloaded on the first run.

## Grade interchange: LUTs and ASC CDL

```sh
pnpm --silent still-shift comp grade bake --input graded.composition.json --layer clip --size 33 --output look.cube
pnpm --silent still-shift comp grade cdl-export --input graded.composition.json --layer clip --output shot.cc
pnpm --silent still-shift comp grade cdl-import --input shots.ccc --correction shot_010
```

- **`grade bake`** evaluates a root layer's effect stack at `--frame`
  (default 0) and writes it as a 3D `.cube` (`--size` 2–129 grid points,
  default 33; optional `--title`) over the 0–1 input range. Only pointwise
  `grade.*` operators fit in a LUT; `grade.key`, `grade.midtone-detail` and any
  other enabled effect fail with `comp-grade-not-pointwise` naming it. Disabled and neutral effects are listed
  as skipped. A 33³ bake reproduces the stack within 2 code values (65³ within
  1); see [LUTs and CDL interchange](../../docs/composition-effect-plugins.md#luts-and-cdl-interchange-cg5).
- **`grade cdl-export`** writes the layer's enabled `grade.cdl` effects (or
  one, `--effect`) as `.cc` (exactly one correction), `.ccc` or `.cdl`, chosen
  by the extension. Each correction's id is the effect id. Values are written
  as the shortest decimal that reads back as the same number, so they survive
  exactly; the report notes effects in the unclamped style (`clamp` 0), which
  ASC readers apply with the Release 1.2 clamp.
- **`grade cdl-import`** reads `.cc`, `.ccc` or `.cdl` and prints
  `grade.cdl` effect instances (all corrections, or `--correction id`), with
  `clamp` 1 (Release 1.2) unless `--clamp false`. Values outside `grade.cdl`'s
  bounds fail with `comp-cdl-range`. A correction id that is not a composition
  id (`001`, `shot 010`) becomes `cdl-001`, `cdl-shot-010` (made unique); the
  report's `renamed` lists each source id beside its effect id. Numbers are
  re-spelled canonically (`1.0000` → `1`): the values survive exactly, the
  original spelling does not.

Outputs are never overwritten. Pin a baked `.cube` as a `lut` asset to apply it
with `grade.lut`.

## Narration timing and passages

```sh
pnpm still-shift passage import-narration --plan passage.json --narration narration.wav --timing words.json --mode match --output timed-passage.json
pnpm still-shift passage lint --plan timed-passage.json --format vertical
```

`import-narration` accepts measured word JSON or SRT. `--mode match` retimes existing
unique phrases; `--mode add` creates unbound transcript cues. Linked animation,
poses, actions and sound anchors follow their cue IDs. The importer validates real
audio and cue/event ranges, writes a fresh plan and returns timing changes. Supply
aligned timing from your narration workflow; this command does not transcribe or
generate speech. See [narration import](../../docs/narration-timing.md).

Full passage preparation/export uses checkout scripts and the Passage workbench:

```sh
pnpm story:passage --plan timed-passage.json --narration narration.wav --output-dir passage-output
pnpm story:passage --plan timed-passage.json --silent --renderer composition --backend webgl2 --output-dir native-passage
pnpm story:package --plan timed-passage.json --narration narration.wav --output-dir portable-passage
```

Choose exactly one audio mode: `--narration`, `--soundtrack`, `--sound-only`,
`--silent` or `--prepare-only`. `--renderer composition` compiles family beats or
uses authored native composition picture files, sharing the evaluator/renderer
with program preview. `--composition-beats <map.json>` loads a map of beat IDs to
authored native composition picture files;
`--backend webgl2` requires the composition renderer. Range renders use
`--start-frame`/`--end-frame`, or select `--beat`; `--resume` uses verified caches.
Saved output contains the picture, render report and linked source metadata.
The [passage guide](../../docs/user-guide.md#build-a-passage) covers linked events,
revision history, portability, review packages and native beat authoring.

## Soundtrack projects and optional SFX

Use a saved `soundtrack-project-1` for tracks/buses, precise clips, gain/pan/fades,
automation, filters, ducking and optional master limiting. Native composition
audio and legacy passage audio remain separate supported routes.

In the checkout, use `pnpm soundtrack:setup`; in an npm project, install `uv` and run
`npx still-shift setup soundtrack`. Set `STILL_SHIFT_SOUNDTRACK_PYTHON` to the printed
Python path for rendering. `STILL_SHIFT_SOUNDTRACK_ENV` selects another environment
at setup. Audio runtime binaries are installed separately.

```sh
pnpm still-shift soundtrack validate --project soundtrack.json
pnpm still-shift soundtrack inspect --project soundtrack.json --json
pnpm still-shift soundtrack edit --project soundtrack.json --revision 0 --operations edits.json
pnpm still-shift soundtrack render --project soundtrack.json --output-dir audio-render --stems
pnpm still-shift soundtrack render --project soundtrack.json --output-dir audio-range --range 24000:96000
pnpm still-shift soundtrack retime --project soundtrack.json --revision 1 --passage timed-passage.json
pnpm still-shift soundtrack package --project soundtrack.json --output-dir portable-audio
pnpm still-shift soundtrack from-passage --passage timed-passage.json --narration narration.wav --output new-soundtrack.json
```

Edits and retimes require the project's actual revision. Edit operations can also
come from stdin using `--operations -`; updates preserve bounded undo/redo history.
Range positions are 48 kHz sample indices with an exclusive end. Render directories
and package destinations must be fresh. Packaging verifies and includes the original
source bytes; the optional `--stems` export supports later editing. See the
[soundtrack project guide](../../docs/soundtrack-project.md) for the complete schema,
DSP bounds, headroom, memory and package semantics.

```sh
pnpm still-shift sfx generate --provider elevenlabs --id door-knock --prompt "A short wooden door knock" --duration 1 --output-dir new-sfx
```

The provider generator requires `ELEVENLABS_API_KEY` in the server environment and
consumes paid account credits. It accepts 0.5–30 seconds, optional
`--prompt-influence 0..1` and `--loop true|false`, and writes the asset plus provenance.
Each request needs a fresh directory; paid failures are never automatically retried.
Use the generated local asset in a passage or saved soundtrack.
