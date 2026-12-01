# Verification tiers

Use the pinned Node and pnpm versions in `toolchain.json` for every tier. Runtime
checks additionally require the pinned Python/uv environment, FFmpeg/FFprobe,
and installed Playwright Chromium. `pnpm toolchain:check` verifies them.

| Command                   | Purpose                                                                                                                          | Prerequisites                                   |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `pnpm check:fast`         | Generated schema, package boundaries, TypeScript formatting/lint/type checks, package declaration types, and unit behavior tests | Node, pnpm, installed workspace dependencies    |
| `pnpm test:runtime`       | Filesystem/process locks, cancellation, cache recovery, and FFmpeg evidence tests                                                | Python, FFmpeg; OS process inspection permitted |
| `pnpm test:integration`   | Real CLI, Python protocol, API, browser, and export transaction tests                                                            | Full pinned toolchain and Python environment    |
| `pnpm test:browser:smoke` | Three Lab session workflows, component playback/pixel checks, and representative Commerce/Story MP4 exports                      | Full pinned toolchain                           |
| `pnpm check:runtime`      | Toolchain check plus all three runtime groups and Python tests, sequentially                                                     | Full pinned toolchain                           |
| `pnpm check`              | Existing full render matrix plus format/lint/type/package-declaration/schema/boundary gates                                      | Full pinned toolchain                           |
| `pnpm check:all`          | Full software check and benchmark; the production technical release gate                                                         | Full pinned toolchain                           |

`pnpm check:package-types` (in `check:fast` and `check`) type-checks the npm
package's release program, declarations included, without writing files. It
reports declaration errors such as TS2742 that `pnpm build` (`tsc --noEmit`)
skips.

`pnpm check:boundaries` (in `check:fast` and `check`) checks workspace package
dependencies and then type-checks `@still-shift/color-science` on its own
(`packages/color-science/tsconfig.json`), with no DOM or Node types, so the
color-science core stays pure: a browser or Node API used there fails the
check.

`test:unit` remains an alias for the unit group. Tests that spawn processes moved
from `tests/unit` to `tests/runtime`; no lock-recovery or media assertions were
removed. Unit runs are capped at four workers. Runtime and integration files run
sequentially with a two-worker ceiling so Chromium/FFmpeg contention does not
turn short test budgets into intermittent failures. Individual render tests
declare their longer budgets. Run groups sequentially, as the aggregate commands
do, rather than launching them all at once.

Benchmark discovery is scoped to `benchmarks/`; local worktrees and package-store
copies are excluded. Benchmark iterations publish to distinct temporary paths and
throw on failure, so a successful command must contain actual sample measurements.

The Python lock helper uses standard-library modules and defaults to `python3`.
Set `STILL_SHIFT_PYTHON` or pass `pythonCommand` to the lock boundary when the
composition environment needs a specific executable. It does not assume a
repository `.venv` location. The depth protocol integration tests deliberately
exercise `.venv/bin/python`, installed by `uv sync`, to verify the pinned service.

## Editorial title groups

`pnpm test` runs `pnpm test:browser:composition-text-measure` (ET6a `comp measure`
geometry against rendered pixels) and `pnpm test:browser:editorial-titles-phase1`
(the ET7a small fixes: span axes, decoration growth and padding, glow colour on
Canvas and WebGL2) after `composition-quality`, which also runs the ET3 legibility
and ET5a framing checks. Both groups use only committed synthetic fixtures.

## Composition baselines

`pnpm test` ends with `pnpm test:browser:composition-baselines`. It renders every frame
of the 176 acceptance items in
[`tests/visual/composition-baselines/fixtures.json`](../tests/visual/composition-baselines/fixtures.json)
through the export renderer and compares per-frame hashes with the stored baseline for
the current platform and architecture (for example `darwin-arm64.json`). It takes about
four and a half minutes on an Apple M5 Pro. See the
[composition engine plan](./composition-engine-plan.md#ce0--baseline-parity-harness-and-feature-matrix).

- A failure lists the items and frames whose pixels changed. An intentional rendering
  change regenerates the baseline with `pnpm composition:baselines --write` (use
  `--only id,id` or `--family name` for a subset) and records the reason in the commit.
  Partial writes replace the selected fixtures' entries, including removed or renamed
  passage beats, and remove their obsolete timing entries.
  Retaining pixel hashes requires the same renderer environment, launch arguments and
  machine metadata as the existing file. An incompatible partial write stops before
  rendering or changing either baseline file; regenerate with a full `--write` without
  filters. This also applies to legacy files with an older profile or missing machine
  metadata. Filtered writes that replace every existing item need no compatibility
  check because they retain no old hashes.
- Timing writes use `composition-timings-2`, with `machine` and `renderEnvironment`
  on each item. Partial runs retain the provenance of unselected measurements, even
  across platforms or machines. Older files with global provenance migrate on write;
  retained measurements without provenance require a full `--write` regeneration.
- Baselines exist per `platform-arch` (`darwin-arm64`, `linux-arm64`, `linux-x64`)
  because output differs across operating systems and CPU architectures; see policy
  rule 6 in the plan. On an environment without one, the check stops with an
  explanation instead of comparing against another platform's pixels.
  `darwin-arm64` is the reference environment (Q8, Mac first); the Linux baselines
  are kept for future machines and are not required by any check.
- `scripts/composition/linux/run.sh arm64|amd64` renders the baseline in the pinned
  Linux container (Docker required), writes `linux-<arch>.json`, and saves frames that
  differ from `darwin-arm64` under `benchmarks/results/`. `pnpm composition:baselines
--compare-frames <dir>` then classifies those frames against renders on this
  machine. `CHECK=1 scripts/composition/linux/run.sh arm64` checks the committed Linux
  baseline instead. The `linux-x64` baseline was generated under Rosetta; confirm it on
  real x86 hardware.
- Each `--save-mismatches <dir>` run replaces that directory's `reference/` frames
  and `environment.json`, including filtered runs. Reusing a directory cannot retain
  frames from an earlier fixture revision; use separate directories to keep older runs.
- Rendering uses the pinned software profile `chromium-software-2`
  (`--disable-gpu --enable-unsafe-swiftshader`); the command refuses to run on any other
  renderer.
- `pnpm composition:baselines --compare-hardware` measures how far a hardware-GPU
  preview drifts from export and writes a report beside the baseline.

`pnpm test:browser:native3d-depth` runs independent native mesh/world-graphic
joint depth, HDR resolve, color/alpha/UV, winding, visibility and foreign WebGL
state controls under the pinned software renderer. It is included in `pnpm test`
and therefore `pnpm check`/`pnpm check:all`; run it serially with other browser
and export groups. It retains source identities, actual pixels and failed
artifacts. Native E01, saved edits/installed lifecycle, representative timing,
memory and human playback/listening remain separate acceptance requirements.

`pnpm test:browser:mechanism-narrated-cycles` checks the supplied-cue compiler
against all three candidate families and two synthetic local PCM recording lengths.
It renders repeated complete cycles with native observation closure replay and
compares encoded output, every decoded video frame and decoded audio. It is included
in `pnpm test`; run it serially with other browser/export groups. Synthetic timing
fixtures do not establish spoken narration, supported packs or pilot acceptance.

`pnpm test:browser:mechanism-spoken-inputs <private-manifest-path>` is an opt-in
engineering gate for the four recovered MS2 spoken takes. It is deliberately
excluded from portable `pnpm test`: no private media or timed transcripts are
committed. The private `ms2-supplied-speech-inputs-1` manifest supplies pinned whole
48k mono Float32 WAVs, pinned timed-word JSON and exact word-range associations.
Only selected word fields are used; signed transcript URLs are never serialized.
The gate checks complete word coverage, the explicit15/9 final-sample corrections,
source/visible caption and action capacity, legal family poses, and repeated
640x360 native exports through the public independent output check. Every decoded
frame and complete PCM stream repeats using one retained decoder frame; the
unchanged32MiB per-frame ceiling and60s decoder timeout stay fixed. Source recording
identity is checked separately from lossy AAC repeat parity. Scoped decoded samples
reveal hidden contact labels and subtle hook travel, so this is not portrait,
all-frame encoded glyph, listening, supported-pack or pilot acceptance. Run serially
with browser/export groups. [Genuine evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-genuine-spoken-cue-results.json)
retains failed and unverified stages and the ordinary fast-tier result.

Add `--presentation` to the private spoken-input command to revise the same saved
teaching poses through revision/hash checked public cue patches. Named stationary
camera cuts/holds reserve space for captions and callouts. Existing exposed anchors
replace hidden hook, pawl-root and spring-seat targets; unchanged source near/far
planes are rechecked. Source geometry, narration/words, captions, markers and sample
windows remain exact. Peg held controls now keep the intro closed and interpolate
opening during the first second of the actual opening cue; its release/stop stay
unchanged. The cloth contact stays hidden between
touching surfaces under its original policy; its visible cloth/caption remain
required. Its jaw contact callout is allowed to hide while initially closed, then
must be visible by the completed opening. Natural-speed playback and illustrative
spring force limits remain separate. This mode is also opt-in and excluded from the portable full102 matrix.
[Presentation evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-spoken-presentation-results.json)
records actual revised native and decoded inspection scope; a pure visibility
preflight does not establish encoded glyph or normal-speed audiovisual acceptance.

`pnpm test:browser:mechanism-cue-edits` saves source-pinned cue documents for all
three candidate families, applies a caption patch, rejects the old base and renders
both revisions with repeats. It independently replays every final native observation,
checks that decoded video changes and complete decoded audio/source recording stay
identical, and compares complete repeated encoded/video/audio outputs. It is included
in `pnpm test`; run it serially with other browser/export groups. These synthetic
fixtures do not establish genuine spoken narration, full label QA or pilot acceptance.

`pnpm test:browser:mechanism-cue-lifecycle` compiles saved family/cue projects,
exports both caption revisions twice per family, checks actual encoded video facts
and independently replays every final native frame through the public check API.
It compares complete repeated encoded/decoded video/audio and rejects stale snapshots,
old output under fresh compilation and altered encoded files. It is included in
`pnpm test`; run it serially with browser/export groups. It conservatively rerenders
whole cycles; synthetic fixtures do not establish spoken input or rendered label QA.

`pnpm test:browser:mechanism-cue-layout` checks three candidate families with
simultaneous annotations/caption/protected contact before and after label/camera
CAS edits. It measures actual glyph bounds and requires actual GPU-observed visible
anchors and complete painted copy on every frame; forward/reverse/shuffled preview
pixels repeat. Repeated native finals compare all encoded/decoded video/audio and
independently replay every final native frame. Run serially with other browser/export
groups; it is included in `pnpm test`. Synthetic diagnostic frames are separate from
full encoded readability, continuous motion and human production acceptance.

`pnpm test:browser:mechanism-annotation-styles` exercises tab/open-callout/bracket/
arrow/highlight recipes in each of three candidate families. It requires all-frame
actual visible anchors and complete measured labels, including multi-anchor group
inheritance, and exact forward/reverse/shuffled preview pixels. Repeated native
finals independently replay every observed frame and compare complete encoded/video/
audio output. It uses synthetic PCM; genuine speech, continuous/human readability,
world/surface routes and plate reuse remain separate. Run serially with browser/
export groups; it is registered in `pnpm test` and the full local gate.

## Verification policy

### Deferred WebGL performance

The owner deferred WebGL performance acceptance to a future version on
2026-10-03; see [CE6-P in the composition plan](./composition-engine-plan.md#ce6-p--deferred-webgl-performance-acceptance).
The WebGL **1.25×** family render/readback gate and CE6's **2×** speed target
remain recorded future requirements. They do not block current feature work.
Canvas adapter timing requirements retain their existing scope.

Continue to run correctness, build, lint, schema, boundary and baseline checks
locally. Pixel parity, evaluated state, reverse seeks, repeated exports and
hardware-preview agreement remain mandatory. The benchmark assertions and
baseline data are unchanged. For an explicit strict WebGL audit, pass `--webgl
--keep-going` to the existing commerce, story-fixture or typography-adapter
browser commands; this records every timing failure while continuing the
remaining cases and required exports.

If such a command exits nonzero solely for the deferred timing target, retain
its output and label that result **deferred performance**. Do not report the
strict command as passing. Run any remaining correctness groups separately;
pixel, state, seek, export and other failures still require fixes. Further
performance experiments wait for an explicit owner request to resume CE6-P.

### Local verification remains required

GitHub Actions are prohibited in this project; see [AGENTS.md](../AGENTS.md).
Run the verification tiers locally with the pinned toolchain and locked dependencies.
Use `pnpm check:fast`, `pnpm check:runtime`, and `pnpm check:all` for the fast,
runtime, and full release gates respectively.

**Owner decision (2026-10-09):** discard the retired Phase 0 corpus requirement
for production release. `pnpm check:all` now runs `pnpm check && pnpm benchmark`.
All existing software correctness, schema, baseline, lifecycle and benchmark
checks remain required. `pnpm corpus:check` stays available as a standalone
historical check; the archived experiment remains incomplete and unverified.

The [release preparation](./production-release-preparation.md#release-gate-for-private-local-composition-use)
records the current technical gate and the remaining production-project review.
Removing the corpus requirement does not mark the full technical gate, human
visual/listening review or release activation complete.

## Local sandbox execution

Runtime tests launch local HTTP servers, Chromium, Python, and media processes;
macOS lock recovery also reads process identities using `ps`. Run these checks in
an environment that permits those operations. Permission failures are not evidence
of an application regression. Use a writable `UV_CACHE_DIR` if the environment
restricts access to the user's default uv cache. Do not disable recovery checks or
weaken assertions to work around sandbox restrictions.

## CE16 command-only verification

Routine CE16 operations prohibit browser/desktop driving. The owner authorized
automated browser verification for the completion pass only (2026-10-04).
Run `pnpm check:soundtrack` for the command-only tier:
fast schema/boundary/format/lint/build/unit checks, runtime tests, command integration,
depth tests and Python soundtrack checks. `pnpm test:integration:command` selects
an explicit allowlist of the three audited audio-only integration suites; it does
not replace or remove any existing verification group. Direct-import filtering was
rejected because other suites launch headless browsers indirectly through renderer
libraries or child processes. `pnpm test:soundtrack` focuses on model/PCM/API and
legacy passage audio. `pnpm soundtrack:verify` retains the measured 60-second CLI
lifecycle, or checks it with `--verify-only`. Full `pnpm check`, visual UI suites
and frozen browser baselines are separate gates. `pnpm test:browser:soundtrack`,
registered in `pnpm test`, checks real editor persistence, native decoding, playback/seek/clear
and passage mux delivery against independent audio renders under that exception. The
[CE16 evidence](./composition-ce16-verification-results.json) separates technical
checks from unperformed listening, audiovisual QA and GUI inspection.

`pnpm test:browser:native3d-pbr-observation` verifies the standalone strict source3
frame receipt using actual multi-mesh/group GPU draws, independent camera/pose and
attribute/mip validation, queued captures, corruption controls and scoped allocator
cleanup. It is included in `pnpm test`. It does not certify source3 composition
observations/exports, whole-world budgets, installed portability or human acceptance.

`pnpm test:browser:mechanism-world-annotations` owns the explicit cue world-text
route: three families, actual font bounds and colored ink, independent scalar
projection using observed physical part matrices, hidden/omitted controls,
forward/reverse/shuffled preview, CAS/stale-render failures and before/after native
final checks. It is registered in the full local matrix and runs serially with
other browser groups. Synthetic PCM and authored text planes do not certify true
surface markings, genuine speech, plate reuse, continuous-time or human acceptance.

`pnpm test:browser:mechanism-surface-markings` runs the shared world annotation
harness with explicit rigid-triangle authoring, separately from its default
world-text route. It uses unchanged three-family sources/required changing-shape
policies and larger diagnostic1440x816 frames. Final exports, actual measured
glyph/ink/part/projection/hidden controls, source clocks and before/after CAS
checks remain owning gates; semantic surface geometry and retained-file/decode
audits are recorded separately. Both groups run serially in the local full gate.

`pnpm test:browser:mechanism-native-plates` captures native-only PNG16 sequences
for all three candidate families through the shared exporter. It retains original
compiled/native source and copied dependencies, replays the original native
observation closure, verifies every PNG/decoded frame, preserves the plate hash
after caption/gain edits and rejects camera changes, altered PNGs and every
original source/receipt/dependency/closure artifact. Actual staged native-body/PNG
cancellation checks owned cleanup and observed descendant exit under the existing
2s policy. Run serially
with other browser/export groups; it is registered in `pnpm test`. This internal
capture/check foundation does not prove a cached overlay export or zero fresh3D
draws, genuine speech, whole resource limits or human/pilot acceptance.

`pnpm test:browser:mechanism-cue-plate-export` checks actual native capture and
ordinary overlay/audio reuse across all three families and all five visible screen
styles, before and after caption/sound-gain edits. It checks current source edges, original
native closure evidence, measured zero new native submissions, actual glyph bounds,
fixed RGB2 preview parity, complete forward/reverse/shuffled seeks, repeated encoded
bodies and decoded audio. Altered fact files, stale cues, missing measurements and
nonzero native counters must reject. It is included in `pnpm test`; run it serially
with other browser/export groups. Supplied speech, whole resource admission, public
cache API/CLI and human acceptance remain separate gates. Test fixtures use local
synthetic PCM and engineering dimensions.

`pnpm test:browser:mechanism-world-plate-export` captures and reuses actual native
world-text and rigid surface-marking plates across all three families. It checks
all60 native/cache preview pairs and120 cached seeks per case at fixed RGB2,
retains world/surface ink at RGB8/min8 in both previews and RGB28/min3 in every
encoded cached frame, and checks repeated output bodies and complete decoded audio.
A complete world-ink replacement must reject the original plate before output
publication. Surface fixtures preserve the previously admitted1440x816 pictures
and Float32 triangle/bias limits. Streaming decoding keeps one bounded frame rather
than lifting the older complete-clip helper limit. Run serially with the other
browser/export groups; it is included in `pnpm test`. Generic synthetic captions
and a small ink count do not establish encoded glyph/copy/readability, genuine
speech, factual or pilot acceptance. Whole resource/lifetime and final full-matrix
verification remain separate gates.

`pnpm test:browser:mechanism-cue-cache-cli` exercises the public engine entry and
separate actual CLI processes: capture original native plates, render/check through
both consumers, edit one visible bracket and sound gain, recompile and reuse the
same plates. It requires measured zero fresh native export submissions, current
receipt identity, stale output rejection, repeated whole encoded/decoded bodies
and complete PCM, actual glyph bounds and fixed RGB2 preview parity. Native preview
draws are counted separately. Protocol runtime controls cover strict schemas,
pre-aborts and ignored/ambiguous flags before input reads. Run the browser group
serially; it is included in `pnpm test`. Workspace consumer success does not prove
final installed-package, live cancellation/in-flight edits, whole resource limits,
genuine speech, encoded readability or human acceptance.

`pnpm test:browser:mechanism-cue-cache-lifetime` observes the existing real HTTP
frame reader without adding another stream reader or changing responses. The first
complete cached worker upload triggers a cue edit, a loaded-audio change, a change
to an already consumed original plate, or cancellation. It requires the actual
browser and encoder to be live at each control. Source changes must reject before
publication; canceled calls retain the exact abort reason. Failed owned output,
observed descendants and export Vite caches must retire under the existing 2s
policy. Recovery must reuse the original plates with measured zero fresh native
export submissions. Supplied parent Node reservations share the fixed allowance;
whole calls retire local leases, preserve unrelated leases and reject four API
operations with insufficient remaining quota. Real caller-owned output survives
an existing-directory rejection. Run this registered group serially. Its process
RSS samples and declared lease checks do not establish a physical-memory threshold,
driver-internal lifetime, encoded readability, genuine speech or human acceptance.
