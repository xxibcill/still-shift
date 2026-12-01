# Mechanism Shorts production plan

**Created:** 2026-10-07. **Status:** MS0–MS3 technical implementation delivered; actual first-ten current installed outputs verified; pilot targets and product/owner review remain open (2026-10-16).
**Updated:** 2026-10-15 — reconcile milestone PRs, recorded software checkpoints
and actual EU001–EU010 production evidence. The approved sequence and feedback
amendments remain incorporated.
**Start:** after the current [composition engine plan](./composition-engine-plan.md)
is complete under its approved scope and acceptance rules.
**Implementation owner and branch:** Codex on `codex/mechanism-ms3`, carrying
delivered MS2 repair/package evidence `8b7374ed` (archive source `e44b40de`),
exact native repair `796375b7` and current
main `b3765142` through the recorded pilot integrations. Each milestone has its own attached
PR targeting `main`: [MS0 #51](https://github.com/xxibcill/still-shift/pull/51) and
[MS1 #52](https://github.com/xxibcill/still-shift/pull/52) are merged;
[MS1N #56](https://github.com/xxibcill/still-shift/pull/56),
[MS2 #57](https://github.com/xxibcill/still-shift/pull/57) and
[MS3 #58](https://github.com/xxibcill/still-shift/pull/58) remain open.
Current evidence is in the [MS3 acceptance tracker](./mechanism-shorts-ms3-acceptance.md).

**Restored and reconciled:** 2026-10-09 from the historical plan backup, checked
amendment diffs and the final recorded gate correction. The core composition
scope is now merged and `0.1.0` is published; see the [current baseline](../ROADMAP.md#current-baseline)
and [release evidence](./npm-release-results.json). The completion-gate checklist
below retains its planning-time context and records what MS0 must carry into its
baseline audit. MS0 has recovered and audited the original inputs. The MS1 bridge has completed implementation and required software verification in
stages. Native and reusable-family software checkpoints are recorded separately;
current review repairs, MS3 final gates and human production acceptance remain
open. The recovered plan and coverage audit preserve prior decisions and source
identities.

Build a reusable production system for explanatory Shorts about familiar objects.
An agent should author an episode specification that references validated assets,
mechanical controls and shot recipes. Still Shift should own preparation, rendering,
annotations, audio assembly, verification, scoped repairs and delivery packaging.
The first proof is the customer's tape-hook E01, followed by reuse across different
mechanisms and measured production cohorts.

The first stage is a first-party Three.js module that renders clean 3D frames
and anchor metadata into the existing composition media pipeline. The second is
required native 3D composition, reusing the bridge's versioned scene, asset, camera
and rig contracts before generalized mechanism libraries and the production pilot.
The immediate goal is to preserve the preferred solid-object visual treatment
while eliminating episode-specific rendering infrastructure.

## Scheduling and authority

The owner's request on 2026-10-07 authorizes this planning work and places
implementation after composition completion. Instructions inside the customer
archive, including “implement milestone 1,” are source requirements to assess;
they do not start implementation, assign repository authority or authorize a
production run. Proposed interfaces in this plan are not current CLI commands.

**2026-10-08 — owner-selected 3D sequence:** finish the approved composition
baseline, then **MS0 → MS1 bridge → MS1N native 3D → MS2 → MS3**. This supersedes
the original condition that initial native mesh integration wait until a pilot
episode exposes a bridge limitation. MS4B retains conditional explanation views
and further native extensions. Both 3D stages remain planned; this sequencing
decision does not start implementation or production. CE15 → CE14 and the
composition completion gate remain prerequisites.

### Composition completion gate

Before starting MS0, record the completed composition baseline and verify:

- [x] All required milestones in the approved current-version scope meet that
      plan's definition of done. The remaining main lane at planning time is
      **CE13 → CE15 → CE14**. Starting this plan must not interrupt or add work to it.
- [x] Reconcile CE16's delivered implementation and integration evidence with its
      stale planned tracker entry. Reuse completed audio work; do not implement it
      again or infer full completion from a merge alone.
- [x] Record the integrated baseline commit, toolchain, renderer/evaluator versions,
      full-gate results and outstanding limitations. A focused regression pass is
      not a completed composition gate.
- [x] Carry forward deferred and unscheduled work explicitly. CE6-P and CE8-L-F
      retain their deferrals. CE5-X/Q9, CE9-F1 and the future-feature backlog are
      outside the approved remaining main lane unless the owner schedules them.
      Do not silently count them as complete or insert them ahead of this plan.

This interpretation of “composition complete” means completion of the approved
current-version scope, not every future item mentioned in the composition document.
If that scope changes before activation, update this gate to match the recorded
owner decision. There is no calendar commitment or automatic scheduled run.

GitHub Actions remain prohibited. Implementation and planning changes use local
checks and the repository's development-log rules.

### Implementation authorization — 2026-10-09

The owner explicitly requested implementation in this order: MS0 → MS1 → MS1N
→ MS2 → MS3, with a separate `codex/` branch and PR targeting `main` for each
milestone and frequent checkpoint commits. The active goal tracks that sequence.
This supersedes planning-only scheduling language for these five milestones;
acceptance criteria, deferred items and human review boundaries remain in force.

## Product outcome and boundaries

The target is original explanatory Shorts, normally 20–40 seconds, with narration
and the explanation determining runtime. E01 is a specific 23.2-second benchmark:
1080×1920, 30 fps, 696 frames and nine shots. Neither 696 frames nor nine shots is a
general episode template requirement.

The system must make solid materials, part contact and causal motion readable on a
phone. Camera changes should expose the relationship being explained. Reuse should
reduce repeated authoring while preserving distinct questions and visual proof.

In scope are a bounded 3D bridge, native 3D composition, object packs, reusable
mechanical rigs, camera and
annotation recipes, narration/event binding, a compact agent interface, episode
queues, semantic QA, portable projects and measured production effort. Facts,
design variants and illustrative simplifications remain explicit episode inputs.

The first release does not include a general CAD system, unrestricted CSG,
scientific simulation, automatic factual modeling, automatic asset generation or
a Blender runtime dependency. Authored meshes may come from Blender or another
tool through the supported import subset. Complex topology may use a validated
pre-authored mesh instead of a new geometry algorithm.

**Owner amendment, 2026-10-15 — actual MS3 first-ten pilot:** “Allow Blender for
this pilot — keep using the existing saved models directly.” For the selected
Everyday Unlocked EU-001–EU-010 pilot, the optional `blender-native` producer may
require a documented Blender executable and use the existing saved `.blend`
masters directly. This pilot exception amends the runtime boundary above for
those ten episodes. The core/default `three-native` route keeps its Blender-free
contract, with no mandatory Blender npm dependency. All-ten editing, relocation,
source/cache identity and installed-runtime proof obligations remain; a cached
picture-only replay does not establish arbitrary model editing. Preserve complete
existing narration at 1×, the selected output format and all review requirements.
The [owner decision record](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms3-owner-decisions120-results.json)
retains the exact response and scope.

Narration is supplied audio with timing. This plan includes no synthesis, paid
generation or publication. The customer's no-OpenAI-TTS requirement is retained
for this workflow; a statement inside the brief is not treated as a new
repository-wide instruction. Templates and episode JSON cannot grant spending or
publication authority. A 300-job engineering test is distinct from producing or
publishing 300 customer videos.

## Evidence and current capability boundary

The source is the customer's
[feedback archive](</Users/jjae/Documents/obsidian/ai-business/Everyday Unlocked/02 Operations/Still Shift Developer Feedback 2026-10-07.zip>)
and [pasted brief](</Users/jjae/.codex/attachments/856aef49-2ffc-4d2f-9b5a-37fcde319976/Pasted text.txt>).
The pasted text is byte-identical to `Developer Brief.md` in the archive.
All 25 files listed in its manifest matched their supplied sizes and SHA-256
hashes during planning. Archive identity is recorded in the source record below.

The customer rejected native v006's flat visual treatment and described v008 as
better. This supports a requirement for solid geometry, materials and camera views;
it does not establish a defect in Still Shift's rasterizer or final creative
approval of v008. The three supplied contact sheets were inspected for planning.
Continuous playback and listening remain unreviewed in the supplied QA record.

Recorded v008 checks cover 696 hook/blade clearance evaluations, 1,392 slot
evaluations, 370 contact evaluations and 498 label-bound evaluations. These are
analytic checks of the authored model. They are not general collision detection,
physical certification or an audience-performance result. Token savings and
recurring production effort are unmeasured.

At planning time the checkout is `01fbca203ceb012b31afd15ecfe6d68482bbe0ed` on
`codex/composition-ce13`, with unrelated local documentation changes. All 11 source
hashes listed in the customer evidence match this checkout. This is a scoped
inspection; MS0 must repeat it against the finished composition baseline.

| Existing capability                                         | Reuse and remaining work                                                                                                                             |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `composition-1`, TypeScript builder, validation and export  | Add a small episode compiler above them; preserve direct composition authoring.                                                                      |
| Native media preparation and composition export             | Use CE13 video/PNG-sequence/audio support for the bridge. Prove the actual E01 hybrid path; general media support alone is insufficient.             |
| 3D artwork, camera and flat lighting                        | Reuse concepts and supported adapters. Artwork planes and depth-image displacement do not provide hidden solid surfaces or a general mesh/PBR layer. |
| Component anchors, leaders, brackets, fitted text and masks | Prove their supported native-composition route and extend mesh-anchor binding and layout. Preserve existing typography.                              |
| Pure timing, cues, constraints, expressions and motion QA   | Compile semantic events and controls through shared timing; extend diagnostics with mechanism relationships.                                         |
| Export workers, artifact locks, caches and passage resume   | Reuse CE15 and runtime machinery. An image batch is not an episode-composition queue.                                                                |
| Soundtrack and narration import                             | Reuse CE13/CE16 integration and unchanged source audio; add episode event binding.                                                                   |
| Canvas content providers                                    | Existing custom drawers are not a ready-made Three.js export integration. A preview callback cannot satisfy the bridge acceptance gate.              |

Primary implementation references: [layer contract](../packages/scene-contract/src/composition/layers.ts),
[media contract](../packages/scene-contract/src/composition/media.ts),
[media preparation](../packages/animation-engine/src/composition-media.ts),
[composition source loading](../packages/animation-engine/src/composition-source.ts),
[providers](../packages/renderer-core/src/composition/render/providers.ts),
[components](./reusable-components.md), [media status](./composition-media.md),
and [contribution rules](./composition-contributing.md).

### Historical input gaps and MS0 resolution

At planning time, the archive contained videos, review images and original
scene/capture/verification code. It omitted original narration, cue/caption inputs and other dependencies used
by that code. Its `episode.example.json` is explicitly a design fixture with
placeholder references. It cannot be submitted to the current CLI or treated as
an executable E01 package. Do not run the supplied host-specific server as the
production implementation.

Recover and hash the authorized original inputs, including fonts, before claiming
an exact E01 reconstruction. If an input cannot be recovered, record the missing
dependency and use a clearly separate engineering fixture for independent work.
Do not silently replace narration or treat extracted compressed audio as the
original uncompressed source.

Resolve the example's naming ambiguity before freezing mechanical truth:
`INSIDE` is bound to `outside-contact`, while `OUTSIDE` is bound to
`inside-contact`. Define measurement mode, selected contact face and rig state
separately, and verify the intended explanation against the chosen physical design.
The prototype's hook thickness `0.18` is an authored model value, not a measured
manufacturing dimension.

**Resolved in MS0 (2026-10-09):** the original E01 project supplies selected take-2
narration, original final WAV mix, captions/transcription, cues, font and scene
sources. Their hashes and nine-shot map are in the [input inventory](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms0-inputs.json).
Outside measurement/pull selects `hook.innerFace`, `q=0`; inside measurement/push
selects `hook.outerFace`, `q=h`. INSIDE/OUTSIDE describe hook faces in the historical
labels, not measurement mode. Original Arial/GPU identity and human review limits
remain explicit. The recovery instructions above are historical constraints, not
remaining missing-audio/caption work.

## Requirement traceability

Customer IDs are retained so every request has an implementation and acceptance
owner. A minimum slice does not close the entire request.

| Request                           | Delivery ownership                                                           | Completion evidence                                                                                                       |
| --------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| SS01 Solid 3D integration         | MS1 bridge; MS1N native meshes; MS2 shared import expansion; MS4B extensions | Clean-machine E01, restart/random seeks, preview/export parity, supported imports and explicit bridge limitations.        |
| SS02 Versioned packs and geometry | MS1 minimum E01 pack; MS1N shared geometry; MS2 reusable library             | Two dimension variants, immutable dependencies, camera targets/detail metadata and located invalid parameters.            |
| SS03 Mechanical rigs              | MS1 tape-hook control/assertions; MS2 shared rigs; MS3 unified QA            | Rig reuse; fixed mounts, travel/contact checks, legal transitions and semantic event-order failures.                      |
| SS04 Camera recipes               | MS1 E01 views; MS2 reusable framing                                          | Compatible model substitution preserves proof surfaces through approach/hold/return, with declared cuts and transitions.  |
| SS05 Annotations                  | MS1 seven label roles and minimum visibility; MS2 full layout and binding    | All-frame crowded-label layout/holds, explicit hidden anchors, changed text/camera and label-only plate reuse.            |
| SS06 Explanation views            | MS4B after a demonstrated coverage need                                      | Valid section caps or declared authored sections, coherent exploded views, ghosting and linked detail insets.             |
| SS07 Narration and edit recipes   | MS1 supplied timing; MS2 semantic compilation                                | Shorter narration recompiles picture/captions/sound with unchanged speech samples.                                        |
| SS08 Agent API and repairs        | MS1 minimum lifecycle and handoff; MS2 discovery; MS3 automated repairs      | Versioned JSON Schemas, bounded responses, revision-safe patches and complete overlap repair/recheck with session resume. |
| SS09 Queue and resume             | MS3 functional queue; MS4A scale proof                                       | Durable receipts, cancellation, bounded retries and 300 synthetic jobs with injected faults.                              |
| SS10 Unified QA                   | MS1 essential assertions/report; MS2 mechanism checks; MS3 full fault suite  | Located failures, event order, grouped warning peaks, routine rechecks and independent review dimensions.                 |
| SS11 Packaging and errors         | MS1; regression gates thereafter                                             | Manifest and dependency dry run; clean-machine lifecycle and relocation; sanitized located cause chains.                  |
| SS12 Telemetry and documentation  | MS0 baseline design; MS1 instrumentation; MS3/MS4 measured cohorts           | One-command episode/cohort reports, measured tokens/nulls, p50/p95 and machine-readable capability limits.                |

### Feedback acceptance coverage

The nine findings in the [feedback coverage audit](./mechanism-shorts-feedback-coverage-audit-2026-10-07.md)
are addressed in this plan as of 2026-10-08. Each has an explicit task and required
acceptance evidence below. That dated planning update did not close any milestone or change the composition
start gate. Current MS1 software completion is recorded below; later stages and
human production acceptance remain pending.

| Finding                                    | Delivery and acceptance owner            | Required proof                                                                                                        |
| ------------------------------------------ | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| A1 Portable setup and diagnostics          | MS1; MS1N carries the contract forward   | Dependency dry run, complete package manifest, clean-machine lifecycle and sanitized located causes.                  |
| A2 Pack metadata                           | MS2                                      | Named camera targets and level of detail inspectable without binary asset data; invalid references rejected.          |
| A3 Rig transitions and event order         | MS2 contracts; MS3 unified QA            | Illegal transition and invalid event-order fixtures identify rig, parts, relationship and first failing interval.     |
| A4 Camera transitions and pacing           | MS2                                      | Explicit motion intent and cut/hold/transition choice; larger-model approach, hold and return checks.                 |
| A5 Competing labels                        | MS2                                      | Crowded-label final-frame checks, deterministic placement and useful failure when no valid layout exists.             |
| A6 Versioned schemas and bounded responses | MS1 minimum; MS2 registry expansion      | Published JSON Schemas, unsupported-version errors and enforced item/byte limits with complete report access.         |
| A7 Routine repair and grouped warnings     | MS1 bridge overlap proof; MS3 automation | Detect, patch, rerender and recheck; fresh-session resume; maximum measured change retained in grouped warnings.      |
| A8 Reports and capability limits           | MS3; repeated at MS4C                    | One command emits episode and cohort reports; discovery exposes implemented import, batch and render limits.          |
| A9 Coverage board                          | MS2 creation; MS3 pilot; MS4C expansion  | Every selected candidate classified before the pilot, with distinct-episode denominator and new-asset/new-rig counts. |

## Architecture and ownership

| Layer                 | Owns                                                                                                         | Boundary                                                                                         |
| --------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| Channel profile       | Typography, palette, material/light defaults, caption and label treatments, safe regions, output settings    | Contains no mechanical truth, credentials or publication permission.                             |
| Asset pack            | Named parts, meshes, hierarchy, pivots, anchors, material slots, bounds, dimensions, variants and provenance | Immutable version and hashes; inspect metadata without loading binary assets into agent context. |
| Mechanism rig         | Controls, states, limits, relationships, events and assertions                                               | Evaluates from time, parameters and seed; no dependence on playback history.                     |
| Shot recipe           | Purpose, required asset capabilities, camera framing, reveal/hold/return behavior                            | Independent of episode duration and narration; supports explicit overrides.                      |
| Episode specification | Question, facts, selected design, references, narration/cues, shots, events and annotations                  | Small authored source; compiled frame data and caches are separate artifacts.                    |
| Production runner     | Resolve, compile, validate, prepare, render, check, repair, package and report                               | Owns workers, failures and resume; render success does not imply creative review.                |

```text
Episode + profile + packs + rigs + narration/cues
  → resolve and validate immutable dependencies
  → compile semantic events and shot-local scene state
  → shared pure 3D scene/rig evaluation with named assets, parts and anchors
  → bridge: clean color frames + sidecar OR native: evaluated mesh layers
  → composition-1: supported picture path + native annotations/captions + audio
  → existing export runtime
  → final-file checks + review evidence + portable package + metrics
```

The agent owns researched facts, selected design, explanation, shot choices and
responses to actionable diagnostics. The developer owns reusable engine behavior,
contracts, libraries and lifecycle tooling. Creator involvement is reserved for
actual factual/creative choices that the available evidence cannot settle.

### Proposed code boundaries

These are implementation locations to confirm in MS0, not packages created by
this plan. Use public package entry points and the existing dependency checks.
MS1 and MS1N share scene/rig evaluation and asset preparation; the native
composition adapter and graph own direct mesh integration, depth and supported
mixed-layer behavior. Keep plate capture behind the bridge delivery boundary.

| Area                                                   | Proposed responsibility                                                                                      |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `packages/scene-contract`                              | Episode/pack/rig/sidecar contracts, semantic validation and stable diagnostic codes.                         |
| A dedicated mechanism module/package                   | Pure rig evaluation, named anchors and shot planning, isolated from browser rendering and filesystem access. |
| A dedicated Three.js bridge module/package             | Validated scene assembly, import subset, lighting/materials, frame rendering and sidecar generation.         |
| `packages/motion-builder` and `packages/renderer-core` | Compile overlays, typography, events and annotations through supported composition APIs.                     |
| `packages/animation-engine`                            | Coordinate preparation and compilation, content identities, dependency invalidation and compact reports.     |
| `packages/execution-runtime`                           | Shared render workers, resource budgets, atomic artifacts, cancellation and queue lifecycle.                 |
| `tools/still-shift-cli`                                | One command-based lifecycle, scoped patches, discovery, packaging and receipts.                              |
| `apps/lab`                                             | Optional inspection of the same saved project and prepared output; never a required production step.         |

New visual primitives that require native composition support belong in
`composition-1`. The bridge is a preparation stage feeding that pipeline, not a
resurrection of a separate family renderer or a duplicate typography/audio engine.

### Bridge contract and rendering policy

The bridge consumes a bounded declarative scene and produces content-addressed
frames plus a versioned sidecar. Per frame, the sidecar identifies the shot and
source frame, named part/anchor, coordinate space, projected pixel position,
camera depth, visibility reason and protected explanatory regions. Pin the camera,
scene, asset and renderer identities so an old sidecar cannot accompany new pixels.

Compute anchor visibility against the actual 3D scene during preparation, through
a documented ray/visibility method. Bridge mode need not expose a shared depth
buffer to Still Shift. It supports explicit foreground/background composition
ordering; it must reject requests requiring transparent interleaving or joint
mesh/overlay depth that it cannot provide. An annotation may hide or show an
offscreen indicator according to an explicit policy. It must never silently label
an occluded internal part as visible.

Use canonical right-handed, Y-up coordinates and document transform order, normal
transformation, camera direction and unit conversion. Imported glTF units and
legacy E01's Z-up conceptual coordinates require explicit conversion. Packs record
whether dimensions are measured, sourced or illustrative. An illustrative scale
must not be presented as a physical measurement.

Render clean color without DOM captions or SVG labels. Record linear working
space, exposure, tone mapper, texture color spaces, output transfer and alpha
convention. The proposed first output is canonical sRGB RGBA PNG sequences under
the completed CE13/CE15 contracts. Apply scene tone mapping exactly once and keep
compositing conversions explicit. Test transparent edges over light and dark
backgrounds; prohibit accidental double premultiplication or tone mapping.

Preserve the composition plan's existing export policy: pinned software rendering
and exact repeatability within the same supported environment. The customer's
Metal-rendered v008 is an art-direction reference, not a byte-identical golden for
software rendering. Use declared, calibrated comparison tolerances for that
reference and for hardware previews; preserve exact evaluated state and existing
composition baselines. Do not weaken their thresholds to accommodate the bridge.

MS1 must measure Three.js PBR/shadow rendering under the supported software
profile early. If it is impractical, report actual time, memory and visual evidence
and propose a separately versioned hardware export policy for an owner decision.
Do not silently copy the prototype's Metal launch flags or treat the customer's
cross-GPU tolerance request as overriding repository policy. A future hardware
profile must key caches by device/driver/runtime and cannot mix worker profiles
within an export.

### Episode interface and scoped edits

The supplied design fixture is a starting discussion, not the production schema.
The implementation should resolve versions and hashes for profile, packs, rigs,
recipes, textures, fonts and source audio; support multiple object instances;
record factual references and design variants; and express shot purposes, targets,
events, annotations and overrides by stable IDs.

Use integer output frames and the existing audio sample-clock conventions. Store
planned narration timing separately from measured cues. Semantic events resolve
once into the shared event map used by rig motion, shot boundaries, captions,
annotations and sound. Reject multiple writers for one controlled property unless
an explicit supported composition rule resolves ownership.

Expose capability/version discovery, component-level schema queries, asset search,
metadata inspection, compile, preview, render, check, patch, package and report
operations. Prefer a consistent `episode` command family after checking existing
CLI conventions. Exact names and flags are MS1 deliverables; none are advertised
here as executable. Preserve `comp validate`, `comp export-json`, `comp render`
and `comp lint` as lower-level supported operations.

A patch includes a base revision/hash, stable object/shot/property target and
bounded value. Apply atomically after validation; reject stale revisions without
overwriting current work. Return changed paths, affected shots, cache effects and
located diagnostics, with file paths for large reports. A saved project summary
contains current versions, artifact paths, open findings and the next valid action.
No routine response requires a megabyte of compiled frames or the complete repo.

Publish versioned JSON Schemas for the supported episode and component contracts.
Discovery identifies the schema versions and supported compatibility rules;
unsupported versions fail with the version, source path and useful next action.
MS1 sets documented numeric item/byte limits for discovery, inspection, patch and
diagnostic responses; MS2 applies them to the expanded registry. Large results
return aggregate failure counts, explicit truncation/continuation information and
a path to the complete report or paginated records. Never silently omit failures
or require generated frame data in routine context. Include positive/negative
schema examples and oversized-response fixtures in the owning milestone checks.

### Portable projects and diagnostics

The MS1 package manifest enumerates authored source, asset dependencies, fonts,
timing inputs, pinned runtime identities, content hashes, outputs and reports.
Support a read-only dependency dry run before packaging and after extraction;
report missing dependencies, hash mismatches and unsupported inputs without
rendering, modifying source or writing a package. Required runtime installation
and commands are documented with their pinned versions.

Acceptance uses an isolated clean environment containing only the documented
runtime and delivered package. The original checkout, user caches and hidden
global asset/font paths must be unavailable. Complete load, edit, save/reload,
export and verification, then relocate the package and repeat the relevant checks.
Physical paths and cache relocation must not change semantic identity. MS1N and
later stages preserve this contract for their supported delivery paths.

Structured failures include a stable diagnostic code, sanitized cause chain,
stage, relevant asset or JSON path and useful next command. Omit credentials and
full environment dumps. Verify these fields and sanitization with the existing
bind, font, asset and backend failure fixtures and synthetic sensitive values.

### Cache and lifecycle design

Reuse the completed CE15 infrastructure and split identities by actual dependency.
Do not hash an entire channel profile into every stage when only label styling
changed. Physical cache paths are not semantic identity.

| Stage                        | Identity includes                                                                                    | Example invalidation                                                                   |
| ---------------------------- | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Geometry and imported assets | Source bytes, import options, geometry parameters, topology/toolkit versions                         | Hook thickness or model bytes invalidate dependent meshes and 3D shots.                |
| Clean 3D shots and sidecars  | Resolved geometry, rig/state timing, camera, materials/lights, seed, render profile, output sampling | Camera or contact timing changes rerender the affected shot and its anchors.           |
| Native overlays              | Sidecar, label/caption text, fonts, layout rules, safe/protected regions, overlay timing             | Label text/style changes reuse clean 3D frames.                                        |
| Audio                        | Source bytes, trims, cue-dependent placement, soundtrack/DSP configuration                           | Gain changes reuse picture; cue changes invalidate timing-dependent picture as needed. |
| Final composite and delivery | Exact picture/audio dependencies, encoder and output profile                                         | Composite/encode reruns when any consumed result changes.                              |

Resume only from validated atomic receipts. Do not reuse successful files based
solely on their existence, path or a previous exit code. Use fresh output versions
to preserve earlier deliveries and reject corrupt dependencies before rendering.

The queue records queued, resolving, validating, previewing, rendering, checking,
ready-for-review, reviewed-ready, failed and cancelled states. “Reviewed-ready”
requires explicit review evidence on the current artifact hash. An edit that
changes reviewed content invalidates affected review status. Queue completion
must expose all failed/cancelled items and an honest aggregate outcome.

Choose worker limits from measured memory and throughput, initially conservatively.
Cancellation releases browser/GPU/process resources. Bounded retries apply only to
classified transient failures; invalid schemas, geometry and assets stop that item
without repeated rendering or preventing unrelated jobs from finishing.

### Topic and family coverage

The MS2 implementation owner delivers the topic-to-family coverage board during
family selection, before selecting the ten-episode pilot. The authoring workflow
maintains a row for every proposed episode: stable episode ID, distinct question,
visible causal relationship, factual design variant, required pack and explanation
view, unresolved asset work, and one route—supported pack/rig; new asset with an
existing rig; or new behavior requiring a library extension. Keep question/answer
and scene-pattern overlap visible.

Define support criteria and freeze the selected cohort before measuring coverage:
supported distinct episodes divided by selected distinct episodes. Report both
counts, candidate routing distribution and new-asset/new-rig counts; report an
empty denominator as unavailable. A supported episode's required capabilities
must be validated, not merely named in the board. Recolors and caption/camera
substitutions do not create distinct explanations. MS3 and MS4C update this same
board and disclose any shared episodes or changes to the selection criteria.

Delay planning all 300 customer episodes until family transfer and recurring
effort are measured. The 300-job synthetic engineering test remains separate from
topic coverage and any authorized real production or publication run.

## Milestone tracker

MS0 audit is complete under the owner's implementation request on 2026-10-09. MS1N is the required native 3D stage after
MS1. MS4B remains conditional for explanation views and further native extensions,
with its decision recorded after the pilot. Audit/code completion and product review remain separate evidence.

| ID   | Deliverable                                              | Depends on                                    | Status                                                                | Completion record                                                                                                                                     |
| ---- | -------------------------------------------------------- | --------------------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| MS0  | Completed-composition audit and E01 baseline             | Composition completion gate                   | `[x]`                                                                 | [MS0 evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms0-results.json)                                          |
| MS1  | Supported bridge and portable E01                        | MS0                                           | Software verified in stages; human review pending                     | [Completion](./mechanism-shorts-ms1-completion.md)                                                                                                    |
| MS1N | Native 3D composition using shared scene and assets      | MS1                                           | Software verified in stages; current review repairs pending           | [Design](./mechanism-shorts-ms1n-design.md), [results](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms1n-results.json) |
| MS2  | Reusable packs, rigs, shots, labels and cue-driven edits | MS1N                                          | Software verified in stages; pack review pending                      | [Completion](./mechanism-shorts-ms2-completion.md)                                                                                                    |
| MS3  | Episode lifecycle and ten-episode pilot                  | MS2                                           | Current ten outputs verified; technical delivery; product review open | [Acceptance](./mechanism-shorts-ms3-acceptance.md)                                                                                                    |
| MS4A | Queue stress and recovery at 300 jobs                    | MS3                                           | `[ ]`                                                                 | Pending                                                                                                                                               |
| MS4B | Required explanation views and native extensions         | MS3 and a recorded coverage need              | `[ ]` conditional                                                     | Pending                                                                                                                                               |
| MS4C | Diverse 30-episode cohort and capacity decision          | MS4A; MS4B when required by selected episodes | `[ ]`                                                                 | Pending                                                                                                                                               |

### MS0 Baseline and dependency audit

**Outcome:** a reproducible starting point, resolved E01 inputs and a measurable
definition of success. This work starts only after the composition completion gate.

The [2026-10-08 typography disposition](./typography-motion-engine-plan.md#research-disposition-2026-10-08)
supplies detailed current-code findings, estimates, compatibility and acceptance
evidence for the additions below. These merge into the existing overlays, label
holds, portable project and anchor work; they create no separate milestone lane.

- [x] Audit the final CE13/CE15/CE16 media, alpha, caching, worker and audio APIs.
      Replace obsolete assumptions in this plan and identify existing equivalent
      features before adding code.
- [x] Recover E01 inputs; inventory hashes, licensing/provenance, fonts, original
      audio, captions/cues, scene parameters and dependency versions. Resolve the
      contact-state terminology and document model simplifications.
- [x] Extend that inventory with exact-copy font coverage and actual cut/axis
      identity; hashes/loading alone are insufficient. Audit completed typography
      capabilities and identify valid routes for mask, count-fit, Thai and portrait
      probes before classifying any source-audited risk as a rendering defect.
- [x] Freeze a shot/label/event reference from the delivered v008 evidence. Record
      its current creative-review limitations separately from technical results.
- [x] Define a visual rubric: recognizable object, solid side faces, real slots,
      readable blade curvature, bevel highlights, material separation, contact
      shadow, visible causal contact, stable camera framing and readable captions.
- [x] Establish comparable baseline tasks and telemetry collection before claiming
      token or labor savings. Record missing token telemetry as null.
- [x] Select the first package boundaries, resource budgets and proposed import
      subset. Estimate work by milestone after this audit; retain no deadline until
      based on implementation evidence.

**Acceptance and verification:** publish the source/dependency inventory, final
composition checkpoint, reference frame/shot map, baseline measurement protocol,
rubric and unresolved inputs. Verify supplied hashes without executing historical
customer scripts as setup. Missing exact E01 inputs block its reconstruction claim,
not unrelated contract or synthetic-fixture work.

**MS0 audit record (2026-10-09):** [results](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms0-results.json),
[input inventory](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms0-inputs.json),
[API audit](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms0-api-audit.json),
[typography audit](./mechanism-shorts-ms0-typography-audit.json) and
[baseline protocol](./mechanism-shorts-ms0-baseline.md). Audit acceptance and documentation verification are complete; [MS0 PR #51](https://github.com/xxibcill/still-shift/pull/51) is merged into `main` at `57967fa6`.
Historical Arial/GPU identity, public media redistribution and human playback/
listening acceptance remain explicitly limited; no MS1 completion is inferred.

### MS1 Supported bridge and portable E01

**Outcome:** one command-driven project reproduces the required tape-hook treatment,
with native Still Shift overlays and a reusable rendering lifecycle.

Build in reviewable checkpoints: contract and one-frame proof; one complete contact
shot; all nine shots; scoped revision and clean-machine delivery. Include a minimal
versioned E01 pack, slider control and analytic assertions now; generalize in MS2.
Keep geometry, material slots, transforms, units, camera conventions, pure rig
evaluation and anchor IDs independent of plate capture so MS1N can consume them.
Plate files and sidecars are bridge delivery artifacts, not the authoritative 3D
scene. Preserve exact scene/asset identities when switching delivery paths.

- [x] Implement the first-party Three.js preparation module and shared runtime
      integration. Remove episode-owned HTTP servers, screenshot loops, SVG label
      code and FFmpeg assembly from the authored episode.
- [x] Reconstruct solid hook/flange geometry with through-slots, curved blade,
      stationary blade-mounted rivets, recognizable housing and contact surfaces.
      Preserve the distinction between geometry, material styling and mechanism state.
- [x] Prove PBR materials, environment reflections, bevel highlights, contact
      shadows, color/alpha handling and the supported export profile on a short
      representative shot before paying for full renders.
- [x] Emit clean frames and named anchor/visibility metadata. Compile all seven
      roles—PULL, PUSH, THICKNESS, TRAVEL, INSIDE, OUTSIDE and SLIDES—through native
      typography/shapes, with the actual meaning resolved in MS0. Preserve separate
      captions, no persistent brand/sentence headers, and enlarged-view qualifiers.
- [x] Add shared exact-copy coverage/cut validation for native overlays, with
      explicit fallback/strict-profile behavior and legacy compatibility. Preserve
      the Plex-only Thai negative and Noto control. Reuse existing font preparation.
- [x] Declare complete value/unit/qualification groups, intact phrase treatments
      and purposeful reading intervals in the portable authoring/review contract.
      Extend existing CE12 policy without suppressing real opacity/velocity faults
      or changing unannotated defaults. Test faint qualifications and color-only
      emphasis; do not pad or slow narration or add filler motion to pass lint.
- [x] Reproduce base-36/inline-96 masks before proposing a renderer repair. Add a
      lost-label/leader portrait negative and corrected control to the existing
      anchor tests; verify actual semantic target, transformed endpoint and clearance.
- [x] Implement load/validate/compile/render/check/save/reload/patch/package using
      supported CLI/API paths and supplied audio. Include compact JSON receipts and
      sanitized cause chains from the first vertical slice.
- [x] Publish the minimum episode/component JSON Schemas and version discovery.
      Enforce documented item/byte response limits, located unsupported-version
      errors and access to complete reports under the episode interface contract.
- [x] Deliver the manifest, dependency dry run, runtime installation instructions
      and sanitized error contract defined under portable projects and diagnostics.
- [x] Deliver a bridge callout-overlap fixture and the supported detection, scoped
      patch, affected-output render and final-file recheck path. Include a compact
      project summary sufficient for a fresh agent session to complete the repair.
- [x] Detect invalid anchor, stale sidecar, wrong travel, moving rivet and contact
      gap with part/property and first failing interval. Provide an independent
      analytic expectation rather than comparing the evaluator to itself.
- [x] Instrument stage times, render work and cache receipts immediately so later
      savings claims have a baseline.

**Software completion (2026-10-10):** these 13 rows record completed implementation
and software verification. All 76 required local groups completed in stages on
unchanged source; aggregate attempts 1–3 remain failed. Human continuous playback,
listening and creative acceptance remain pending. See the [13-row completion
note](./mechanism-shorts-ms1-completion.md), [gate history](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms1-full-gate-results.json)
and [current installed proof](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms1-installed-e01-results.json).

**Acceptance:** export all 696 frames with supplied audio at 1080×1920/30 fps from
a saved project in the isolated clean environment defined above, without GUI
setup or episode-specific capture code. Dependency inspection identifies missing
inputs before render and makes no source/package changes. Complete load, edit,
save/reload, export and verification using the delivered manifest and documented
runtime. A restarted process produces the same resolved specification.

A label-only TRAVEL edit changes native overlays while retaining the exact
clean-plate hashes and recording zero additional 3D frame renders. Separately,
detect the seeded callout overlap in final rendered frames, resolve it with one
revision-aware scoped patch, rerender only affected outputs and recheck the final
artifact. Require corrected readable placement, unchanged clean-plate hashes,
zero additional 3D frame renders and a receipt showing affected shots/cache work.
A fresh agent session must complete this path from the compact project summary
without reading the full conversation history.

**Verification:** random, forward and reverse seeks produce the same transforms,
anchors and pinned-environment frames; independent preview capture and repeated
exports meet their assigned tolerances. Verify every frame's critical mechanical
relationships and active label bounds/holds, plus entry/mid/exit and cut-adjacent
final-file images. The seven E01 label holds retain at least 30 fully readable
consecutive frames; text-specific reading checks can require more. Decode the final
audio/video and check duration, frame count, synchronization and terminal samples.
Test alpha edges and single tone mapping on both supported compositing backends.

Inject bind `EPERM`, missing font, incompatible asset and unsupported backend;
each must expose the diagnostic code, sanitized cause chain, stage, relevant asset
or JSON path and useful next command. Confirm credentials and full environments
are absent. Verify missing-input, cancellation, output preservation and relocation
behavior. Exercise supported/unsupported schema versions and oversized responses;
assert numeric response budgets and access to all full-report failures. Complete local required
checks before closing MS1. Record continuous audiovisual review separately; the
first visual proof must be assessed against the customer's rubric before scaling.

**Completion evidence:** runnable documented commands, versioned schemas and
response-budget checks, package manifest and dry-run receipts, isolated clean-setup
record, portable E01 source/dependencies, final MP4, sidecars, reference comparisons,
mechanical assertions, overlap repair/recheck and label-edit cache proof, fresh-session
handoff, sanitized error receipts, stage metrics and review status.

Include the [font/semantic/hold acceptance packet](./typography-motion-engine-plan.md#architectural-decisions-and-implementation-evidence)
with declared reading intervals, policy identity, font/copy evidence and encoded
negative/control states. A successful export or empty `systemFontLayers` is not a
coverage/readability pass. Review the historical CE15 transport/CLI findings
against current source; MS1 cause receipts reuse verified closure or an explicitly
scheduled residual repair, without claiming those findings closed from the merge.

### MS1N Native 3D composition

**Outcome:** bounded solid meshes participate directly in `composition-1` with
shared cameras, depth and native graphics. MS1 remains a supported delivery route;
native integration reuses its scene and asset contracts.

**Depends on:** accepted MS1 bridge and portable E01. Implement this stage before
MS2 generalized packs/rigs and MS3's ten-episode pilot.

- [x] Audit the bridge contracts and define the supported native subset: bounded
      primitives and/or indexed meshes, normals, material slots, rigid hierarchy,
      units, pivots, transforms, asset hashes and topology/resource limits. Use a
      documented import subset where needed; reject unsupported data explicitly.
- [x] Extend `composition-1`, pure evaluation, the shared graph and WebGL2 together.
      Reuse camera and rig evaluation across bridge/native paths. Define how a
      projected label stays screen-pinned and how an authored 3D graphic shares
      mesh depth; never infer those roles from draw order alone.
- [x] Specify opaque depth testing, alpha/cutout and the supported transparency
      subset, camera clipping, normal transforms, color/alpha and motion-blur clocks.
      Verify only declared mixed-layer combinations; unsupported backends and
      transparency cases fail with located diagnostics rather than flattened output.
- [x] Reuse the established bridge material/profile subset needed by the native
      proof, with explicit capability and appearance checks. Map overlap with solid
      geometry and CE8-L-F in the owning plan. A bridge reflection or shadow does
      not establish full native shading acceptance or complete CE8-L-F.
- [x] Expose native mesh authoring, camera/material controls and inspection through
      the builder, CLI and Lab. Preserve saved projects, assets, narration, fonts,
      cache identity, scoped edits and clean-location delivery.
- [x] Deliver a native version of the E01 mechanism proof plus an independent mixed
      mesh/graphic occlusion fixture. Record the supported bridge/native comparison
      policy before implementation. Compare geometry, clocks, anchors and material
      appearance independently; retain differences and unsupported features.
- [x] Profile representative native scenes under the supported software renderer
      before broad expansion. Record actual timings, memory, source edits and cache
      invalidation; preserve all existing composition baselines.

**Acceptance:** a saved native project shows solid side faces and correct occlusion
from multiple camera angles. Native graphics correctly pass in front of and behind
a mesh in the supported depth mode; projected labels follow the same named anchors
and rig controls as the bridge. Reuse the MS1 assets and facts without duplicate
geometry or per-episode renderer code. Editing a part, camera or label survives
save/reload and the MS1 clean-machine package lifecycle with supplied audio. Preserve
MS1 schema/response and diagnostic contracts. Critical E01 mechanical
relationships and readable label holds retain their MS1 acceptance requirements.

**Verification:** independent geometry/projection/depth cases, invalid topology and
resource limits, material/color/alpha references, forward/reverse/random seeks,
repeat exports, independent preview/export evidence, mixed-layer clipping and
declared transparency cases, software exports and bounded hardware previews. Test
unsupported Canvas/backend diagnostics, missing or changed assets, stale review/cache
identity, cancellation and worker cleanup. Complete the milestone's required local
gate and separately record continuous audiovisual review; renderer success alone
does not close creative acceptance.

**Completion evidence:** native contract and supported-feature matrix, shared
bridge/native scene identity, portable native E01 and occlusion fixtures, commands,
final renders, parity and mechanical reports, performance measurements, located
limitations and review status. General CAD, simulation, flexible-body physics and
arbitrary sectioning are separate work.

**Software completion (2026-10-10):** all seven implementation requirements
are mapped in the [completion record](./mechanism-shorts-ms1n-completion.md).
All77 local groups, unchanged176 baselines/36,061 frames and actual benchmark
complete in recorded stages at `a38754ae`; package/installed refresh and original
render identities are retained in [results](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms1n-results.json).
The original full6 interruption and earlier failures remain recorded. Continuous
human playback/listening, encoded glyph and material/hardware appearance, legacy
semantic assessment and owner readiness remain pending. This does not close
CE6-P or CE8-L-F.

### MS2 Reusable mechanism families and authoring

Implementation checkboxes record delivered code and scoped software evidence.
The three family packs remain candidates; supported/accepted status is not implied.
The combined finer Thai item below stays open for its declared intermediate findings;
that motion policy remains unadopted. See [current reconciliation162](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-acceptance-reconciliation162-results.json).

**Outcome:** E01 becomes one consumer of reusable interfaces. Three distinct
mechanism families establish whether the architecture transfers.
The [finite14-row reconciliation](./mechanism-shorts-ms2-acceptance.md) maps these
requirements to scoped evidence and outstanding admissions. Current review repairs
and affected package qualification are delivered at8b7374ed; [completion](./mechanism-shorts-ms2-completion.md),
[current repair](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-current-prerequisite-repair90-results.json)
and [package91](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-current-package91-results.json) qualify them.
The following slice67–69 descriptions preserve their historical open items; the
current staged verification/package status is recorded in those linked records.
Pack/product acceptance and finer Thai motion admission remain separate.

Historical full67-1
actually failed the ordinary Node/Lab-loading test after4353 units/242 runtime
passes; slice67 repairs the strip-only constructor syntax and passes13 existing
owning tests plus ordinary fast4353/428. The failed aggregate is retained;
current full/final installed/pack and separate human gates remain open. Slice68
now delivers actual named recognition thumbnails at their declared neutral-frame
sizes, with six independent native observations and exact repeat/decoded PNG
proof; [thumbnail evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-pack-thumbnail-results.json)
keeps candidate status and the failed initial dimension assumption explicit.
Slice69 closes the located browser catalogue clone/transaction-lifetime gap before
schema copies under unchanged worker budgets. Final4363-unit fast,26 owning
cases/six native-PBR-family-cache groups and five public shared-parent exports
pass in distinct stages; [admission evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-native-catalogue-admission-results.json)
retains all failures and independently pins56 frames/134 pass associations and
Node/worker retirement. Declared peaks and measured RSS do not establish a
physical/driver ceiling; final full/archive/installed and pack/human gates remain.

- [x] Create tape-hook slider, cable-tie ratchet/pawl and clothespeg hinge/spring
      packs by extending the accepted MS1/MS1N contracts. Each declares immutable
      IDs, version/hash, parts, hierarchy, units,
      bounds, pivots, anchors, material slots, named camera targets, parameter ranges,
      factual variant, level of detail, compatibility, thumbnail, neutral pose and
      diagnostic views. Declare the supported detail level even when only one exists;
      automatic detail generation is outside this requirement. Metadata inspection
      returns targets/detail and compatibility without mesh or texture bytes.
- [x] Extend the shared geometry library with bounded rounded boxes, cylinders,
      toruses, extruded profiles with
      holes, swept ribbons, coils and simple bevels. Use validated imported meshes
      where these are insufficient; set topology and memory limits explicitly.
- [x] Extend the shared importer to the documented glTF/GLB subset: named rigid
      hierarchy, baked transforms,
      normals, UVs, base color, metalness, roughness, normal maps and texture color
      spaces. Validate extensions and local dependencies. Reject unsupported skins,
      morphs, animations, compression or material features unless explicitly added
      with tests; never silently flatten a model's required mechanism behavior.
      Eighteenth slice adds the named/baked rigid import IR, local dependency
      validation and exact encoded PBR roles with current software evidence.
      Nineteenth slice adds pinned PNG/JPEG RGBA preparation, explicit native PBR/
      tangent resource ownership, shared pre-decode allocation admission and actual
      indexed-draw/mip0 GPU component proof. Twentieth slice adds rigid source3
      shared-world execution; twenty-first adds composition source/binary HTTP,
      frame3, preview and static PBR styles. Twenty-second verifies all used GPU
      mip storage/bytes/transfer with independent current-environment derivation,
      sampler/LOD controls, foreign-state restoration and bounded scratch. Twenty-third
      adds standalone strict frame3 observations: actual rigid draw coverage, GPU
      matrices/bytes/mips, measured Three world/anchors and independent validation.
      Twenty-fourth slice repairs current strict gates without changing original
      budgets or frozen gradient oracles: fast42 passes 4,177 units, Node44 passes
      ten owning checks, and fresh source3/native2 browser groups pass. Earlier
      failures remain in the [strict-gate history](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-strict-gates-results.json).
      Twenty-fifth slice adds the strict output3 envelope and ordered async collector
      beside the original output2 parser. Current fast/owning Node and native2
      composition/export checks pass; [collector evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-output3-collector-results.json)
      retains test-ownership/type failures. Source3 collection/export stays rejected.
      Twenty-sixth slice adds incremental conservative output3 capacity and fresh
      actual GPU receipt-to-collector bounds. All eight packets fit 28,165B admission;
      current units/Node/browser checks finish in stages with the original failed
      timeout retained in [capacity evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-output3-capacity-results.json).
      Twenty-seventh slice integrates asynchronous output3 composition collection
      with independent GPU receipt validation and separately admitted world artwork
      sharing physical depth. Current normal fast/Node, eight standalone controls,
      six source3 seeks/two artwork controls and all six native2 groups pass on held
      inputs; [composition evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-output3-composition-results.json)
      retains type failures and qualified lost receipts. Authenticated source3
      export, installed and whole-world proof remain pending. Twenty-eighth slice
      adds strict execution3 and the awaited journal/replay boundary. Two repeated
      actual one-frame raw journals replay with five forgeries rejected under the
      unchanged default replay quota; normal fast/Node/native2 groups pass on held
      inputs. [Journal evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-output3-journal-results.json)
      retains type/key/quota/helper failures. Normal source3 producer/export
      dispatch is now implemented in the twenty-ninth slice: two actual11-frame
      authenticated source3 MP4 exports and unused-source3 output pass with current
      fast/Node/native2/primitive regressions on held inputs. [Normal export evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-output3-export-results.json)
      retains command/type failures. Thirtieth slice adds actual mixed fractional
      frame1/frame2/frame3 export: six output frames/54 actual passes, authenticated
      packet/pixel bodies, independent retained-row replay and seven real endpoint
      rejection controls. Normal fast and owning mixed proof pass on held test
      inputs with unchanged production. [Mixed evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-output3-mixed-results.json)
      retains the invalid overlapping fixture and correction preserving the rule.
      Thirty-first slice bounds raw source admission at the original32MiB ceiling
      using a regular descriptor, exact backing store plus growth sentinel and
      cancellation/final-stat cleanup. Node PBR verification hashes actual binary
      bodies through64KiB scratch; the original retaining API stays compatible.
      Current fast/Node and normal/mixed source3/native2 export groups pass on held
      inputs. [Admission evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-source-admission-results.json)
      retains new build/lint failures. Aggregate parsed-source/world/body/replay
      remain pending. Thirty-second slice verifies a fresh local archive at b4fc65ed:
      maintained28 checks, four installed public exports/34 frames/130 passes with
      checkout/source access denied, independent receipt replay and scoped negatives.
      Exact audit matches928 copied Git source and2,275 total members. [Installed
      evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-installed-source3-results.json) retains harness/
      auditor failures and pins execution to that pre-documentation source. Whole
      quotas, remaining MS2 criteria/full gates and final archive refresh remain.
      Thirty-third slice repairs shared world constructor/temporary/destructor
      ownership without changing admission or render math. Six focused failure
      controls, fast4 with4,204 units and live source3/normal/mixed/native2/depth
      groups pass on held inputs. Two normal MP4s and six mixed raw HTTP bodies
      exactly preserve the preceding renders. [Ownership evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-world-ownership-results.json)
      separates application-visible retirement from unproven driver internals and
      keeps aggregate/full/installed refresh requirements open. Thirty-fourth
      slice retires nested PBR owners/private typed backings and preserves source3
      setup failure through cleanup, without changing source schemas/render math.
      Focused 16 controls, fast16 with 4,208 units and six owning PBR GPU/export groups
      pass on held inputs; normal MP4/mixed HTTP pixels exactly preserve slice33.
      [Nested evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-pbr-ownership-results.json) retains lint
      failure. Source/preparation admission against 512 MiB Node allowance and whole
      world/body/replay/full/final-installed acceptance remain open;
      thirty-fifth slice bounds JSON ingestion before body/decode and JSON.parse
      under the unchanged 512 MiB allowance, with accumulated native entries and
      actual dense/padded/large-valid controls. Fast24 with 4,213 units and scoped
      Node/PBR/native2 groups pass on held inputs24. [JSON ingestion evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-json-source-admission-results.json)
      retains failures and distinguishes this foundation from retained catalogue/
      variant, source/result coexistence and full aggregate acceptance;
      thirty-sixth slice shares native ingestion/admitted catalogue, result/RPC and
      concurrent revalidation under one unchanged Node allowance. Six new unit/two
      filesystem controls, fast15 with 4,219 units and current Node/PBR/native2
      groups pass on held inputs15, preserving prior MP4/raw pixel bytes.
      [Node owner evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-node-owner-results.json) retains
      failures and pre-publication telemetry limits. Root I/O/text/serialization,
      remaining producers, whole world/body/replay/full/installed acceptance stay open;
      thirty-seventh slice admits root descriptor/body/text/parser and scene JSON/
      UTF-8 encoding under the shared Node allowance, with scoped rollback and
      actual backing cleanup. Fast20 with 4,223 units, Node21 with 30 checks and
      current PBR/native2 groups pass on held inputs20, preserving prior video/pixels.
      [Root I/O evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-root-io-results.json) retains actual
      lint/unit failures. Semantic validation/report and remaining producers,
      lifetime/whole world/body/replay/full/installed requirements stay open;
      this criterion stays unchecked. See the [import API](./rigid-gltf-import.md) and
      [retained results](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-results.json).
- [x] Implement slider hard stops, hinge/lever, deterministic spring return and
      ratchet/pawl controls. These are explanatory animation rigs, not a general
      physics solver. Keep gears, cams and flexible-strip behaviors demand-driven.
- [x] Derive this tape-hook model's travel from hook thickness. Keep rivets attached
      to the blade and contact relationships valid when the reference frame moves.
      Reject conflicting property writers and out-of-range controls at compile time.
- [x] Declare legal state transitions, required relationships and mechanism-specific
      event-order assertions. Reject invalid authored transitions; resolve timed
      failures to the rig, parts, relationship and first failing interval. Evaluate
      valid states without dependence on playback history; MS3 integrates these
      results into unified QA.
      Slice38 adds a versioned authored state/transition/event contract, required
      relationship and narrowed signed-gap contact checks with located first failure.
      All output/event samples and requested fractional seeks use pure evaluation;
      seven new controls cover all three candidates. Four live family dimension
      cycles compile 96 frames and reuse controls through 40 previews/eight exports.
      [Timeline evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-pack-timeline-results.json) retains
      build/identity failures; [API](./mechanism-pack-timelines.md) separates discrete
      state checks from continuous-time and unified production QA. This criterion
      remains unchecked pending the complete family/production acceptance.
- [x] Add recognition, contact approach, macro, aligned comparison, controlled orbit
      and return recipes. Frame actual target bounds using lens/view direction and
      reserved overlay regions. Check near planes and camera intersections; retain
      authored overrides when automatic framing obscures the decisive surface.
      Declare the target relationship and motion intent. Keep cut/hold/transition
      choices independent of the camera recipe; verify endpoints and intermediate
      framing, and distinguish intentional cuts from unintended camera jumps.
      Software scope: slice17 verifies all six recipes/three candidates/default and
      larger sizes, every frame of the24-frame native fixtures and repeated exports.
      Current producer refresh retains staged source12 capture/source13 replay
      evidence; longer timelines/import/human acceptance remain separate. See
      [MS2 results](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-results.json).
- [x] Support screen-pinned labels with moving leaders, world text and surface
      markings through explicit supported routes. Use deterministic layout candidates
      and tie-breaking, label-to-label exclusions, protected contact regions,
      caption exclusion and safe areas. Resolve competing labels by declared
      deterministic priority while preserving authored locks; return a located
      failure if no valid layout exists.
      Derive temporal stabilization from the timeline or a deterministic prepass so
      hysteresis never makes random seeking depend on prior playback.
      Slice44 adds cue-wide constant screen-label placement, authored locks,
      priority/stable IDs and bounded backtracking, with safe/caption/label exclusions
      and streamed integer-frame contact projections. Three families/two edited
      stages pass 360 actually visible/font-measured frames, 1,080 forward/reverse/
      shuffled draws and 12 exports/720 independent final native frames. Fast10
      passes 4,270 units and 38 runtime checks; six receipts match exact snapshots.
      [Layout evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-cue-layout-results.json) retains a
      deliberately stopped hidden-label proof and failed checks; [API](./mechanism-cue-layout.md)
      separates conservative envelopes from encoded/continuous/broader route QA.
      Slice55 adds an explicit part-local world-text route with bounded pinned-font
      boxes and actual glyph overflow failures. Shared evaluator60 inherits physical
      part/ancestor visibility; stable-ID/CAS world edits require native invalidation.
      Final fast6 passes4,320 units/424 files. Three families/two ink stages pass360
      previews/1,080 seeks/six native exports/360 final frames and18 hidden/omitted
      controls. Independent retained/decode/sample-clock/control-source audits pass;
      all12 sampled PNGs are agent-viewed. Failed color, required-shape control, type
      and format attempts remain in [world-text evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-world-annotation-results.json).
      A world plane does not validate a mesh surface or broader world layout.
      Slice56 adds explicit rigid indexed-triangle marking, Float32 face/basis
      placement, guarded-box/opaque/unit-scale/precision admission and complete
      variant CAS replacement. A real pinned Three cold/warm sorting negative
      leads to stable physical/artwork depth ties with depth tests/writes active.
      Final fast11 passes4,331 units/425 files. Native2/current source audit9 passes
      depth14/six composition/cancellation/70 readbacks/30 exact pairs. Surface9
      passes360 previews/1,080 seeks/six exports/360 native frames/18 controls;
      independent audit2 verifies24 triangle-box quads/360 matrices and colored
      ink in every encoded frame. Fresh default world1/audit1 preserves all360
      preview/decoded frames and six audio/encoded bodies against slice55.
      All24 original surface/world PNGs agent-viewed; held2,611 inputs/120,444,661B
      unchanged. Actual font/safe-area, encoded ink,16-ULP/cold-seek and decoder
      failures remain in [surface evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-surface-marking-results.json).
      Broader layout/encoded glyph-copy/readability and human review stay open.
      This expanded criterion remains unchecked.
- [x] Add tabs, open callouts, brackets, arrows and restrained highlights with
      explicit hidden/offscreen behavior and authored locks. A true surface marking
      is part of the 3D plate and invalidates it; ordinary label edits do not.
      Slice53 adds shared composition-native multi-anchor straight paths and
      screen-tangent arrowheads with all-anchor visibility and early reference
      admission. Its diagnostic controls are recorded separately from cue recipes,
      real surface/world authoring, plate reuse and encoded/human acceptance in
      [annotation evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-annotation-results.json).
      Slice54 wires all five screen recipes with optional bounded style/visibility
      schemas, authored locks and identity multi-anchor groups. Exact legacy tab
      output remains preserved. Final fast2 passes 4,313 units/423 files; native
      depth/composition/cancellation and fresh style browser4 pass on held inputs.
      Three families/five styles verify 180 preview frames/540 seeks and six native
      exports/360 independently replayed final frames, with decoded video/audio,
      dependency and retained PNG audits. The
      centered-group, cable framing and mismatched arrow ink failures are repaired
      and retained in [style evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-annotation-style-results.json).
      Slices55/56 cover bounded world/surface binding and actual invalidation.
      Slice57 verifies the internal native-picture partition and integer-held
      lowering of all five screen styles, including group/hidden semantics.
      Final fast1 passes4,344 units/427 files; held2,615 inputs unchanged. These
      are pure data tests; no authenticated plate or cached export is claimed.
      [Foundation evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-native-plate-reuse-results.json)
      retains all failed attempts. Slice58 captures native-only PNG16 plates with
      copied dependencies and original source/native closure replay. Caption/gain
      preserve the180 frames;28 artifact/3 PNG/3 camera controls reject changes.
      Independent hierarchy/camera/hash/decode and actual live cancellation pass;
      final fast1 passes4,344 units/427 files on unchanged2,620 inputs. Original
      capture observations are not relabelled as fresh reused draws.
      [Capture evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-native-plate-capture-results.json)
      retains failures. Slice59 adds actual current-cue overlays/audio onto original
      verified plates, a separate reuse receipt and measured zero new native submissions.
      Render3:3 families/five styles/6 stages;6 direct/12 cached exports/720 ordinary
      image deliveries;360 preview pairs/maxRGB1 within fixed2/720 cached seeks.
      Repeated encoded/decoded output and current audio match;3 gain edits change PCM.
      All60 altered fact/counter controls/3 stale/3 pre-aborts reject. Audit3 matches
      57 pins/180 original PNG+journal/900 decoded frames/1,260 hierarchy pairs/
      180 camera triples. All30 original sampled PNGs agent-viewed. Nested Node
      ownership is repaired; final fast2 passes4,346 units/427 files on2,624 unchanged
      inputs. [Export evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-native-plate-export-results.json)
      retains failed attempts and lossy encoded diagnostics. Internal modules only;
      public API/CLI, actual world/surface cache breadth, full99/resources/installed/
      pack admission and broader encoded/human acceptance keep this criterion unchecked.
      Slice61 adds actual world/surface plate reuse across all three families with
      admitted240x136/1440x816 pictures. Six retained cases verify360 preview pairs
      within fixedRGB2/max1,720 seeks,12 native-ink invalidations and unchanged
      RGB8/min8 preview/RGB28/min3 encoded guards;30 sampled PNGs are agent-viewed.
      The producer reports passed but its truncated root terminal is unverified.
      Owned independent audit1 checks114 fact pins,360 PNG16 frames recovered to
      original native RGBA transport hashes,2,520 hierarchy/360 camera triples,
      720 MP4 decoded frames and18 complete PCM streams. Failed ordinary fast1 and
      isolated style timeouts are retained. Separately located family cases preserve
      every assertion and5s per-case; tape keeps30s. Complete one-worker fast-tier2
      passes4,348 units/427 files on held2,627 inputs/120,587,636B. No production or
      browser change follows the owning render/audit. [World/surface cache evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-world-plate-export-results.json)
      separates artifact completion from the lost producer terminal. The registered
      full matrix is100 and must own a fresh terminal; public API/CLI/in-flight,
      whole resources/final installed/pack/genuine speech and broader encoded/human
      acceptance remain required. The expanded annotation criterion stays unchecked.
      Slice62 exposes the verified cache lifecycle at the existing public engine
      root with strict receipt schemas/constants/types and bounded CLI/discovery.
      Owned actual API/CLI consumer capture60/export4 verifies240 image calls and
      zero fresh native export submissions; label/gain edits preserve original plates,
      current checks pass and old compilation/output checks reject. Independent audit1
      verifies33 fact pins/60 original PNG16 transport identities/660 hierarchy pairs/
      60 camera triples/240 decoded MP4 frames/four complete PCM streams. All10 sampled
      PNGs are agent-viewed;120 preview pairs/max1 remain within fixedRGB2. Fast-tier1
      one-worker passes4,348 units/427 files; runtime22/three files pass on held2,631
      unchanged inputs/120,619,011B. [Public cache evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-public-cue-cache-results.json)
      retains the root-red and audit/format qualifications. Full101, final installed
      consumer, in-flight edits/cancellation and whole resource/lifetime gates remain
      required alongside genuine speech/encoded readability/pack/human acceptance.
      Slice63 shares cached render/check with the existing caller Node owner and
      verifies real complete worker-upload-triggered cue/audio/consumed-plate changes
      plus two live cancels. Final producer5 owns exit0 for3 rejections/246 complete
      uploads/one60-frame recovery with measured fresh native0/four quota controls.
      Original71 plate files and caller output remain exact; local leases retire
      while a foreign lease survives calls and retires on root disposal. Normal
      declared high water285,155,818B stays under unchanged512MiB; separate sampled
      physical RSS is not that allowance. Post-settlement observed descendant waits
      ~28ms remain under existing2s. Owned audit2 verifies90 pins/60 native PNG transport
      identities/660 hierarchy pairs/60 cameras/60 recovery decoded frames/full PCM;
      the proper first-upload viewing PNG matches prior preview everyRGBA byte.
      Fast-tier1(one worker) passes4,348 units/427 files on held2,632 unchanged inputs.
      [Lifetime evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-cue-cache-lifetime-results.json)
      retains failed observers/diagnostic/abort/view-row attempts. Whole application/
      source/driver resource/replay admission and full102/final installed/pack/genuine
      speech/broader encoded/human acceptance keep this criterion unchecked.
- [x] Compile semantic contact/release/return events from supplied narration cues
      into all picture, annotation, caption and sound tracks. Reject overfull shots,
      out-of-recording cues and insufficient reading/action time. Do not stretch
      speech or insert filler silence to satisfy a rigid shot template.
      Slice60 separately measures four existing spoken takes at actual48k clocks
      (938,458/1,032,081/1,027,623/1,105,642 mono frames) with complete source/RIFF/
      PCM/normalized re-decode audits. Supplied13 visual cue endpoints fit; rounded
      final words need15/9 sample authoring clamps and peg's final visual end+1 sample.
      The revised-copy hook is3.483s shorter. Canonical clips stay outsideGit;
      [sample-clock evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-spoken-sample-clock-results.json)
      does not infer genuine cue/native, listening, factual or pilot acceptance.
      Slice39 adds the versioned supplied-PCM cue compiler for all five tracks,
      relative motion references and unchanged narration sample count/clock. Source
      and visible reading/action holds, including frame quantization, fail with
      located diagnostics. All three candidates/two synthetic takes verify 12
      repeated actual exports/900 final native frames with independent replay and
      complete decoded video/audio comparison. [Cue evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-narrated-cycle-results.json)
      retains type/font/driver failures and intentionally stopped fast8; [API](./mechanism-narrated-cycles.md)
      records quantization and separates engineering PCM from genuine spoken-input/
      human acceptance. Full rendered readability and pilot acceptance remain open.
      [Slice52 recovered inputs](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-spoken-input-results.json)
      pins existing unpaced spoken takes and supplied timed transcripts for all
      three families: four audio hashes and thirteen word-range/shot associations
      match retained receipts. A tape-hook replacement is recorded 3.482993s
      shorter with revised copy; it requires fresh caption/cue compilation.
      Two rounded transcript endpoints slightly overrun receipt durations; actual
      decoded sample bounds must govern authoring. No new synthesis, spending,
      successful genuine-speech render or owner acceptance is claimed.
      That is the historical slice52 scope. Slice64 now authors all247 supplied
      words/20 semantic windows for four whole48k takes, including the revised-copy
      hook at587 frames versus legacy692. Only measured final-word15/9 sample clamps
      and peg's visual-end+1 are applied to authoring; source audio stays byte-exact.
      Concise explanatory captions fit unchanged18 graphemes/s; original overfull
      final hook/tie clauses and source/action/engaged reverse/product release controls
      reject. Owned native1 verifies8 repeated exports/5,136 native frames; complete
      bodies/decoded frames/PCM repeat. Owned audit1 verifies60 pins/41,028 hierarchy
      pairs/5,136 cameras/decoded frames;44 viewed frame pixels match it. Ordinary
      fast1 passes4,353 units/428 files on held2,637 inputs. The post-native32B test
      change only removes unused import/rest-sibling names; production/authoring/media
      remain fixed. [Genuine cue evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-genuine-spoken-cue-results.json)
      retains prototype/type/lint failures and the lost prototype2 terminal. Contact
      labels hide under current occlusion policy; wide hook travel is subtle. Actual
      closeups/annotation/continuous/encoded/factual/listening/portrait/pack acceptance
      and whole resources/current full/final gates remain open; no human acceptance
      follows from this engineering proof. The private opt-in group does not make
      the portable full102 depend on private media.
      Slice65 supplements frozen E06 source access with an owned official USPTO
      22-page patent scan and visual reading of complete relevant pages1/3/10/11/12,
      including Fig8–11 and printed columns7–9. The specific illustrated load-seating
      embodiment supports the question; source/selection hashes still match slice50.
      [Primary-source admission](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-e06-primary-admission-results.json)
      retains failed full-page fetches and unavailable text extraction. It changes
      no code or frozen board and admits no universal tie, force magnitude, factual
      asset, new behavior, continuous native, supported pack or episode coverage.
      Slice66 implements a bounded presentation pass on all20 genuine windows:
      stationary named cuts/holds reserve caption/callout space; existing visible
      anchors expose hook faces, pawl tip and peg spring seat. Native temporal
      samples diagnose held-state interpolation opening the peg during intro;
      public CAS moves its one-second opening to frames107–137 of its spoken cue,
      retaining release312/stop and all whole audio/captions/word/sample windows.
      All16 original pre-revision bodies match slice64. Preflight4 checks2568 frames
      (2426 visible/142 intentional contact occlusions) and independent peg angles;
      native previews80 captures/encoded first-hook19 samples are agent-viewed.
      Ordinary fast3 passes4353 units/428 files on held2638 inputs. Owned native1
      now exits0:8 exports/5136 native frames and complete repeated encoded/video/PCM
      identity. Independent audit1 exits0:64 pins/41028 hierarchy pairs/5136 camera
      and decoded frames/1286 peg angles/1064 hook matrices from compensation onset
      (734 within compensation windows). All79 selected final-first frames are
      agent-viewed; prior first-hook19 pixels match exactly. All2568 prior decoded
      pictures change while complete old/new AAC PCM stays exact. Source hold3
      remains unchanged. [Presentation evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-spoken-presentation-results.json)
      preserves clipping/EEXIST/type/format/lint failures and the superseded timing.
      Hidden cloth/initial jaw contacts remain physically hidden; current full,
      final archive/installed/pack/coverage/human/portrait gates stay open.
- [x] Expose registry-derived discovery, per-component schema/parameter help,
      small examples, asset metadata and stable revision-aware editing. Publish
      versioned JSON Schemas for the expanded contracts and retain MS1 response
      budgets, complete-report access and unsupported-version diagnostics.
      Slice40 derives family discovery, help/examples and immutable asset metadata
      from the actual three generator schemas; shared expanded CLI and published
      schemas keep existing response limits and full-report pagination access.
      Fast4 passes 4,249 units and 19 CLI regressions on held inputs; actual persisted
      three-family/pagination/six schema exports pass. [Registry evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-family-registry-results.json)
      retains the test type failure and [API](./mechanism-family-registry.md) describes
      the contract. This item remains unchecked pending saved revision-aware
      family/cue editing and complete expanded acceptance.
      Slice41 adds saved family authoring with pinned pack/project identities,
      scoped generator-input edits and atomic revision/hash CAS under the existing
      artifact lock. Fast5 passes 4,256 units and 26 filesystem/CLI checks; actual
      three-family CLI edits/resume retain exact source bytes and stale-write
      preservation. [Authoring evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-family-authoring-results.json)
      retains the fixture type failure; [API](./mechanism-family-authoring.md)
      declares dependent regeneration rather than claiming it occurred. Cue editing,
      dependency-aware render/check and complete expanded acceptance remain open.
      Slice42 adds source-pinned saved cue editing with stable targets, revision/hash
      CAS, media/clock invariants and full semantic recompile before atomic writes.
      Fast7 passes 4,263 units and 33 filesystem/CLI checks; three-family actual
      caption revisions verify 12 repeated exports/720 independently replayed native
      frames, changed decoded video and preserved complete decoded/source audio.
      [Cue edit evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-cue-authoring-results.json) retains
      two build failures; [API](./mechanism-cue-authoring.md) separates required cache
      refresh from completed rerender. Dependency-aware rendering/check and complete
      expanded acceptance remain open.
      Slice43 adds revision-bound saved family/cue compilation, actual media loading,
      normal native export and output checking with encoded identity/video facts and
      independent native observation replay. Fast8 passes 4,263 units and 38 runtime
      checks; 12 three-family exports/720 frames plus four actual CLI routes and one
      further export/60 frames pass. [Lifecycle evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-cue-lifecycle-results.json)
      retains failed import/build/boundary runs; [API](./mechanism-cue-lifecycle.md)
      declares whole-cycle rerender. Selective shot reuse and complete expanded
      acceptance remain open.
- [x] Create the topic-to-family coverage board during family selection under the
      coverage contract above. Classify all proposed pilot candidates and record
      support criteria, selected distinct-episode denominator and new-asset/new-rig
      counts before handing the selection to MS3. Slice50 freezes ten causal
      questions with immutable base references, views/capabilities, work and overlap:
      five existing targets, three new-asset/existing-rig routes and two behavior
      routes. Five episodes require assets and two require behavior extensions;
      admitted new assets/rigs remain zero. Validated coverage is 0/10; all packs
      are candidates. [Board](./mechanism-topic-family-coverage.md) and
      [evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-coverage-results.json) retain the failed
      fixture/rerun, seven focused tests, independent hash/accounting audit and
      fast1 4,293 units/421 files. Only board creation is complete; positive
      support admission, pack validation and MS3 production remain open.
- [x] Expose explicit genuine-weight versus outline treatment and units, retaining
      legacy automatic behavior with resolved-route diagnostics. Reuse MS1 font
      identity; generalize quantity/phrase helpers only where repeated authoring
      friction warrants it. Slices45/46 provide explicit treatments, pure receipts
      and located unavailable genuine requests. Exact MS1 variable/static/max/mixed
      font controls preserve complete historical/current/explicit output parity;
      positive mixed headroom/clamping, actual compiled/posed units, release/end,
      all-frame reverse/shuffled seeks and encoded natural English gaps pass on
      WebGL2 and Canvas2D native text. [API](./mechanism-text-weight-treatments.md),
      [initial API evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-text-weight-results.json) and
      [native render evidence](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-text-weight-render-results.json).
      This is scoped software/native acceptance; production human review and the
      separate count+fit/Thai risks remain required.
- [ ] Before adopting count+fit or finer Thai motion, run the scoped reproductions
      in the [typography risk table](./typography-motion-engine-plan.md#scoped-validation-of-source-audited-risks):
      generated two-decimal count values, all six Thai stress strings, independent
      versus intact poses, run boundaries and opt-in tracking versus zero. Record
      negative and positive results before scoping repairs. Existing numeric-binding
      fit rejection and ordinary tracking defaults remain compatible.
      [Slice47](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-count-fit-results.json) reproduces and repairs
      the permitted shared-fit count route: narrow 96 → 38 px fits all 63 strings,
      with unchanged wide/no-fit controls, stable bounds, real native exports and
      preserved 10,000-string/numeric-binding guards. Count-fit software scope is
      closed; this combined item remains open for all Thai/production-copy probes.
      [Slice48 preflight](./mechanism-shorts-ms2-thai-preflight-results.json) saves
      all six strings plus production copy in 128 valid native compositions, with
      strict font coverage, loaded layouts, 3,072 pose frames and compatible default/
      explicit-zero controls. Native consecutive encoded/reduced inspection and
      supported-unit findings remain required; this checkbox remains open.
      [Slice49 native packet](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-thai-native-results.json) adds
      all 128 cases/142 streams, complete first-clip decode, native/320/360
      consecutive sheets and all-frame native seek proof. Seventy lossless settled
      comparisons match exactly; seventeen sampled visual artifacts do not certify
      all matrix cells. Remaining mark/overlap/gap disposition and supported-unit
      findings keep this item open; active partial quantity states are not certified.
      [Slice51 sampled review](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms2-thai-review-results.json)
      inspects all114 distinct cells at frames8/18 and three sizes (42 overviews,
      684 displayed samples). Settled copy/marks remain present in those samples.
      Located negatives include a lone leading-vowel retype prefix, a USB-C split
      under a size boundary, and a499/บาท split under optical tracking. Active
      retype/opacity are not complete reading holds; finer Thai motion remains
      unadopted pending full-cell intermediate mark/overlap/gap disposition.

The cable-tie fixture may use an explicitly authored exposed teaching variant to
show the pawl. It must identify that variant; generic section-plane/cap support
remains MS4B. This avoids making the first library depend on arbitrary sectioning.

**Acceptance:** instantiate two supported tape-hook dimensions without mesh-code
duplication; invalid dimensions identify the parameter path; changing metal styling
leaves geometry unchanged. Inspect pack camera targets and level of detail without
binary asset data; reject invalid target references with their parameter path.
Reuse a hinge on the clothespeg without E01 topology. Reject a seeded illegal
transition and invalid contact/release ordering with located relationship evidence.
Replace a pack with a larger compatible variant and check approach, contact hold,
transition endpoints/intermediate frames and return without camera-coordinate
rewrites. Keep the decisive surface visible during proof intervals and restore
object recognition on return; declared cuts remain valid.

Change a label and camera in a crowded fixture with multiple simultaneous labels,
captions and a protected contact. Check every final rendered frame for label-to-label
overlap, clipping, jitter and readable holds. Reflow valid cases deterministically;
an impossible layout must fail with the conflicting labels/regions identified.
Forward, reverse and random seeks produce the same layout and valid rig states.
Replace narration with a valid shorter take and recompile all event-driven tracks
without stretching source samples or preserving an unnecessary nine-shot duration.
Deliver the classified coverage board before pilot selection; selected episode
counts and new-asset/new-rig totals must reconcile with its individual rows.

**Verification:** contract/import rejection tests, units/axis/transform references,
geometry and independent rig assertions, conflicts and degenerate cases, seeks and
restart, complete label visibility/layout checks, cue/sample bounds, previews and
repeated final exports for all three families. Seed a moving mount, wrong travel,
contact gap, illegal transition, invalid event order, obscured contact, crowded-label
conflict and jitter-inducing label case. Verify oversized registry/diagnostic
responses stay within published budgets while preserving complete failure access.
Add local verification
groups and complete the milestone gate. Deliver pack and compatibility documentation.

### MS3 Production lifecycle and ten episode pilot

**Outcome:** a reliable episode workflow and measured evidence from ten distinct
explanations, not ten recolors or camera substitutions of E01.

- [x] Complete durable queue manifests, per-item receipts, dependency-aware caches,
      cancellation, restart, bounded retries and independent item failure handling.
      Reuse the completed CE15 workers and output publication primitives.
- [x] Complete the unified QA report with separate technical, mechanical, sampled
      visual, continuous-motion and listening results. Each result records method,
      evaluated interval, evidence and artifact identity; unreviewed is not pass.
- [x] Add custom registered semantic assertions with bounded execution and structured
      results. Distinguish analytic, sampled and continuous collision methods.
      Include the MS2 transition and event-order assertions in the unified report.
      Group inherited motion warnings by controlling rig, event and interval,
      retaining maximum measured change with units, affected child/part references,
      raw details and bad-frame links.
- [x] Generate phone-size overviews, shot entry/mid/exit images, contact/cut samples,
      useful crops, full-decode/audio reports and compact fresh-session handoffs.
- [x] Exercise scoped repairs, stale-revision rejection and affected-shot rerendering.
      Prevent a changed asset from retaining a prior reviewed-ready state.
      Run the MS1 overlap detection/patch/render/recheck path automatically without
      GUI interaction or routine creator decisions. Preserve a bounded recovery
      policy and report unresolved factual/creative judgments as exceptions.
- [x] Run Everyday Unlocked’s actual EU-001–EU-010 episodes, selected explicitly
      by the owner on2026-10-14 in the [revised pilot brief](./mechanism-shorts-ms3-pilot-brief.md).
      Supply a question, fact evidence, design variant and visual proof for each.
      Reuse existing whole Alden recordings and native assets with current bindings.
      Maintain routing, new-asset/new-rig work and coverage against the revised
      ten-episode denominator. Preserve the former three-family board and extension
      proofs as history; update broader registry/coverage admission for this cohort.
- [x] Repair stale documentation about media and 3D artwork against the completed
      implementation. Generate concise capability references from registries/schema;
      document supported imports, batch scope and preview/export limits, and expose
      those same implemented limits in machine-readable capability discovery.
- [x] Deliver one documented report command that emits a small episode report and
      cohort summary with p50/p95 durations, first-pass technical success, repeated
      failures and unresolved review counts. Include individual rows, percentile
      method, measurement availability and separate setup versus routine effort.
      Keep response bodies within the published limits and link complete reports.

Implementation checkboxes above record code and current runtime delivery. The
[finite162 reconciliation](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-acceptance-reconciliation162-results.json)
and [current160 proof](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/mechanism-shorts-ms3-current160-results.json) retain exact
source/method scopes. Original first-pass1/10 is below target, comparable token
savings are null, and whole/owner review remains pending. These checkboxes do not
mark pilot product acceptance or any candidate pack supported.

**Acceptance:** proposed pilot targets are at least 50% lower median routine
authoring tokens against comparable measured baseline tasks, at least 90% first-pass
technical completion, zero per-episode server/capture code, zero GUI setup/recovery,
and zero unresolved mechanical correctness failures in reviewed-ready outputs.
These are targets, not current results. Missing token telemetry leaves the savings
target unverified. Failed attempts and incomplete reviews remain visible.

The seeded overlap must complete detection, one scoped patch, affected-output
render and final-file recheck without GUI use or creator intervention. Retain the
bridge proof of unchanged clean plates and zero new 3D renders; native-path edits
follow their declared dependency/invalidation contract. A fresh session resumes
from the compact summary. Grouped warning peaks must agree with raw evidence.
One report-command invocation emits both report types with the required fields;
missing values remain null, failed attempts stay visible and review counts agree
with current artifact-specific statuses. Capability discovery and generated docs
must agree on import, batch and preview/export limits. Coverage totals reconcile
with the ten selected distinct episode rows and their library-extension work.

**Verification:** seed an intersection, moving mount, clipped text, unreadable hold,
wrong label state, illegal transition, invalid event order, missing audio and export
failure. Each must yield a useful finding
and affected-frame evidence where applicable. Exercise worker interruption, a
corrupt asset, cancelled jobs, stale patches and relocation before the pilot.
Complete local required code gates and report pilot metrics/quality independently.
A technical milestone may record delivered code while pilot product acceptance
remains pending; it cannot mark the pilot target achieved by encode success alone.

### MS4A Queue stress and recovery

**Outcome:** lifecycle correctness and measured capacity at the requested queue size.

- [ ] Assemble a 300-job synthetic manifest from validated fixtures with a mix of
      shared/unique assets and controlled geometry, label, audio and timing edits.
      Label repetitions explicitly and record cold and warm cache runs separately.
- [ ] Kill/restart the runner mid-export, inject a corrupt asset and worker failure,
      and cancel active and queued items. Retain valid completed outputs and classify
      failures without blocking unrelated jobs or accepting partial artifacts.
- [ ] Prove the cache invalidation matrix with plate/overlay/audio work counters.
      Bound disk growth, queues and worker memory; clean up workers and temporary
      files without deleting previous deliveries or valid reusable evidence.
- [ ] Profile representative scenes serially, then measure bounded concurrency
      without competing benchmark workloads. Report actual throughput, tail latency,
      memory/storage peaks and recovery effort; do not assume linear GPU scaling.

**Acceptance and verification:** every job has an honest terminal or resumable
receipt; successful results survive restart unchanged; rejected inputs do not
endlessly retry; repeated outputs meet their pinned-environment parity policy.
Report exact job identities, versions, failure injection points, resource use and
cache validity. This gate proves queue behavior, not 300 original explanations.

### MS4B Explanation views and native mesh composition

**Outcome:** expand explanation views and native 3D capabilities beyond MS1N only
where pilot episodes demonstrate a coverage need. Initial native mesh composition
is delivered by MS1N; this stage does not repeat its foundation.

Record the triggering episode and limitation, then choose the smallest supported
extension. Sectioned assets and explanation views can use either accepted path.
Add native features beyond MS1N only for demonstrated depth, transparency, camera
or geometry requirements outside its supported subset.

- [ ] Add controlled section planes with valid caps for a documented topology subset,
      authored exploded axes with coherent reassembly, ghosting and linked detail
      insets. Preserve part identity and true surface relationships.
- [ ] Reject unsupported cap/topology cases. An uncapped clip is not automatically a
      valid solid section, and a plausible-looking interior is not factual evidence.
- [ ] If further native extensions are justified, extend `composition-1`, evaluation,
      graph and backend capability contracts together. Define depth/transparency,
      camera, motion-blur, color, alpha and unsupported-backend behavior explicitly.
      Keep the MS1/MS1N shared scene evaluation contract across both paths.
- [ ] Map overlapping solid-geometry and CE8-L-F material/shadow work in the
      composition backlog to this delivery. Record any superseding scope decision;
      do not silently mark broad deferred milestones complete because one bridge
      shot has reflections or shadows. CE6-P remains separate performance work.

**Acceptance and verification:** a ratchet or spring relationship hidden by its
housing becomes readable, retains valid section boundaries and returns to assembly
without geometry jumps. Unsupported input fails with part/topology context. Test
section geometry independently, occlusion, all-frame motion, annotations, random
seeks, reloads, software exports and hardware previews. For native extensions,
verify mixed native layers and preserve every existing composition baseline.
If an extension is deferred, record the remaining SS01/SS06 boundary explicitly;
MS1N's initial native support remains a separate required milestone.

### MS4C Thirty episode diversity and capacity decision

**Outcome:** evidence for a sustainable library and recurring production effort.

Select 30 distinct episodes using the MS2/MS3 coverage board, with at least one additional
mechanism family beyond the initial three and enough variation to exercise new
asset onboarding. Pilot episodes may count toward the 30 only if they meet the
same frozen criteria; disclose overlap and rerun measurements when the workflow
changes. Do not fabricate “diversity” by changing captions, color or camera alone.

For every candidate, record whether it uses an existing pack/rig, needs a new
asset with an existing rig, or needs a new behavior. Include the visible causal
relationship, factual variant, required explanation view and unresolved work.
Track question/answer and scene-pattern overlap. Review distinctness and mechanical
truth separately from throughput.

**Acceptance and verification:** repeat the MS3 report-command contract for this
cohort, reconcile coverage/routing and new-asset/new-rig counts with the board, and
report individual episode rows, p50/p95 effort,
first-pass completion, repair burden, review completion and library transfer rates
at matched quality/resolution. Account for all setup and family development work
in the 300-episode cost model. A high new-behavior rate or unresolved creative review
prevents a claim of routine low-cost capacity. Use observed results to decide the
next library investment and feasible cadence; actual large production/publication
remains a separate scope decision.

## Measurement and review rules

Record model/provider identity, actual input/output and cached-input tokens where
available, billable cost, tool calls, stage durations, retries, render work, cache
hits, active creator minutes and review findings. Null means unavailable; no
estimated token count may be presented as observed. Separate shared setup,
family/asset onboarding and routine episode work, including failed attempts.
Record render worker time separately from critical-path wall time; do not sum
overlapping stages into elapsed duration. Report p50/p95 routine tokens and wall
time with raw rows and availability, alongside the report-command acceptance
fields. Retain failed/retried work and separate unattended compute from active
creator minutes.

Pair baseline and reusable tasks at comparable mechanism complexity, quality,
resolution, narration and deliverable completeness. Disclose learning effects and
model/provider changes. Define first-pass technical success before the cohort as
completion of the first submitted job without a repair, retry or manual recovery;
retain transient and authored-error breakdowns. Successful encoding alone is not
the metric. With ten observations, p95 is a coarse tail indicator; publish the rows
and percentile method alongside the aggregate.

For projections, let N be episode count, B measured mean baseline routine tokens,
R measured mean reusable routine tokens, S shared setup tokens and F total
family/asset onboarding tokens for the selected cohort:

```text
baseline total = N × B
system total = S + F + N × R
fraction saved = 1 − system total / baseline total
break-even count = ceil((S + F) / (B − R)), only when B > R
```

Use totals/means for cohort costs and medians for the pilot's routine-effort target.
Model F against actual family coverage; it need not stay constant as N grows.
If B ≤ R, do not claim a recurring token advantage. Include generation, compute,
storage and human effort separately from tokens. The archive's 73.33% scenario is
illustrative arithmetic, not a forecast. No engineering target implies audience
growth, retention, revenue or platform eligibility.

Every QA dimension has its own pass/fail/not-reviewed/not-applicable state and
evidence method. The selected design's facts, mechanical relationships, sampled
images, continuous motion and listening require the appropriate evidence. Preserve
unresolved judgments instead of collapsing them into a green export badge.

## Verification and completion rules

Future code milestones follow [AGENTS.md](../AGENTS.md) and the
[verification guide](./verification.md):

1. Read the development log and current source before starting; record owner,
   branch, starting commit and the milestone's planned acceptance matrix.
2. During development, run relevant existing focused unit, integration/runtime and
   browser checks. Register meaningful new groups in local pnpm verification tiers.
   Small checkpoint commits do not require another full repository gate.
3. Before expensive verification, confirm pinned tools, isolated Vite optimizer and
   configuration caches, Python setup, browser startup and relevant imports. Keep
   caches isolated from an active owner checkout.
4. Each implementation milestone retains its required complete `pnpm check` gate.
   When milestone acceptance requires a full gate, complete focused regressions
   and implementation review first, then aim for one successful complete
   `pnpm check` on the final code checkpoint. Before starting, explain the concrete
   reason and expected cost. Scoped follow-up/PR repairs default to affected
   checks; run a full gate only for required milestone acceptance, an explicit
   user request or changes that invalidate broader verification evidence.
   Preserve required suites, pixel/timing thresholds, repeated exports and frozen
   baselines. Retest repairs appropriately; rerun the full gate when code changes
   invalidate its evidence. Never report an incomplete/nonzero gate as passed.
5. Keep performance measurement separate from competing correctness workloads.
   Benchmark the selected resource limits; do not redesign the test harness as
   incidental feature work or interrupt a valid running full gate.
6. Record failures and rejected approaches, exact commands, code/toolchain/profile
   identity, output hashes and limitations in a milestone results file. Use proposed
   paths `docs/mechanism-shorts-ms*-results.json` and isolated ignored result folders.
7. Update current capability docs, examples, this tracker and the development log
   after code changes. Complete portable lifecycle and independent review evidence
   before claiming the corresponding product acceptance gate passed.

Code completion, visual/creative acceptance and permission to publish are separate.
Routine repairs and command-only recovery should proceed within an authorized
implementation milestone; unresolved factual/creative decisions or changes to
established render policy receive a concrete evidence-backed decision request.

## Risks and decisions to resolve during implementation

| Risk or unresolved choice                                   | Resolution point and evidence                                                                                          |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Missing original E01 dependencies                           | MS0 inventory; recover authorized inputs or identify precisely which reconstruction check is blocked.                  |
| Ambiguous contact labels and conceptual dimensions          | MS0 factual/design mapping; keep measurement mode and contact face distinct.                                           |
| PBR/shadows too expensive under pinned software rendering   | MS1 representative-shot benchmark; optimize within scope or present a measured, separately versioned profile proposal. |
| Profile or camera changes invalidate too much work          | MS1 cache counters, MS2 dependency tests and MS4A workload mix.                                                        |
| Bridge occlusion cannot support a selected explanation      | Explicit bridge error or authored ordering; use accepted MS1N support, then MS4B only for further demonstrated needs.  |
| Label hysteresis conflicts with random-seek determinism     | MS2 deterministic timeline prepass or time-derived layout; forward/reverse/random equivalence tests.                   |
| Asset import or procedural parameters create false geometry | Strict supported subset, bounded geometry and independent assertions; factual provenance remains separate.             |
| Library generalization is driven by one object              | Three distinct families in MS2, ten episodes in MS3, and a broader 30-episode cohort.                                  |
| Token telemetry or creative review is unavailable           | Preserve null/not-reviewed; continue measurable work but do not claim the corresponding target passed.                 |
| Large-scale throughput hides authoring/review bottlenecks   | Report active creator time, new-asset/new-behavior work and critical-path wall time alongside render throughput.       |

## Source record

The original archive remains the customer evidence of record. Preserve its bytes;
future implementation should capture the dependency inventory and relevant source
identities in its own results rather than treating this host's absolute paths as a
portable project.

- Archive SHA-256:
  `3421233df90efff5bf658444b5743888e28e46e37bdb4859f937c79532f557f4`.
- Developer Brief / pasted text SHA-256:
  `7e8977a1f90dd2c3ae03db3fb634459723976fd708618e894b0864b776a55ab1`.
- v008 MP4 SHA-256:
  `ca8bf292cf4dc7f4c5ede598cc1c2e5908177cda12474bef98fb387a778039b1`.
- Requirements: archive `Developer Brief.md`, `backlog.csv`, `Scale Model.md`,
  `episode.example.json` and `episode.schema.json`.
- Evidence limits: `Evidence.md`, `evidence/QA-v008.md`, `evidence/checks-v008.json`,
  `evidence/Still-Shift-episode-notes.md`, `verification.json` and source receipts.
- Rendering reference: `evidence/original-source/`, v006/v008 MP4s and three timeline
  images. Original code was read as evidence, not executed or adopted as production.
- Planning verification: archive manifest identities and 11 inspected source hashes
  match; three supplied contact sheets inspected. No implementation, new episode
  rendering, full audiovisual review, paid generation or publication was performed.

**Implementation order:** MS0 → MS1 bridge → MS1N native 3D → MS2 → MS3, then
conditional explanation extensions and capacity stages under the tracker.

**Current next action (2026-10-10):** MS1 [PR #52](https://github.com/xxibcill/still-shift/pull/52)
is open. The separate `codex/mechanism-ms1n` branch carries exact MS1 `13b62b84`
from fresh `main`; the [native interface freeze](./mechanism-shorts-ms1n-design.md)
now gates the joint contract, evaluation, graph, WebGL and lifecycle implementation.
Prove independent mesh/graphic depth before full native E01. Human MS1 playback and
listening acceptance remain separately pending.
