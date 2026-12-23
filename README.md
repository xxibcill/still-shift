# Still Shift

## npm release

A `0.1.1` documentation patch candidate is being prepared with complete feature
guides, both authoring/discovery skills and valid installed-package links. It
requires fresh release verification before publication; `0.1.0` remains the
published checkpoint. See the [patch plan](./docs/npm-patch-0.1.1-plan.md).

[still-shift@0.1.0](https://www.npmjs.com/package/still-shift) is published with the CLI and composition APIs,
licensed under GPL-3.0-only. The root package is public; the six internal workspace
modules remain private. Build and test
the archive locally with `pnpm test:package`; use `pnpm release:check` for the full
software and installed-package release gate. The public registry's `latest` tag
points to `0.1.0`; its downloaded archive exactly matches the tested release.
Technical verification passed in stages, with all 26 final package checks passing.
The owner confirmed catalog authorship; it is included under GPL-3.0-only. See the
[release plan](./docs/npm-release-plan.md), [verification record](./docs/npm-release-results.json) and
[package usage guide](./docs/npm-package-readme.md). Soundtrack support uses an
explicitly installed audio runtime; no backend binaries ship in the archive.

With Node 22.23.1 or newer in the Node 22 series:

```sh
npm install still-shift@0.1.0
npx still-shift --version
```

## Development and releases

`main` is the default branch for development. `production` holds the latest
approved release checkpoint, starting with the source for the published `0.1.0`
release. Feature and documentation PRs target `main`; reviewed release promotions
and urgent hotfixes target `production`. Fixed version tags identify individual
releases, and released hotfixes return to `main` before the next regular release.

See [CONTRIBUTING.md](./CONTRIBUTING.md) for the branch workflow, local checks and
manual release process, and [AGENTS.md](./AGENTS.md) for repository instructions.
GitHub Actions remain disabled.

## Start here

Read the **[user guide and feature map](./docs/user-guide.md)** to choose a workflow,
find the right Lab screen, see required inputs and try an export. Its
[implemented feature map](./docs/user-guide.md#implemented-feature-map) covers
compositions, typography, shapes/effects, cameras/depth/lighting, media/audio,
puppet animation, soundtrack projects, recipes, passages, commerce, shared
components, export profiles, caching, parallel rendering and batch processing.
Start with [npm or checkout setup](./docs/user-guide.md#install-or-use-a-checkout)
and the commands appropriate to your selected runtime.

For AI-assisted guidance, use the **[ask-still-shift skill](./skills/ask-still-shift/SKILL.md)**:
`Use $ask-still-shift to explain which features fit what I want to make.`
The guide includes [installation and example questions](./docs/user-guide.md#ask-an-ai-about-still-shift).

For custom visual work, use `composition-1` JSON or the TypeScript composition
builder. Story and commerce formats provide recipe/component authoring; cinematic
inputs retain their camera recipes. Their visual vocabulary is frozen, and
`illustrated-scene-1` is frozen entirely. New rendering capabilities belong in
`composition-1`; see the [format and contribution rules](./docs/composition-contributing.md).

## Product direction

Still Shift aims to lower the cost of faceless YouTube videos by automatically mixing
animated still images, moving text and graphics, and selected AI video clips. Still
images may use several animation methods; depth-based parallax is only one of them.
The [active roadmap](./ROADMAP.md) prioritizes composition completion and a
supported explanatory-video production proof. The original Phase 0 experiment is
[archived](./docs/archive/roadmap-phase-0-2026-10-08.md), with its acceptance gates
still open. See [product positioning](./docs/product-positioning.md) for the owner-stated goal,
candidate approaches, relationship to existing tools, and measures of success.

## Story engine and authoring tools

The [passage workbench and engine guide](./docs/story-engine-tooling.md) covers
shared compilation, cue-based retiming, reusable templates/styles, explicit
continuity, Lab editing and incremental rendering. Run `pnpm lab` and open
`/passage.html` to edit a technical fixture. The [E1–E6 tracker](./docs/story-engine-tooling-plan.md)
records the completed implementation, verification and supported limits.
Existing scenes serve as regression fixtures; episode production is tracked separately.

## Current implementation

**Programmable compositions:** Author JSON or TypeScript with pinned image/font
assets, native shapes and text, keyframes, signals, constraints, expressions,
procedural motion, precomps, masks/mattes, blend/adjustment layers, effects and
shutter motion blur. Preview/watch, validate, lint, normalize, bake or export JSON
with `still-shift comp`; tune keys and curves in the composition inspector.
See [composition authoring](./docs/user-guide.md#evaluate-and-render-programmable-compositions).

**Camera, media and deformation:** Native xyz planes and one/two-node cameras
provide 2.5D perspective/focus; WebGL2 adds prepared depth displacement and bounded
flat ambient/point/spot lights. Supplied video, PNG sequences and native audio
render with checked preparation, trim/remapping and waveforms. Mesh warp and
puppet pins bend supplied artwork with stiffness/overlap regions. These are
implemented building blocks. See the [complete feature map](./docs/user-guide.md#implemented-feature-map).

**Solid 3D and mechanisms:** Native meshes and world text share Three.js depth
and lighting. Bounded rigid glTF/GLB preparation provides verified PBR source3
resources for composition preview/export. Saved mechanism families and supplied
narration cues provide reusable controls, camera recipes, native plates and
artifact-specific QA/evidence, with durable production queues and reports.
Tapes, ties and clothespegs remain candidate families; original episode/pilot and
whole factual/material/continuous/listening review stay separate. See
[native PBR](./docs/native-pbr-resources.md), [rigid imports](./docs/rigid-gltf-import.md),
[mechanism packs](./docs/mechanism-pack-api.md) and
[production queues](./docs/mechanism-production-queue.md).

**Delivery and soundtracks:** Composition exports include H.264, HEVC10,
ProRes422HQ, ProRes4444, VP9 alpha and PNG8/PNG16 sequences, plus optional static
caching and one–four render workers. Saved soundtrack projects provide editable
tracks/clips/buses, gain/pan/fades, automation, filters, ducking, limiting, stems,
range renders and portable packages, using a separately installed runtime. Native
composition audio remains separate. See [export options](./docs/user-guide.md#composition-export-formats-and-rendering-options)
and [saved soundtracks](./docs/user-guide.md#saved-soundtrack-layers).

**Illustrated sequences:** Three reusable templates turn still artwork into a
detail reveal, an action with an exact state change, and a consequence shot.
The [30-second example and reuse guide](./docs/illustrated-sequence.md) includes
cue-linked timing, replaceable artwork and continuous camera movement. Open the
example from the Passage workbench. It includes silent, narration-paced and
[linked sound](./docs/passage-audio.md) versions. Sound cues follow edited animation
timing in Lab playback and MP4 export.

Optional [ElevenLabs SFX generation](./docs/passage-audio.md#optional-elevenlabs-generation)
is available in the Passage Lab and through `pnpm still-shift sfx generate`.
Set `ELEVENLABS_API_KEY` on the server to generate reusable sound assets.

**Narration timing import:** Load WAV/MP3 plus word JSON or SRT, preview cue changes,
and apply them as one undoable edit. Existing animation and sound links follow.
Use the Passage Lab or `pnpm still-shift passage import-narration`; see the
[timing guide and new 36-second story](./docs/narration-timing.md).

**Text containers and character acting:** Caption panels, speech balloons and
thought clouds render with native text. Named image poses can change on narration
cues or visual events, with optional foot registration and short blends. Edit them
in the Passage Lab. Reusable walk, knock, offer, receive and react actions coordinate
poses and movement; held props follow named hand anchors and transfer between
characters. See the [authoring guide](./docs/story-acting.md) and the 36-second
example with seven additional image-model poses.

**Vertical video:** Single-image renders can request 1080×1920 with
`--format vertical`; depth motion estimates a focal crop or accepts `--focus
x,y`. The Lab previews both orientations and shows optional framing guides.
Prepared illustrated scenes need a resolved vertical variant. Cinematic scenes
can select one from the catalog or attempt automatic reframe, with a coverage
report when their art cannot fill the portrait camera. Story passages use
authored `formats.vertical` overrides. See the [vertical workflow](./docs/user-guide.md#vertical-video)
and [engineering tracker](./docs/vertical-video-plan.md). The
[phone-frame gallery](./docs/review/vertical-video/README.md) shows decoded depth,
illustrated, story, cinematic and commerce export samples.

**Beat plans** now prepare and render both narrated Story Motion passages from
JSON. Each beat records its communication purpose, focal subjects, evidence
qualification, narration cues and intended intensity. The review page provides
cue seeking, a passage timeline and downloadable editorial feedback. See the
[authoring workflow](./docs/story-beat-planning.md) and run `pnpm story:passage`
with a plan, fresh output directory and narration, silent or preparation mode.

**Story Motion** now provides seven reusable narrative recipes: Unequal Margins,
Access Constraint, Relationship Build, Evidence Boundary, Dated System Break,
Category Swap and Motif Resolve. Open `/illustrated.html?collection=story` in the
lab for playback, scrubbing and narration-cue timing. See the
[implementation guide and rendered gallery](./docs/story-motion-implementation.md)
for prepared inputs, CLI export, verification and remaining S01E01 integration.
All seven now share an original illustrated art kit, pinned channel fonts and
distinct compositions; see the [visual gallery and narrated proof](./docs/story-motion-visual-implementation.md).

**Continuous storytelling** now has an opt-in camera/choreography engine and an
Unequal Margins prototype. The [P2 review and measurements](./docs/story-motion-continuous-implementation.md)
include a paired gallery, energy plots and phone captures. The remaining library
and passage roll-out awaits the plan’s required owner review.

**Cinematic Parallax** is one layered-camera family with anchored sweep, push-in,
lateral track, foreground reveal, Rising Vista, Curved Approach, Detail to World,
Focus Handoff and Dolly-Zoom Tension. Use the lab's variation/scene, strength and duration
controls to explore it. New variations start with one short
preview using the existing renderer:

```sh
pnpm cinematic:preview --scene benchmarks/fixtures/cinematic-illustrated/ci-02-lateral-track.json --duration 4 --strength dramatic --output benchmarks/results/quick-track.mp4
```

This writes one video, its input/verification metadata and a review page. See the
[updated iteration plan](./docs/cinematic-template-plan.md). The earlier multi-clip
render commands remain available when a comparison is needed.

[Rising Vista and Curved Approach](./docs/parallax-path-variations.md) add a vertical
rise and a bowed forward path, with one four-second preview each.
[Detail to World](./docs/detail-to-world-implementation.md) adds a researched axial
pullback from the vessel to its wider chamber.
[Focus Handoff](./docs/focus-handoff-implementation.md) transfers sharpness from
foreground masonry to the courtyard figure.
[Dolly-Zoom Tension](./docs/dolly-zoom-implementation.md) couples camera distance
and field of view to keep the subject's scale while changing its surroundings.

The original image-animation foundation remains supported. The depth worker
prepares/caches normalized images and validated depth assets; the image preview
and CLI provide conservative depth-based motion alongside flat editorial presets.

The v0.1 fake animation path remains available with `--adapter noop` for compatibility
checks; it writes an explicitly labeled `.noop.json` artifact.

## Pinned toolchain

| Tool             | Version                                  |
| ---------------- | ---------------------------------------- |
| Node.js          | 22.23.1                                  |
| pnpm             | 10.29.3                                  |
| Python           | 3.12.11                                  |
| uv               | 0.7.12                                   |
| Playwright       | 1.62.1                                   |
| Chromium         | 151.0.7922.34 (Playwright revision 1234) |
| FFmpeg / ffprobe | 8.0.1                                    |

The canonical machine-readable pins are in [`toolchain.json`](./toolchain.json).
`.tool-versions`, `.node-version`, `.nvmrc`, `.python-version`, lockfiles, and exact
package versions make the pins usable by common local tool managers.

## Install

Install the versions above using your preferred version manager, then run:

```bash
corepack enable
corepack prepare pnpm@10.29.3 --activate
pnpm install --frozen-lockfile
uv sync --frozen --python 3.12.11
pnpm browser:install
```

FFmpeg and ffprobe 8.0.1 must be available on `PATH`. The check command verifies all
pins and launches the installed Chromium binary, so version drift or a missing browser
fails visibly.

## Verify

See the [technical debt audit and completed cleanup](./docs/technical-debt-audit.md)
for the engineering findings, completed fixes, and verification limits.

Start with `pnpm check:fast` for normal edits and `pnpm check:runtime` for changes
to workers, exports, or Lab workflows. See [verification tiers](./docs/verification.md)
for prerequisites, bounded concurrency, local verification and the full release gate.

Run the software checks individually:

```bash
pnpm check
pnpm benchmark
```

Run the complete local technical release gate with:

```bash
pnpm check:all
```

`check:all` runs `pnpm check && pnpm benchmark`. The owner discarded the retired
Phase 0 corpus requirement on 2026-10-09. `pnpm corpus:check` remains available
only for that historical experiment; it no longer blocks production release.
For measured checks and remaining production inputs/review, see the
[production release preparation](./docs/production-release-preparation.md).
Passing software checks does not imply human production acceptance.

Individual commands are also available:

```bash
pnpm format:check
pnpm lint
pnpm build
pnpm test:unit
pnpm test:integration
pnpm test:depth
pnpm test:matte
pnpm benchmark
pnpm toolchain:check
pnpm depth:prepare -- --input path/to/image.png --adapter fake
pnpm depth:contact-sheet -- --manifest benchmarks/corpus-manifest.json
pnpm lab
```

## Animate one image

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

The command prints one machine-readable `AnimationResult` and writes the MP4 plus a
sibling `.scene.json` manifest. See the [CLI contract](./tools/still-shift-cli/README.md)
for fallback behavior, hashes, and exit codes.
Add `--format vertical` for 1080×1920 output; `--focus 0.55,0.42` selects a
normalized focal point when the depth estimate is unsuitable or unavailable.

## Exercise the v0.1 no-op adapter

```bash
pnpm --silent still-shift animate \
  --input tests/fixtures/source-placeholder.txt \
  --output /tmp/still-shift-example.noop.json \
  --duration 5 \
  --preset auto \
  --intensity standard \
  --seed 1842 \
  --adapter noop
```

The command prints an `AnimationResult` JSON record. It also writes the no-op artifact
and a sibling `.scene.json` manifest. Repeated requests with the same source bytes and
animation parameters produce identical source, scene, and output checksums.

## Prepare depth with v0.2

The depth worker can also be run separately from the animation CLI:

```bash
pnpm depth:prepare -- --input path/to/image.png
```

The first run downloads the pinned Depth Anything V2 Small weights. Use
`--adapter fake` to prepare deterministic fixture depth without downloading model
weights. Both modes write a normalized source image, raw float depth, a renderer-ready
depth texture, a provenance manifest, and cache metrics. See
[`services/depth-worker/README.md`](./services/depth-worker/README.md) for options and
the corpus contact-sheet command.

## Preview with v0.3

Run `pnpm lab` and open `http://127.0.0.1:4173/`. Select a real corpus entry when
available, or load the `source.png` and `depth.png` files from one `depth:prepare`
result. The lab shows the source, depth texture, resolved parameters, frame scrubber,
and animated preview. It can build a corpus preview gallery once the required real
images are supplied. See [`apps/lab/README.md`](./apps/lab/README.md).

## Historical Phase 0 frozen corpus requirement

This requirement belongs to the archived Phase 0 experiment. Its unfinished gates
remain unverified; reopening it requires an explicit scope decision and
representative inputs. Current milestone fixtures and acceptance checks are
tracked in their owning plans.

The owner removed this corpus requirement from production release on 2026-10-09.
The following procedure is retained for historical reproduction only.

[`benchmarks/corpus-manifest.json`](./benchmarks/corpus-manifest.json) is a valid v0.1
manifest, but it is intentionally marked `incomplete`: the repository does not contain
the required 30–50 images from real explainer projects. The schema, runtime validation,
metadata fixture, ignored private-media directory, and freeze-readiness command are in
place.

After the real images and reviewed metadata are supplied, run:

```bash
pnpm corpus:check
```

That command remains non-zero until the target count, category coverage, project
provenance, rights, checksums, outstanding requirements, explicit review sign-off, and
freeze metadata are complete. Do not begin renderer tuning against a substitute demo
corpus.

See the [archived Phase 0 roadmap](./docs/archive/roadmap-phase-0-2026-10-08.md) and
[`Phase_0_Implementation_Plan.md`](./Phase_0_Implementation_Plan.md) for the exact scope
and historical gates. See the [active roadmap](./ROADMAP.md) for current priorities.
