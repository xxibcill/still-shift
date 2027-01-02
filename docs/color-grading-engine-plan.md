# Color grading engine: port and upgrade plan

Date: 2026-11-16; re-checked against `main` 894c9d32 on 2026-11-20 and
reconciled with `main` 258c64ae on 2026-12-02. Status (2026-12-02): **CGA,
CGA2 A0–A6 and CG0–CG8 are merged on `main`.** CGA is PR #70. CG0–CG2 are
PR #77 (d165aae1), CG3–CG5 PR #78 (c3553e60), CG6 PR #79 (a47fa6d0), CG7
PR #81 (3fd7b207) and CG8 PR #92 (069883a5). CGA2 (CGA on the grade engine)
is PRs #80, #82, #83, #87, #88 and #89, with the A3 review follow-ups in
PR #93 (258c64ae); solver 2 and Look 2 are the CLI defaults.
CG13a (midtone detail) merged as PR #111 (2026-12-24). CG10's skin and shot rules are
built as [CG10a](#cg10a--skin-and-shot-lint) (2026-12-24), without bounds until the owner's calibration. Reprioritized 2026-12-07: **the [Hana grading plan](#hana-grading-plan)
comes first**. It is CGT T1, T2 and T4, two owner reviews, then CGT T3, CG13
midtone detail and CG10 grade lint. The owner approved CGT on 2026-12-07;
T1–T5 and CG13a are merged; CG10a is built and in review. Owner reviews of the merged work are still open; see
[reconciliation](#reconciliation-with-main-2026-12-02). The owner's stated
minimum need was the [fast track (CGA)](#fast-track-the-minimum-need); CG0–CG15
are the long-range upgrade, re-scoped in
[re-check against `main`](#re-check-against-main-2026-11-20).
Sources audited: `~/Documents/guthib/chroma-node` at `b804dc0` (owner's separate
repository, with uncommitted roadmap edits) and this checkout at `e6eb7b06`. No
package source changed and nothing was rendered for this plan.

## Goal

Give Still Shift a grading engine whose operator set, color management and
measurement tools match what a colorist expects from a frontier grading
application, and make every part of it drivable by a person or an AI through
code, the CLI and (later) the lab. A grade is deterministic data: text-diffable,
animatable, versioned, measurable and renderable by the existing export path.

Two outcomes are measured separately:

1. **Operator parity.** The same CDL, LUT and color-space transform produce the
   same picture as a reference grading application within a stated ΔE tolerance
   (CG15).
2. **Authoring reach.** An AI or a person can look at numbers and pictures
   (scopes, probes, mattes), change a grade, and confirm the result by
   measurement without hand-tuned guesswork (CG3, CG10, CG11).

"Same as a frontier app" is bounded by the [exclusions](#out-of-scope). This plan
does not claim real-time playback, camera RAW decoding, Dolby Vision or
proprietary neural tools.

## Fast track: the minimum need

Owner requirement (2026-11-16): fix clips generated with Google Flow, which come
out flat and neutral, by automatically adjusting **exposure, contrast and
saturation**.

That need does not require most of this plan. Flow output is 8-bit SDR video, so
the corrections are valid in the existing display-referred pipeline, and the
engine already has `color.levels`, `color.curves`, `color.exposure` and
`color.hue-saturation` on video layers. What is missing is small:

1. measuring a clip (nothing reads a video's tonal and saturation statistics);
2. a solver that turns those measurements into effect parameters;
3. a one-command path from an MP4 to a corrected MP4;
4. a saturation control that does not over-push colors that are already strong.

[CGA](#cga--automatic-exposure-contrast-and-saturation-for-flat-sdr-clips) is
that slice. It needs no float grade stage, no color management, no chroma-node
port and none of the parity or license decisions. Its measurement code later
becomes the start of CG3 and its solver the start of CG10. Everything from CG0
on is optional and should be approved only if a real need appears.

### Evidence from the owner's clips (2026-11-16)

Twelve raw Flow clips and the owner's own grade of them were measured (footage
stays local and is not committed). Each of the grade's eleven shots was matched
to its raw clip pixel-for-pixel; one raw clip is unused in the grade.

- **Flow sources are rejected today.** They are 1080×1920, 24 fps, 72 frames,
  H.264 `yuv420p`, tagged BT.709 primaries, sRGB transfer, **`smpte170m`
  matrix**, limited range. The media contract accepts only a `bt709` or `gbr`
  matrix, so the probe fails with `comp-media-color`. They are tagged, not
  untagged; the fix is correct BT.601-matrix decoding, not an assumption flag.
- **The owner's grade is one fixed color transform, identical on every clip.**
  A single 3×3 matrix plus offset reproduces it with an RMS error of 1.5 of 255
  code values. Fitted on ten clips and tested on the held-out one, the error is
  1.3–1.8 RMS and at most 5.5 at the 99th percentile.
- **What the grade does**, as a saturation gain followed by per-channel gains
  (RMS 1.8): saturation about ×1.48; red ×0.934, green ×0.942, blue ×1.012, which
  is a cooler white balance; overall luma about −5%; **no contrast change** (no
  curve, black offset under 0.01).
- **The footage is high-key and consistent.** Median luma is 0.71–0.73 on every
  raw clip and the grade keeps it near 0.69. A solver that pulls exposure toward
  mid-gray or stretches black and white points would damage these clips.
- **Applied to the unused clip**, the fitted transform renders with a 0.99 RMS
  difference from the numeric prediction (FFmpeg stopgap, local only).

Consequences for CGA: the fastest route to the owner's result is **learning a
look from a before/after pair and applying it**, with adaptive correction as a
second, conservative mode; white balance must be one of the corrections; and
source support for the BT.601 matrix is a prerequisite. Software agreement with
the reference is not visual acceptance.

## What the audit found

### chroma-node: what is worth porting

chroma-node is an Electron learning app (about 28,500 lines). The grading core is
`src/shared/colorEngine.ts` (4,364 lines) with no Electron, DOM or Node imports.

| Area                   | Source                                                                    | Verdict                                                          |
| ---------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Grade data model       | `ColorNode`, `PrimaryCorrection`, `HslQualifier`, `PowerWindow`, ranges   | Port as the starting contract                                    |
| `.cube` parsing        | `parseCubeLut`, `parseTechnicalLut`, technical LUT validation             | Port with tests                                                  |
| LUT interpolation      | trilinear and tetrahedral CPU                                             | Port; GPU version is new work                                    |
| Primaries and matrices | `buildRgbToXyzMatrix`, `buildPrimariesConversionMatrix`                   | Port after checking against published matrices                   |
| Transfer functions     | sRGB, BT.1886, PQ, HLG, Apple Log                                         | Port after reference validation; Apple Log is marked provisional |
| Scope analysis         | `scopeAnalysis.ts` (947 lines): waveform, parades, vectorscope, CIE, etc. | Port; pure functions over RGBA frames                            |
| Frame analysis         | `aiGrading.ts`: `analyzeFrame`, auto balance, `matchToReference`          | Port the statistics; rebuild the solvers (CG10)                  |
| Translation tracker    | `templateTracker.ts` (172 lines)                                          | Port as the first tracker (CG12)                                 |
| FFmpeg color tagging   | `buildFFmpegColorArgs`, `detectColorSpaceFromFfprobe`                     | Reuse the mapping tables                                         |

### chroma-node: what is not at the target level

These are stated plainly so the port does not inherit them as if they were done.

- **Display-referred and clamped.** `applyPrimaryCorrection`, `applyCurves` and
  `applyLut` each clamp to 0–1. Highlights clipped by one node cannot be recovered
  by the next. Frontier grading is unclamped floating point.
- **Declared but not evaluated.** `hueShift`, `colorBoost`, `midtoneDetail`,
  `shadowAmount`, `highlightAmount` and the five hue/saturation curves
  (`hueVsHue`, `hueVsSaturation`, `hueVsLuminance`, `luminanceVsSaturation`,
  `saturationVsSaturation`) exist in the schema and sanitizers only.
- **Preview and export disagree on LUTs.** The generated fragment shader has no
  LUT sampling; only the CPU export path applies node LUTs.
- **Curves are piecewise linear**, and the master curve scales by the RGB average.
- **Camera log profiles are placeholders.** Every profile except Apple Log maps to
  one generic `log25` transfer. The project's own status calls the managed paths
  "provisional until authoritative reference validation".
- **OCIO is a stub** (an environment-variable check; no transforms).
- **Three serial nodes only.** No parallel, layer or key mixing.
- **White balance is a per-channel RGB scale**, not chromatic adaptation.
- **Tracking is translation-only.**

### chroma-node: what stays behind

The Electron shell, IPC, React app shell, its FFmpeg export pipeline, project
file format, licensing, telemetry, entitlement, update, support and review
stores, the natural-language keyword parser and cloud-AI settings, and
`.github/workflows/ci.yml` (GitHub Actions are prohibited here).

### Still Shift: what already exists

- Video and PNG-sequence layers accept `effects`, `masks` (animated bezier paths
  with feather, expansion and opacity) and `trackMatte`; adjustment layers and
  precomps exist. Power windows therefore need no new mask engine.
- Registered effects with a GPU callback and an optional Canvas reference;
  animated scalars, colors, points and 2–16 point curves; drivers and
  expressions; versioned effect identity in export metadata.
- Ten `color.*` effects (levels, curves, exposure, hue-saturation, tint and
  others), all evaluated on encoded sRGB bytes with exact Canvas/WebGL parity.
  CGA added three more (`color.matrix`, `color.white-balance`,
  `color.vibrance`), so there are thirteen as of 2026-11-20. _Correction
  (CG0, 2026-11-20):_ only the three CGA effects are byte-exact between
  backends; the original ten meet the CE6 near tier (at most one code value),
  and 21 of the 273 CG0 renders differ by one.
- The WebGL2 device already allocates `RGBA32F` targets behind
  `EXT_color_buffer_float` for blur sums.

### Still Shift: what blocks frontier-level grading today

| Limit                                                           | Where                                            | Consequence                                            |
| --------------------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------ |
| Surfaces are premultiplied sRGB `RGBA8`; effects round to bytes | `render/webgl-device.ts`, effect plugin contract | Stacked corrections band and clip                      |
| Media is SDR BT.709 only, decoded to an RGBA8 PNG cache         | `composition/media.ts`, `composition-media*.ts`  | No log, 10-bit, wide-gamut or HDR sources              |
| No working color space or input/output transforms               | composition contract                             | No scene-referred grading; LUTs have no declared space |
| Effect parameters are scalar, color, point and curve only       | `effect-definition.ts`                           | No LUT assets, node graphs or per-effect keys          |
| No color-keyed selection                                        | —                                                | No qualifier                                           |
| No scopes or pixel probes; grade state is not measurable        | CLI                                              | An AI cannot see what it changed                       |
| ~~`comp lint --pixels` fails on native-video compositions~~     | Fixed by ET2 (PR #62); CG0 records it passing    | No longer blocks grade lint on video                   |
| Output profiles are 8-bit BT.709 except ProRes 4444             | `composition-output*.ts`                         | No 10-bit delivery for graded log footage              |

## Design decisions proposed

These are recommendations to confirm at CG1, each with a fallback.

1. **Port the engine, not the application.** New pure package
   `@still-shift/color-science` (`packages/color-science`): transfer functions,
   primaries, LUT parsing and interpolation, grade operators as a float64
   reference, scope analysis. No DOM, Node or renderer imports.
   `scene-contract` owns schemas, `renderer-core` owns GPU kernels,
   `animation-engine` owns decode, the CLI owns commands. _Fallback:_ folders
   inside the existing packages if `pnpm check:boundaries` makes a new package
   costly.
2. **A float grade stage beside the 8-bit pipeline.** A run of `grade.*`
   operations on a layer is evaluated unclamped in a floating-point surface chain
   in a declared working space and quantized once on exit, with an optional
   deterministic dither. Existing `color.*` effects and every existing baseline
   stay byte-identical.
3. **A different parity rule for the float stage.** Existing color effects prove
   backend parity between Canvas and WebGL: byte-exact for the three CGA
   effects, within one code value for the original ten (measured in CG0). Float `pow` and `log` are not
   bit-identical across GPUs. Proposal: the float64 reference in
   `color-science` is authoritative; the GPU must match it within one 8-bit code
   value (or the equivalent at higher depth) on the fixture set, and repeated
   renders on one machine and toolchain must be byte-identical. Separable
   per-channel operations are baked into CPU-computed 1D tables where that buys
   exactness. **Needs owner approval; it relaxes an existing rule for new effects
   only.**
4. **Atomic effects first, node graph on the same kernels.** `grade.primary`,
   `grade.curves`, `grade.lut` and others ship as ordinary registered effects
   (CG2–CG6). The node graph (CG9) is one `grade-1` document attached through a
   single effect, compiled to fused passes. It needs structured, path-addressable
   effect parameters (`effects[look].nodes[skin].primary.gain`); CG1 proves that
   extension against drivers, expressions and lint. _Fallback:_ lower the graph to
   atomic effects and adjustment layers in the builder, as `intent-lowering.ts`
   already does for other intents.
5. **Windows reuse layer masks and shape paths.** Ellipse, rectangle and
   gradient are conveniences that produce the same mask data.
6. **Opt-in color management.** The default working space is "legacy
   display-referred sRGB", which is today's behavior. Scene-referred projects opt
   in per composition.
7. **Camera and ACES transforms come from published specifications**, each with a
   recorded provenance entry and reference vectors. No transform ships as
   "supported" on a placeholder curve.
8. **Neutral naming.** The API uses `window`, `key`, `look`, `object matte`. A
   third-party product is named only as a comparison reference in CG15.

## Rules for every milestone

- Start from `main` on a `codex/` branch and target the PR at `main`
  ([AGENTS.md](../AGENTS.md)). Never on `production`. Follow the
  [composition contribution rules](./composition-contributing.md).
- Use the pinned toolchain (`pnpm toolchain:check`). GitHub Actions are
  prohibited; verify locally ([verification tiers](./verification.md)).
- Each milestone starts with failing fixtures and ends with them passing. Retain
  failed runs and reruns in the milestone record.
- Existing outputs do not change silently. Any intended pixel or validation
  change is versioned, opt-in, or listed with its affected baselines.
- Every operator has a float64 reference, a GPU kernel, a neutral-identity test
  and numeric reference vectors. Ported chroma-node code arrives with its tests;
  untested ported code is treated as new code. For an exact-parity operator
  (integer or byte-table kernel, as the CGA effects), the integer reference that
  both backends match byte for byte is the reference vector, and the float64
  design formula is the float64 reference: tests hold the integer path within
  one code value of it.
- Record the chroma-node source commit for each ported file. chroma-node has no
  license file; ported code enters this repository under GPL-3.0 by its owner's
  decision (see [owner decisions](#owner-decisions)).
- LUTs and footage are user-supplied assets pinned by SHA-256. Do not commit
  third-party LUTs or footage without a recorded license.
- Software checks are not visual acceptance. Human review is recorded separately
  and never inferred from scopes, lint or an AI score.
- Close each milestone with a dated [dev-log](./dev-log.md) entry and a results
  JSON beside this plan. Regenerate the composition reference and skills with
  `pnpm schema:generate` when the contract changes.

## Milestone tracker

| ID   | Milestone                                               | Depends on                     | Estimate (active days) | Status                                              | Hana priority      |
| ---- | ------------------------------------------------------- | ------------------------------ | ---------------------- | --------------------------------------------------- | ------------------ |
| CGA  | Auto exposure, contrast, saturation, white balance      | owner: review                  | 5–8                    | Merged (PR #70)                                     | —                  |
| CGA2 | [CGA on the grade engine](./color-grading-cga2-plan.md) | CG2–CG6, owner: approval       | 10–16 (12–19 with A5)  | Merged (A0–A6)                                      | 1 (A6 review)      |
| CGT  | Product targets and subject selection for graded Reels  | CG3, CG6, owner: approval      | 9–15 (14–24 with T5)   | Merged (T1–T5)                                      | 1–2 (by slice)     |
| CG0  | Fixtures, reference vectors and baseline                | owner: approval (given)        | 2–3                    | Merged (PR #77)                                     | —                  |
| CG1  | Color-science core and contract design                  | CG0, owner: decided 2026-11-20 | 4–6                    | Merged (PR #77)                                     | —                  |
| CG2  | Float grade stage and primary corrections               | CG1                            | 5–8 (WB, mixer seeded) | Merged (PR #77)                                     | —                  |
| CG3  | Scopes, probes and machine-readable measurement         | CG1 (ET2 merged)               | 3–5 (stats seeded)     | Merged (PR #78)                                     | —                  |
| CG4  | Curves and tonal-range tools                            | CG2                            | 4–6                    | Merged (PR #78)                                     | —                  |
| CG5  | LUT and CDL interchange                                 | CG2                            | 3–5                    | Merged (PR #78)                                     | —                  |
| CG6  | Keys: qualifiers, windows and matte finesse             | CG2, CG3                       | 6–9                    | Merged (PR #79)                                     | —                  |
| CG7  | Scene-referred input and working space                  | CG2, owner: decided 2026-11-23 | 6–10 (BT.601 done)     | Merged (PR #81)                                     | —                  |
| CG8  | Output transforms and 10-bit delivery                   | CG7                            | 5–8                    | Merged (PR #92)                                     | Not for Hana       |
| CG9  | Node graph and reusable looks                           | CG4–CG6                        | 6–10                   | Proposed                                            | Later              |
| CG10 | Grade lint and solvers                                  | CG3, CG6                       | 4–6 (solvers seeded)   | Skin and shot rules built, no bounds; rest proposed | 2 (lint rules)     |
| CG11 | AI and code authoring surface                           | CG9, CG10                      | 4–7                    | Proposed                                            | Later              |
| CG12 | Tracking and object mattes                              | CG6                            | 5–8                    | Proposed                                            | Later              |
| CG13 | Texture and finishing operations                        | CG6                            | 4–7                    | Midtone detail merged; rest proposed                | 2 (midtone detail) |
| CG14 | Lab grading workspace                                   | CG3, CG9, owner: scope         | 8–15                   | Proposed                                            | Later              |
| CG15 | Parity proof and acceptance on authorized footage       | CG8, CG9, owner: footage       | 3–5                    | Proposed                                            | Not for Hana       |

CGA stands alone at about 5–8 active days. CG0–CG15 total about 75–122 active days. Estimates are planning ranges, not deadlines;
re-estimate at entry against the then-current code. "Merged" means the code
is on `main` with its software checks recorded. It does not mean owner visual
acceptance, which is open for CGA2 and CG8 (see
[reconciliation](#reconciliation-with-main-2026-12-02)).

Recommended order: CGA first, then stop and review. If the upgrade continues: CG0 → CG1 → CG2 → CG3 → CG4 → CG5 → CG6 → CG7 → CG8 → CG9 →
CG10 → CG11 → CG15, with CG12–CG14 scheduled by need. CG3 can run in parallel
with CG2; CG4 and CG5 can run in parallel after CG2.

Revised on 2026-12-02, reprioritized 2026-12-07: the
[Hana grading plan](#hana-grading-plan) comes first, then CG9 → CG11, with
CG12, CG14 and CG15 by need. The first graded Reels showed that the remaining
limits on the owner's footage are selection and targets, which CG9–CG11 do
not address. CGT delivers parts of CG10 and CG12, so those two start from it.
The **Hana priority** column above says what each milestone is worth for
Hana's Reels: 1 matters a lot, 2 helps but is not urgent, "Later" and "Not
for Hana" are scheduled by other needs, and "—" is merged with nothing left
for Hana.

Useful stopping points:

- **After CGA:** flat SDR clips are corrected automatically with one command.
  This meets the stated minimum need.
- **After CG2:** SDR video can be graded with unclamped primaries from code.
- **After CG3:** an AI can measure what a grade did.
- **After CG6:** secondary corrections (selected colors and regions) work.
- **After CG8:** log and 10-bit footage is graded scene-referred and delivered
  at 10 bits. As built, 10-bit delivery holds only for one full-frame clip
  with pointwise grades.
- **After CGT:** a product can be held to a measured colour target, and a
  grade can treat skin, product and room separately.
- **After CG11:** the complete code and AI workflow.

## Hana grading plan

Set by the owner on 2026-12-07. Hana's Reels are the owner's production
footage: six 3-second Google Flow clips per Reel, 8-bit SDR, graded with the
house look, where a product must stay near its listing colour and Hana's skin
must stay consistent from Reel to Reel. This section ranks the remaining work
by what it does for those Reels. CGT was approved on 2026-12-07
([decision 10](#owner-decisions)). T1 merged as PR #96 (see its checks).
T2 fails as written and was recorded as a pass by the owner on 2026-12-08
([verdict](#t2--subject-matte-test-through-the-existing-matte-slot)). The skin-edge flicker
evidence of [decision 15(b)](#owner-decisions) is recorded and passes by its written rule
([T4](#t4--match-shots-to-a-hero-shot)); T4, with skin matching, is merged (PR #105), and [T5](#t5--segmentation-worker-conditional)
merged as PR #109 (2026-12-24). T3 merged as PR #110 (2026-12-24).

**Priority 1: matters a lot**

| Order | Item                                                                            | Estimate (active days) | Why it matters for Hana                                                                                                                                                                                            |
| ----- | ------------------------------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1     | [CGT T1](#t1--measurement-comp-probe-on-video-and-a-product-colour-report)      | 2–3                    | Fixes `comp probe` on video and builds the product-colour report. It replaces the measuring script rewritten by hand for every video, and every later step is judged with it.                                      |
| 2     | [CGT T2](#t2--subject-matte-test-through-the-existing-matte-slot)               | 2–3                    | The only route to holding a product that shares the room's colour (LST121's cream trousers and wall). It also stops the skin key selecting other skin-hued things (LST066). A fail ends T5 and T4's skin matching. |
| 3     | [CGT T4](#t4--match-shots-to-a-hero-shot)                                       | 3–5                    | Keeps a studio shot from sitting apart from the room shots. Once mattes pass T2, it matches Hana's skin to her reference, so she looks the same in every Reel.                                                     |
| —     | Owner: calibrate the product-colour tolerance ([decision 11](#owner-decisions)) | —                      | **Done 2026-12-08:** `addedDistance` pass ≤ 1.6, fail > 1.9 (see decision 11). The a\* (peach) range is still open.                                                                                                |
| —     | Owner: visual review of the CGA2 A6 default ([decision 14](#owner-decisions))   | —                      | **Done 2026-12-09:** Solver 2 stays the default. It beat the original on all 12 A6 clips and won the most clips in a blind four-way review. The 0.9 knee got no preference either way (see decision 14).           |

Conditional on a T2 pass: [CGT T5](#t5--segmentation-worker-conditional), the
segmentation worker (5–9 days), so mattes are made inside the engine.

**Priority 2: helps, not urgent**

| Item                                                                       | Estimate (active days)               | Why it matters for Hana                                                                                                              |
| -------------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| [CGT T3](#t3--perceptual-chroma-operator)                                  | 2–4                                  | Stops the colour boost shifting hue, so the house look's "cream hold" patch matters less. It does not protect the product by itself. |
| [CG13](#cg13--texture-and-finishing-operations) midtone detail only        | Not estimated separately (CG13: 4–7) | Pleats and fabric texture reading at phone size.                                                                                     |
| [CG10](#cg10--grade-lint-and-solvers) grade lint, skin and shot rules only | Not estimated separately (CG10: 4–6) | Skin-tone deviation and shot-to-shot mismatch as automatic checks. CGT already covers the parts Hana needs most.                     |

**Order:** T1 first. T2 next, with T3 beside it if there is capacity. T4's
overall-tone matching can start after T1; its skin matching waits for a T2
pass. The two owner calls can happen at any time; the tolerance is needed
before T1 can give a verdict. Priority 2 follows priority 1. Priority 1 is
about 7–11 active days, or 12–20 with T5.

**Not for Hana:** CG8's open items and CG15 (10-bit log footage; Flow clips are
8-bit), the CG9 node graph and CG14 lab workspace (conveniences; the house
look already works), CG11 (agents already drive the CLI), the CG12 tracker
(3-second shots, and mattes cover the need), and the float compositor and HDR
(they help only high-bit or HDR sources).

---

## Re-check against `main` (2026-11-20)

CGA and the composition colour-accuracy decision (D-colour, PR #72) landed on
`main` after this plan was written. They deliver parts of later milestones. Those
parts are folded in below, not rebuilt; each later milestone starts from them.

| Delivered on `main`                                                                                                                                                         | Was planned in | Now                                                                                                                                                                                                                                              |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| BT.601 (`smpte170m`) SDR sources decode with BT.601 coefficients (CGA)                                                                                                      | CG7            | Done. CG7 extends the color contract from this matrix list; it does not re-add BT.601.                                                                                                                                                           |
| BT.709-tagged SDR video is display-equivalent to sRGB on decode (`composition-media-decoder-3`) and export (`composition-output-2`) (D-colour)                              | CG7, CG8       | The legacy working space keeps this rule. The CGA finding "`comp render` tags sRGB pixels BT.709, so a re-imported render is ~5% brighter" is resolved by it; CG0 records the round trip. Scene-referred modes (CG7) define the OETF explicitly. |
| `color.matrix` (3×3 + offset, strength), exact 8-bit parity                                                                                                                 | CG2 (mixer)    | Stays as the 8-bit effect. CG2's `grade.rgb-mixer` is its float-stage counterpart and must equal it within the parity bound on in-range values.                                                                                                  |
| `color.white-balance` (temperature/tint as linear-light channel gains), exact 8-bit parity                                                                                  | CG2            | Stays. CG2 adds chromatic adaptation in the float stage as a new operator; it does not change this effect. The two are compared on the CG0 chart and the difference recorded.                                                                    |
| `color.vibrance` (saturation-aware, skin-protecting), exact 8-bit parity                                                                                                    | CG2 (boost)    | Stays. `grade.primary` color boost is the float counterpart.                                                                                                                                                                                     |
| `comp color-stats`: media-path luma percentiles, black/white points, clipped and crushed fractions, saturation distribution, neutral cast, per clip                         | CG3            | The start of `comp scopes` statistics. CG3 adds regions, frame ranges, scopes, probes and a schema, and keeps `color-stats` output stable (or versions it).                                                                                      |
| `comp auto-color` (staged white balance → exposure → contrast → saturation solver) and `comp look fit\|apply` (match a before/after pair with one 3×3 + offset; look files) | CG10, CG9      | CG10 extends these solvers to the float operators (CDL recovery, neutral region, chart match) and reuses their residual reports. CGA look files are migrated, not replaced, when CG9 defines looks.                                              |
| ET2: `comp lint --pixels` measures native-video compositions (PR #62)                                                                                                       | CG3/CG10 dep.  | No longer a dependency. CG0 records it passing on a CG0 clip.                                                                                                                                                                                    |

CG0 found one more (2026-11-20): `comp render` already has 10-bit containers
(`hevc10`, `prores422hq`, `png16`, from CE15), but they carry the renderer's
8-bit pixels (a 256-code ramp exported as `hevc10` keeps 256 levels). CG8's
"10-bit delivery profiles" is therefore high-bit pixels into the existing
profiles plus correct tags, not new profiles.

Estimates in the tracker are revised for CG2, CG3, CG7 and CG10 accordingly.
Owner decisions 2 and 3 (license and parity rule) are still needed before CG1
code; CG0 needs neither.

## Reconciliation with `main` (2026-12-02)

Checked against `main` 258c64ae. No package source changed and nothing was
rendered for this reconciliation. The tracker and the status line above had
stopped at CGA2 A3 and "CG8 in progress".

**Merged since the last status (2026-11-24)**

| Work                                                                                                                                               | PR  | Merge commit |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | --- | ------------ |
| CGA2 A4: optional highlight protection, Bradford white balance, luma-only contrast, zone exposure, neutral from a region                           | #87 | f30e352f     |
| CGA2 A5: per-shot correction (`--per-shot true`) with cut and neutral-drift guards                                                                 | #88 | 87fb49be     |
| CGA2 A6: solver 2 and Look 2 are the defaults of `comp auto-color`, `comp look fit` and `comp look apply`; `--engine legacy` selects the old path  | #89 | 3852ba5b     |
| CG8: ACES 2.0 SDR output transform, ACES 1.3 gamut compression, the direct high-bit path, `comp-output-precision`, preview-only `--view` transform | #92 | 069883a5     |
| CGA2 A3 review follow-ups                                                                                                                          | #93 | 258c64ae     |

**What the merged work changes in later milestones**

| Delivered on `main`                                                                                                                                                                                                            | Affects   | Now                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Look 2 files (`still-shift-look-2`, an ordered `grade.*` list) and `comp look export --cube\|--cdl` (A3)                                                                                                                       | CG9       | Look 2 is the shipped look format. CG9 extends or migrates it; it does not define a second one.                                                                                                                                                                                                                                                                                                     |
| CG1 decisions § 3: the builder lowers a `grade-1` graph to stacked atomic effects and adjustment layers; a nested parameter type is revisited only if lowering cannot express a needed graph                                   | CG9       | CG9's scope predates that decision. Rewrite it at CG9 entry, before any code, to say what is lowered and what, if anything, needs a nested type.                                                                                                                                                                                                                                                    |
| The direct high-bit path takes one full-frame clip whose enabled effects are all pointwise `grade.*` (CG8 decisions § 4). A key with a window, a matte, a gradient or matte finesse ends the pointwise run (`takeSourceStage`) | CG9, CGT  | CG9 must say which lowered graphs stay eligible. Every matte-keyed grade in CGT renders on the 8-bit path. The CG8 record states that the direct path does not visibly reduce banding on an 8-bit source, so this costs the owner's Flow clips nothing.                                                                                                                                             |
| Float compositor deferred by the owner (CG8 decisions)                                                                                                                                                                         | —         | Listed under [conditional future work](#conditional-future-work).                                                                                                                                                                                                                                                                                                                                   |
| Per-shot solve with held keys; guards on the median-luma jump at a cut and on neutral chroma drift (A5). `--neutral-region` (A4)                                                                                               | CG10, CGT | These seed CG10's shot-to-shot mismatch and neutral-drift rules and its neutral-region solver. Each shot is solved on its own; no shot is matched to another. CGT T4 adds matching.                                                                                                                                                                                                                 |
| Skin protection is a pointwise `grade.key` with an HSL hue qualifier only (CGA2 decision 3)                                                                                                                                    | CGT       | It protects by hue, so beige and cream near the skin hue are protected too (recorded in the CGA2 plan). Separating skin from a product of the same hue needs a matte: CGT T2.                                                                                                                                                                                                                       |
| `grade.key` takes an external matte from a layer slot, in alpha or luma mode, including a matte sequence (CG6)                                                                                                                 | CG12, CGT | The consumer side of CG12's "object mattes arrive as external matte sequences" exists. Nothing in the repository makes a matte. CG12 keeps the tracker; T5 is CG12's conditional segmentation worker. CGT T2 held the product through a luma track matte: a 1.0.0 key's offset (F1+'s skin key, 0.4) leaks through a bound matte. Since `grade.key` 1.1.0, `offsetMode` 1 holds it (CG6 follow-up). |
| OKLab conversion in `@still-shift/color-science`, used by the sampled 3D key (CG6) and by `comp probe` output (CG3)                                                                                                            | CGT       | No grade operator works in a perceptual space. `grade.primary` saturation mixes about Rec.709 luma on encoded values, and its colour boost weights by (max − min) / max. CGT T3 adds a perceptual chroma operator.                                                                                                                                                                                  |
| `comp probe` with qualifier and sampled-key suggestions (CG3, CG6)                                                                                                                                                             | CGT       | Reported from an owner production session on 258c64ae: `comp probe --for-key` on a video layer fails with `comp-media-not-ready`. Not reproduced in this repository. CGT T1 reproduces it first.                                                                                                                                                                                                    |

**Open items carried from merged milestones** (none blocks CGT)

- CG8, missed check: "more than 256 distinct levels" cannot occur on the CG0
  S-Log3 ramp, which has 124 source codes. The owner decides whether to
  revise the criterion or add a finer ramp
  ([CG8 results](./color-grading-cg8-results.json), `misses`).
- CG8: whether `pnpm release:check` adds an installed high-bit export.
- CG8: owner visual review of ACES 2.0 on authorized log footage (needs
  owner decision 7).
- CGA2 A6: owner visual review of the default switch, including the 0.9
  highlight knee. The review sheets exist; acceptance is not recorded.
- [CG8 results](./color-grading-cg8-results.json) still reads
  `"status": "in progress"`. The record is left as written at merge; this
  plan is the status of record.

**Evidence from the first graded Reels (owner production sessions, 2026-12-02)**

The records are in the owner's production notes, outside this repository.
The numbers below are quoted from them and were not re-measured here. They
come from one six-shot Reel of cream trousers (LST121) graded with the house
look on 258c64ae, and one earlier Reel (LST066).

- The cream trousers and a warm wall measured the same colour, so no colour
  qualifier could protect the product. The product key was left out.
- On LST066 the skin key also selected a beret and the floor.
- The house look added b\* +1.9 to +2.8 to the trousers on every room shot.
  The automatic per-shot grade left them closer to the listing; the
  production record describes that grade as pale.
- The trousers' a\*/b\* distance to the listing photo was 4.3–6.3 on the
  ungraded room shots and 2.3 on the one neutral studio shot. About 2–4 units
  of the room distance is therefore the room's light, not the product.
- The listing colour was recorded twice from the same photo, 1.1 apart.
- The house look's skin key uses matte finesse (denoise and blur), so that
  grade renders on the 8-bit path.
- Product colour was measured with a script rewritten by hand for each video.

These findings set CGT's order: measurement first, then selection, then
operators and matching. They also remove two candidates. A high-bit path for
keyed grades is not planned, for the reason in the table above; if a smooth
pale area bands, dither at the 8-bit exit is the fix to test. More
automatic-solve options are not planned either: the automatic grade was not
the limit on this footage.

## CGA — Automatic exposure, contrast, saturation and white balance for flat SDR clips

**Why:** this is the owner's minimum requirement, and it is reachable on the
existing 8-bit pipeline.

**Scope**

- **Measure.** Sample frames across the clip through the engine's own media
  preparation, so the statistics describe the pixels the renderer will see.
  Compute luma percentiles and mean, tonal spread, clipped and crushed fractions,
  and the saturation distribution. Emit a deterministic JSON report.
- **Solve.** Three corrections, each with limits and a `strength` from 0 to 1:
  - exposure: place the midtones at a target level;
  - contrast: set black and white points from robust percentiles, then add a
    bounded S-curve when the tonal spread is still narrow;
  - saturation: raise the average toward a target while protecting pixels that
    are already saturated and skin-tone hues.
- **Apply.** The result is ordinary, editable effect parameters on the video
  layer (`color.levels`, `color.curves` and one new effect, `color.vibrance`,
  built in the existing exact-parity framework). No opaque result.
- **One static correction per clip** by default, so the picture cannot flicker.
  Per-shot correction with cut detection is a follow-up.
- **One command.** `comp auto-color --input clip.mp4 --output fixed.mp4` probes
  the source, builds the composition, keeps the source audio, renders, and writes
  the before/after report. `--strength`, `--exposure`, `--contrast` and
  `--saturation` switch or scale each correction; `--write-composition` saves the
  editable program instead of rendering. A folder of clips runs through the
  existing batch path. _As built: folders run clip by clip in the command
  itself (see the implementation notes)._
- **Guards.** Near-identity on clips that are already well balanced; a clipping
  budget; a limit on stretch so 8-bit sources do not band visibly; clear
  diagnostics for sources the media contract rejects.
- **Source support (prerequisite).** Accept the `smpte170m` matrix on SDR
  sources and convert with the BT.601 coefficients, so Flow clips pass the probe
  without transcoding. Rotated and variable-frame-rate files keep their existing
  diagnostics.
- **Look from an example (build first).** `comp look fit --before raw.mp4
--after graded.mp4` aligns the pair, fits one color transform and writes a
  reusable look file with its residuals. `comp look apply` (and
  `comp auto-color --look file`) applies it through a new exact-parity
  `color.matrix` effect, with a 0–1 strength. This reproduces the owner's
  measured grade.
- **White balance (owner requirement, 2026-11-16).** Temperature (blue–amber)
  and tint (green–magenta) controls in a new `color.white-balance` effect, plus
  automatic neutral estimation. It is the largest part of the owner's measured
  grade, so the adaptive solver and fitted looks both set it.
- **Conservative adaptive mode.** The solver preserves a scene's key (it does not
  pull high-key footage toward mid-gray) and defaults to small moves; a look
  file can supply its targets.

**Not in CGA:** creative looks (warm, teal-orange, film-style), per-shot or
animated correction, secondary corrections, LUTs. Look presets are the natural
next small slice if neutral-but-correct is still too plain.

**Added beyond this scope (recorded after review, PR #70 B1).** Built while
measuring and tuning with the owner, kept as accepted additions:
`comp color-stats` (the statistics report on its own), `--adaptive` and
`--adaptive-strength` (adaptive corrections on top of a look), `--frames`
(sample count), `--backend` (Canvas or WebGL render), `--pairs-per-shot` and
`--after-interpretation` (look fitting controls), and
`scripts/color/cga-owner-evaluation.ts` (local owner sheets and measurements,
writing only to git-ignored `dist/`).

**Checks** (2026-11-16, `codex/cga-auto-color`; numbers in
[CGA results](./color-grading-cga-results.json); RMS is of 255)

- [ ] **Partly met.** Synthetic fixture: a reference clip with a known exposure
      shift, contrast compression and desaturation applied is restored within
      stated residuals. Met for exposure 24.4 → 2.4 (bound 3), contrast
      14.4 → 1.8 (bound 2.5) and white balance 5.7 → 0.7 (bound 1). **Not met
      for desaturation:** it is lifted to the solver's targets (median
      saturation 0.125 → 0.172, reference 0.30; RMS 16.8 → 13.7), not restored
      to the reference, by design (conservative targets). Its test bound
      (≤ 0.85 × the degraded RMS) was set from this result and only guards
      against regression; it is not a stated restoration residual.
- [x] A well-balanced fixture changes by less than a stated threshold (no effect
      is applied: exact identity). The threshold (0, identity) was stated when
      the result was recorded; the first plan left it open.
- [x] The same input gives a byte-identical report and parameters on rerun.
- [ ] **Partly met.** Parameters are constant over the clip (met); measured
      frame-to-frame luma continuity equals the source's. The criterion was
      reworded to "within codec noise" when the results were recorded: a static
      correction scales frame-to-frame differences by its tonal slope, so exact
      equality is not expected. Synthetic: |Δ| < 0.01 (the test's bound, set
      then). Owner clips: 0.0004–0.0025 before and after, up to about 1.6× the
      source's (e.g. 0.000843 → 0.001317), with no bound stated.
- [x] After correction, clipped and crushed fractions stay within the budget
      (≤ 0.3% added on the fixtures: the solver scales every correction, tone
      included, until it fits, and records a decision when four rounds are not
      enough) and the gradient fixture stays within the banding bound (no step
      over 2 codes; stretch ≤ 1.3).
- [x] `color.vibrance` has exact Canvas/WebGL parity and a neutral identity.
- [ ] **Partly met.** Output frame count, duration and audio match the source.
      Met for frames, picture duration and audio content (72/72 frames, 3.0 s,
      audio correlation ≥ 0.9987 on the 11 owner clips with sound). Not met for
      the audio track length: 3.00 s against the source's 2.98 s, because the
      export's audio master spans the picture and pads the last 20 ms with
      silence. Trimming the audio stream to the source length is an export
      change outside CGA.
- [ ] **Partly met.** A `smpte170m`-tagged source decodes to the same RGB as a
      reference BT.601 conversion within one code value. Met on the 4:4:4
      fixture (max 1; BT.709 coefficients would be 19 off). Not met on the
      owner's 4:2:0 clip: 99.5% of values are within one, p99 1, max 6 at chroma
      edges, because the reference and FFmpeg upsample chroma differently. The
      matrix is right; a 4:2:0 bound (for example p99 ≤ 1) would have to be
      stated before this can be ticked. Rotated and variable-rate sources
      produce the documented diagnostic (met).
- [ ] **Partly met.** A look fitted from the owner's pair, applied to each raw
      clip, matches the owner's grade within the measured bound (about 2 RMS of 255) on held-out clips: held-out 4×4 block means 1.82 (max 2.24), per pixel
      2.30 (max 2.69, above 2: the edit is softer and re-encoded). `color.matrix`
      has exact Canvas/WebGL parity.
- [x] The adaptive mode changes the owner's high-key clips' median luma by less
      than a stated limit (limit 0.02; largest 0.0107 on 12 clips with the first
      defaults, 0.0122 after the visibility retune; final defaults below). The
      0.02 limit was chosen when the first results were recorded; the first plan
      left it open.
- [x] At least five owner-supplied Flow clips: before/after statistics and
      contact sheets recorded (12 clips, local). Owner review is pending and is
      the only visual acceptance.
- [x] `pnpm check:fast` passes; existing baselines unchanged; CLI README and the
      generated reference updated.

**Owner tuning (2026-11-16).** Three rounds on the owner's 12 clips: the first
adaptive defaults were invisible ("no different"), the second too heavy and too
warm, and the look at full strength "too heavy". From a strength ladder the
owner chose 50–75%; **the look default is 0.6** (`--strength 1` keeps the full
grade). Final Auto defaults sit halfway between the first two: median/90%
saturation targets 0.185/0.36 (vibrance ≤ 80, gain ≤ 1.65), S-curve
0.75 × (0.625 − spread) up to 0.13, 50–90% of the cast removed with a coupled
magenta tint so cream stays beige. On the renders: median luma −0.012…+0.002,
5–95% spread −0.001…+0.063, 90% saturation +0.025…+0.131, median saturation
−0.035…+0.027 (cooling removes beige chroma), clipped ≤ 0.42%.

**Implementation notes.** BT.601 sources decode through `in_color_matrix=bt601`.
The three effects are integer/table exact on both backends. `comp look fit`
matches shots by gain/offset-invariant luma correlation and fits on 4×4 block
means; a graded edit tagged BT.709 transfer is compared in code values, because
`comp render` writes sRGB-encoded pixels tagged BT.709. The media path then
converted BT.709 transfer on import; D-colour (decoder 3, PR #72) removed that
asymmetry, so both readings now agree. The
adaptive solver works in stages (white balance → tone → saturation) on the
measured frames and re-measures the exact predicted result after each; it
removes 50–90% of the near-neutral cast (with a coupled magenta tint when it is unsure) depending on how much the near-neutral
pixels agree, never brightens a high-key clip, and keeps a dead band on every
correction. Exposure lifts a dim white point and then places the median in the
0.40–0.52 midtone range with the levels gamma (raise ≤ 0.08 in all, lower
≤ 0.05), so an over-exposed or dark-midtone clip is corrected too; high-key
clips (median ≥ 0.6) keep their exposure. Added after review (PR #70, A1): the
first version only lifted the white point and could never darken. A fitted look records its edit's measured
targets (median luma, median and 90% saturation); with that look the adaptive
solver aims for them instead of its defaults (PR #70, A2).

**Folders (deviation, PR #70 review A3).** The existing `batch` command is the
v0.1 still-image pipeline: it renders `AnimationRequest` manifests (one image
in, one animation out) with resume markers and per-item locks, and cannot carry
video clips, looks or composition effects. Extending that contract for CGA was
out of proportion, so `auto-color` and `look apply` take a folder directly and
follow batch's conventions instead: every clip is attempted, a failing clip is
recorded with its diagnostics and does not stop the run, one
`auto-color-summary.json` lists every item (`complete` or `partial`), the exit
code is 1 when any clip failed, and nothing is overwritten. Moving folders onto
a composition batch path is a follow-up if one is built.

**Owner inputs:** five or more representative Flow clips (kept local unless
licensed for the repository), and optionally one or two frames showing the
amount of punch that looks right.

## CGT — Product targets and subject selection for graded Reels

**Status:** proposed 2026-12-02; approved by the owner 2026-12-07 ("approve
CGT, start T1"). T1 merged as PR #96 (0201a452, 2026-12-08), after a
review whose 19 findings were each fixed in its own commit
([results](./color-grading-cgt-results.json)); T2 fails as written, owner pass, 2026-12-08 ([verdict](#t2--subject-matte-test-through-the-existing-matte-slot)); T4 merged as PR #105; T5 merged as PR #109 (2026-12-24); T3 merged as PR #110 (2026-12-24, [results](./color-grading-cgt-t3-results.json)) and is not used by any look or solver. Part of the [Hana grading plan](#hana-grading-plan)
(2026-12-07): T1, T2 and T4 are priority 1, T3 priority 2, and T5 is
conditional on a T2 pass.

**Why:** the owner's grades are for product Reels. A grade must keep the
product near its listing colour, keep the presenter's skin consistent, and
still change the room. On the first graded Reels the engine could not do
that, for the reasons in
[reconciliation](#reconciliation-with-main-2026-12-02): keys select by
colour, so they fail when the product, the skin or the room share one; no
tool measures a product against a target; no tool compares one shot with
another; and the saturation operators shift hue. The automatic solve was not
the limit.

Like CGA, CGT is ordered by the owner's need, not by the long-range plan.
Each slice ends at a point where the work can stop. The
[rules for every milestone](#rules-for-every-milestone) apply.

| Slice | What                                         | Estimate (active days) | Delivers part of       | Hana priority |
| ----- | -------------------------------------------- | ---------------------- | ---------------------- | ------------- |
| T1    | `comp probe` on video; product-colour report | 2–3                    | CG3 (fix), CG10 (rule) | 1 (first)     |
| T2    | Subject-matte test through the existing slot | 2–3                    | CG12 (evidence)        | 1 (second)    |
| T3    | Perceptual chroma operator                   | 2–4                    | CG2 (operator)         | 2             |
| T4    | Match shots to a hero shot                   | 3–5                    | CG10 (solver)          | 1 (third)     |
| T5    | Segmentation worker (only if T2 passes)      | 5–9                    | CG12 (conditional)     | If T2 passes  |

Order: T1, then T2. T3 is independent and can run beside T2. T4's overall
tone matching can start after T1; its skin matching waits for mattes that
pass T2. T5 starts only on a recorded T2 pass and an approved model.

### T1 — Measurement: `comp probe` on video and a product-colour report

Every later slice is judged by measurement, so the measuring tools come
first.

**Scope**

- Reproduce the reported `comp probe` and `comp probe --for-key` failure on a
  native-video layer (`comp-media-not-ready`) with the CG0 clip. If it
  reproduces, add the failing fixture, then fix it. If it does not, record
  the composition that failed in production and close the report.
- A product-colour report as a CLI command and a library function. Inputs:
  a composition or clip, a region or matte for the product in each shot, and
  a reference colour (CIELAB values, or an image with a region). Output: one
  schema-validated JSON record per shot.
- The report keeps two questions apart, because they have different causes:
  - **Source:** how far the ungraded product is from the reference. This
    judges the clip, and no grade is blamed for it.
  - **Grade:** how far the grade moved the product, measured on the same
    pixels before and after.
- Each is reported as a\*/b\* distance, with ΔL\* in its own field. Lightness
  is not part of the verdict: a grade may darken on purpose, and a listing
  photo is lit differently from the scene.
- The report samples several frames per shot and gives the spread, so a
  tolerance can be set above the measurement noise.
- Tolerances are inputs. The command ships no default pass or fail bounds
  until the owner has calibrated them on reviewed frames.
- The report gives no hue-angle verdict below a stated chroma. Near neutral,
  hue angle swings on small a\*/b\* changes; the first production record made
  this error.

**Checks**

- [x] `comp probe` on a native-video layer exits 0 with measured pixels.
      Reproduced on the CG0 clip: `comp-media-not-ready`, because the probe
      drew each stage without preparing the frame's media. The failing test
      and the fix share one commit, so the failure is recorded in the
      [results](./color-grading-cgt-results.json) (rerun against `main`'s
      probe), not shown in history. Fixed as
      `comp grade key` already does; the test probes frames 0 and 24 and
      asks for key suggestions with and without `--for-key`.
- [x] On a synthetic fixture with a known a\*/b\* offset, the report recovers
      the offset and the grade shift within 0.5 (8-bit rounding of the
      fixture). **Corrected 2026-12-07 (review of PR #96, P4):** the check
      as first written, "source and grade distances add up to the total",
      cannot hold: distances do not add (an offset of (0, 6) plus a shift of
      (6, 0) gives 6 + 6, but a total of 8.49). The offsets add instead, by
      construction (the shift is the graded median minus the source median),
      so that is stated in the report's definition and not tested; the test
      asserts only the triangle inequality.
- [x] Before and after are measured on identical pixels: a grade that
      saturates the cream patch and greys the red one leaves the selection
      (made on the source with a chroma gate) on the cream patch.
- [x] The report validates against its schema (`ProductColorReportSchema`),
      and a spec without a tolerance produces measurements with every
      verdict null.

_As built (2026-12-07):_ `comp product-color --input comp.json --spec
product.json`, and `measureProductColor` in the library. On a chart patch the
measured source and graded CIELAB equal the float64 grade reference to three
decimals. Two departures from the scope above:

- **Region and gate, no matte yet.** A shot selects the product with a
  region plus an optional gate on the source pixels (an L\* range and a C\*
  ceiling). Matte selection is left to T2, which first tests whether mattes
  of the owner's clips hold up.
- **Composition input only.** The grade measured is one layer's own effect
  stack (source: the layer with no effects; graded: with all of them). A
  clip can be measured by wrapping it in a composition; a grade on an
  adjustment layer, or two rendered files, are not compared.

Two additions beyond the scope, both from the LST121 production records
(review of PR #96, P8):

- **A source gate** (`gate.lightness`, an L\* range, and `gate.chromaMax`, a
  C\* ceiling). The production script masked the trousers by lightness,
  chroma and hue; without a matte, a region alone cannot exclude a shadow or
  a strongly coloured belt inside it.
- **A graded a\* range** (`tolerance.gradedA`), giving pass inside it and
  review outside. The look review asked that "cream stays cream, not peach",
  which is a bound on a\*, not on distance.

_Calibration (2026-12-08, [decision 11](#owner-decisions))._ Run on the
LST121 footage, `comp product-color` agreed with the hand-written production
script within about 0.5 Δab on every shot and grade row. The owner judged a
blind sheet of 16 trousers crops (S04, a room shot, and S07, the studio look
image; nine grade rows) against the listing. Distance to the listing did not
fit those calls: an ungraded room frame 6.4 away was accepted while a studio
frame 3.9 away was rejected, because the room's warm light, not the grade,
moves the product. The calls fit how far the grade moved the product away
from the listing, so the report now gives `grade.addedDistance` (graded
distance minus source distance) with an `addedDistance` bound. On the
calibration set the bound agrees with 14 of 16 calls; the two boundary
crops (+1.64 accepted, +1.88 rejected) land in review. Frame-to-frame noise
was measured on F1+ over five frames per shot: b\* varies by up to 2.8 in
moving shots (S02 walk, S05 turn) and 0.5 or less in the others. Records:
[results](./color-grading-cgt-results.json), `calibration`.

### T2 — Subject-matte test through the existing matte slot

This is a test, not a feature. `grade.key` already takes an external matte
(CG6). The unknown is whether mattes of generated fashion clips are stable
enough to grade through.

**Scope**

- For one owner Reel, make matte sequences for the product, the skin and the
  background with a tool outside this repository. The owner chooses the tool;
  any paid tool needs the owner's cost approval first.
- Bind the mattes to `grade.key` and build one grade that holds the product
  at its source colour while the room takes the house look.
- Measure matte stability (frame-to-frame change in area and in the edge
  band), edge halo against the unmatted grade, and the product with the T1
  report. Render review sheets at phone size for the owner.
- Record whether a matte sequence stays frame-aligned with its clip through
  time remapping and cuts.
- No footage or matte is committed. Inputs are pinned by SHA-256.

**Test setup (proposed 2026-12-08)**

- Reel: LST121, the 422-frame 1080×1920 24 fps cut used for the T1
  calibration (six shots: frames 0, 72, 144, 216, 288, 360 to 422).
- Grade: F1+ (`final-F1p`, the Reel's chosen grade), unchanged, so the room
  can be compared with the unmatted grade. The only addition is a hold on
  the product through its matte (the inverted product matte bound to
  `grade.key` in luma mode), so the trousers keep their source colour. Not
  run this way: the hold used a luma track matte (see _As run_ below).
- Three matte sequences per frame: product (the trousers), skin (face, neck,
  arms and hands), room (everything else). Mattes are made on the assembled
  cut. One shot is also matted from its source clip and bound through the
  cut's trim, to test alignment through a cut. Not run (see _As run_ and
  the recorded verdict below).
- Measured with `comp product-color` (T1 spec `spec-final.json`, five frames
  per shot) and a throwaway script for the matte and halo measures below.

**Pass bounds (drafted 2026-12-08 before any render, committed with the results; the owner chose the tool without changing them)**

These are set from the T1 calibration: grade shifts are resolved to about
±0.3 Δab on still shots, and the owner's `addedDistance` pass bound is 1.6.
"Core" means more than 10 px inside a matte's 0.5 contour. Frames whose
neighbour is in another shot are left out of the frame-to-frame measures.

| Measure           | Definition                                                                                                                            | Pass, on every shot                                                                                            |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Product hold      | `grade.distance` of the trousers in `comp product-color` (graded against source, same pixels)                                         | ≤ 0.5 Δab                                                                                                      |
| Room unchanged    | Matted grade against unmatted F1+, room-matte core pixels                                                                             | Mean ≤ 0.5 code, 99th percentile ≤ 2 codes, per channel                                                        |
| Edge jitter       | Σ\|mₜ − (mₜ₋₁ + mₜ₊₁)/2\| over the frame, divided by the 0.5-contour length: wobble of the edge in pixels (steady motion cancels)     | Median ≤ 0.5 px, 95th percentile ≤ 1.0 px, for each matte                                                      |
| Area flicker      | Matte area against the centred 5-frame median                                                                                         | 95th percentile ≤ 2 %, worst frame ≤ 5 %; no frame below half the shot's median                                |
| Outer halo        | Matted grade against unmatted F1+, ring 3–10 px outside the product matte's own 0.5 contour (spill of the hold past the matte's edge) | Median Δab ≤ 1.0                                                                                               |
| Inner halo        | Matted grade against source, ring 3–10 px inside the product matte's own 0.5 contour (grade leaking into the held product)            | Median Δab ≤ 1.0                                                                                               |
| Skin selects skin | Skin-matte mean inside the product core and the room core                                                                             | ≤ 1 % each                                                                                                     |
| Alignment         | Matte frame count and size; frames where frame-to-frame matte overlap (IoU) drops below 0.5                                           | 422 frames at 1080×1920; drops only at the five cuts; source-clip matte against cut matte IoU ≥ 0.98 per frame |

**Verdict:** pass if every bound holds on all six shots. Fail if a
product-hold, halo or jitter bound fails on any shot after at most one
recorded retry of the tool's settings. Every retry and its numbers are kept.
The owner reviews the phone-size sheets separately, and that view is
recorded apart from the verdict.

Git cannot show this order. The setup, these bounds and the retry rule were
committed with the results, in one commit (PR #99), and the session's record
is the only evidence that they came first. The retry rule is this plan's,
not the scope's. The motion-compensated jitter, the shirt-key control and
the added edge flicker were added after the first run. None of them has a
written bound, and none is part of the rule above.

The halo rows were reworded after the ungraded and F1+ renders, before the held render. They are measured from
the matte's own contour, so they find spill past its edge but cannot show
an edge in the wrong place: the trousers and the wall share one colour. A
misplaced edge is judged on the 2× edge crops. The rings also leave out the
first 3 px on each side of the contour, which is where a hard edge's
transition and 1–2 px of jitter fall. So a halo bound of 0.0 rules out
wide spill only, and the 2× crops are the only evidence for that band.

**Checks**

- [x] Pass bounds for stability and halo are written down before the first
      render.
- [x] The T1 grade distance for the product is within noise of zero on every
      shot while the room's change matches the unmatted grade.
- [ ] The result is recorded as pass or fail with the measurements, and the
      owner's view is recorded separately. Partly done: the result is
      recorded (the owner answered "Pass, with deviation" after the retry
      review files). The owner's view is not recorded separately: no visual
      statement on `dist/cgt-t2/review-r2-*` was made, and none is inferred.
      Open.

_As run (2026-12-08, first attempt):_ the owner chose SAM 2.1 run locally
(decision 12). Mattes came from point prompts on each shot's first frame,
propagated forward, about 2 minutes per shot on the owner's Mac. Two prompt
mistakes were corrected before anything was measured (a trousers matte on
the shirt in S02's first frame; S07's hand point selecting the bag). One
departure from the setup: the trousers are held by an ungraded copy of the
clip above the F1+ layer, shown through the product matte (a luma track
matte), not through `grade.key`. F1+'s skin key adds its 0.4 offset after
the matte, so a matte bound to that key leaves 40 % of the colour boost on
the trousers. So the scope's "bind the mattes to `grade.key`" was not
tested. What the run shows about the slot is negative: a matte bound to a
key that adds an offset after the matte cannot hold a product. A hold needs
a separate held layer, as here, or a key with no offset. (Since `grade.key`
1.1.0, `offsetMode` 1 scales the offset by the matte, so a bound matte holds;
see the [CG6 follow-up](#cg6--keys-qualifiers-windows-and-matte-finesse).) `comp product-color` cannot measure that composite, so the
test script repeats its region, gate and CIELAB on the rendered frames. On
F1+ the script agrees with the tool within 0.1 Δab on five shots and 0.48
on S05 (3.06 against 2.58), where the script pools pixels over the five
frames. So the product hold is not shown with the T1 tool, as the scope
asks, and the script that decides it is not in the repository; it is
pinned by hash only. The margin still holds: both read the same per-pixel
differences, which are near zero in the held render, so the way they pool
cannot lift a held distance of at most 0.12 to the 0.5 bound.

| Bound             | Result                                                                                                                                                                                                                                      |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Product hold      | **Pass:** 0.003–0.12 Δab held, against 1.6–3.1 for F1+                                                                                                                                                                                      |
| Room unchanged    | **Pass:** mean 0.0 codes, largest 1 code                                                                                                                                                                                                    |
| Edge jitter       | **Fail:** trousers median 0.24 (S03) and 0.41 (S04) px; 1.8–2.3 px on the moving shots; p95 above 1.0 px on every shot but S03. Skin and person fail too                                                                                    |
| Area flicker      | **Fail:** trousers worst 5.01 % (S04, limit 5 %); skin and person fail on shots' first frames, where the prompts are                                                                                                                        |
| Halo              | **Pass** by construction: 0.0. SAM's edges are nearly hard, so the transition and the 1–2 px jitter stay inside the 3 px the rings leave out. The bound rules out wide spill only; the 0–3 px band rests on the 2× crops, which show no rim |
| Skin selects skin | **Pass:** at most 0.96 % in the trousers core                                                                                                                                                                                               |
| Alignment         | **Partial:** 422 frames at 1080×1920, no IoU drop inside a shot; the source-clip test was not run                                                                                                                                           |

First-run verdict as written: fail, on edge jitter. The hold itself
worked, but the jitter measure could not separate real leg and fabric
movement from matte wobble, and most area outliers were the prompt frames.

_Retry (2026-12-08, the one allowed; owner: "Yes, run the retry"):_ each
object was seeded mid-shot with the first run's matte there and propagated
both ways, so no shot has a prompt frame at its edge. Jitter was also
measured with motion compensation: RAFT optical flow warps the neighbouring
mattes into each frame before comparing.

| Bound                           | Retry result                                                                                                                   |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Product hold, room, halo        | **Pass**, as in the first run                                                                                                  |
| Skin selects skin               | **Pass:** 0.0 % in both cores                                                                                                  |
| Area flicker                    | **Pass:** worst frame 4.86 % trousers, 3.0 % skin, 2.48 % person; every p95 ≤ 1.33 %; no frame below 0.78 of its shot's median |
| Edge jitter, raw                | **Fail:** unchanged                                                                                                            |
| Edge jitter, motion-compensated | **Fail:** trousers median 0.16 (S03) and 0.36 (S04) px, 0.82–1.44 px on the moving shots; p95 under 1.0 px only on S03         |
| Alignment                       | **Partial:** as before; the source-clip test was not run                                                                       |

Two further measurements bear on the jitter result. A colour-keyed shirt
matte, which follows the footage with no model, gives 0.65–1.02 px
motion-compensated on the moving shots (S02, S01, S05, S07), a little
below SAM's trousers there (0.82–1.44 px), and 0.59–1.24 px across all
six shots. So the 0.5 px bound sits below what this measurement reads for
a model-free matte on this footage (the key is patchy, so this is indicative, not proof). And the
flicker the hold adds to the picture within 6 px of the trousers' edge,
held against F1+ after motion compensation, is −0.20 to +0.01 Δab at the
median pixel, at most +0.39 Δab on the worst frame and +0.46 Δab on the
worst 5 % of edge pixels. The trousers and the wall are close in colour, so
the edge's pixel movement changes almost nothing visible.

**Verdict after the retry, as written: fail**, on edge jitter; alignment through a trim is also unmet (partial: the source-clip test was not run).

**Recorded verdict: pass, with deviation** (owner, 2026-12-08: "Pass, with
deviation"). The clips can be graded through SAM 2.1 mattes. The deviation:
for this verdict the written edge-jitter bound is replaced by the evidence
that the hold adds no measurable flicker at the trousers' edge. The pass
does not cover alignment: the source-clip bound (IoU ≥ 0.98) was not run,
and a time remap was not tested, so whether a matte stays aligned through
a trim or a remap is still unanswered. T5 runs that test first, before its
worker is built.
The evidence covers the trousers' edge only, against a wall of almost the
same colour. The skin mattes fail jitter too (motion-compensated p95 up to
5.84 px on S04), and no skin was graded through a matte. So this pass does
not by itself clear T4's skin matching (decision 15). Matte
tests after this one should use a jitter bound the measurement can resolve,
or the added-edge-flicker measure in its place. Records:
[results](./color-grading-cgt-t2-results.json).

**Stopping point:** a recorded answer to "can these clips be graded through
mattes". A fail ends T5 and the skin half of T4.

### T3 — Perceptual chroma operator

**Scope**

- One pointwise float operator in OKLCh: a chroma gain, and a chroma boost
  weighted toward low-chroma pixels (the counterpart of `grade.primary`
  colour boost). Lightness and hue are held. A value pushed outside the
  working gamut is brought back by reducing chroma at constant lightness and
  hue, and such pixels are counted.
- It is a new operator. `grade.primary`, solver 2 and existing looks do not
  change. Using it in the house look or the solver is a separate, versioned
  decision after review.
- Pointwise, so it stays in the source stage, keeps the direct high-bit path
  and bakes to a LUT.

**Checks**

- [x] Float64 reference, GPU kernel, neutral identity and reference vectors,
      within the approved parity bound. Vectors within 1e-9 in all four
      working spaces; Canvas equals the reference; WebGL2 within 1 code on
      the CG0 stills and 65,536 seeded colors.
- [x] On the hue and saturation sweeps, OKLab lightness and hue of in-gamut
      pixels stay within a stated bound; gamut-reduced pixels are counted,
      not measured. Float64 drift 1.2e-15; rendered drift at most 0.0018 in
      lightness and 0.0019 in hue, against bounds of 0.004 and 0.006.
- [x] The same chroma change made with `grade.primary` and with the new
      operator is compared on the CG0 chart and skin fixtures, and the hue
      and lightness differences are recorded. See the table below.

A perceptual boost still raises the chroma of a pale product. It removes hue
drift; it does not replace a product hold (T2).

_Design (2026-12-23, written before implementation; the owner asked for T3):_

- **Effect:** `grade.chroma` 1.0.0, a `grade.*` operator with two scalars:
  `gain` (0–4, neutral 1) and `boost` (−1 to 1, neutral 0).
- **Formula:** working value → linear light → OKLab (L, a, b), C = √(a² + b²).
  The chroma factor is `gain · (1 + boost · (1 − smoothstep(0, 0.32, C)))`,
  and a and b are multiplied by it. 0.32 is about the largest OKLCh chroma in
  BT.709 (magenta, 0.3225), so `boost` moves the palest colors most. Chroma
  order is kept by this factor: a more colorful pixel never ends below a paler
  one of the same lightness and hue. The gamut limit can reverse it slightly:
  by up to 0.0014 of chroma at gain 1.2, and 0.019 at gain 1.6 with boost 0.5
  (dark blues).
- **Working space:** the operator decodes the composition's real working space
  (legacy encoded sRGB, ACEScct, ACEScg or linear BT.709). `grade.primary`
  applies its formula to whatever codes it is given; this operator cannot,
  because hue and lightness are only held if the light is right.
- **Gamut:** the legacy space is display-referred, so its gamut is linear
  BT.709 from 0 to 1. A color-managed space is scene-referred, so its gamut
  is "no negative channel" in its own primaries, with no upper bound. When a
  factor above 1 would leave the gamut, chroma stops at the boundary, found
  by bisection, at the same L and hue. (_Revised, see below._)
- **Never below the input:** the gamut limit only takes back what the
  operator added. A pixel that an earlier operator already pushed outside
  keeps its own chroma, so the next operator can still recover it (the CG2
  rule for a grade run). A factor of 1 or less is never limited.
- **Count:** a pixel whose requested chroma was not reached counts as
  gamut-reduced. The float64 reference reports it, and `comp probe` gives the
  count for the region at each `grade.chroma` stage.

_Bounds, stated before measuring:_

- **Parity:** Canvas equals the float64 reference; WebGL2 is within one 8-bit
  code value (decision 3); repeats are byte-identical.
- **Reference vectors:** an independent NumPy implementation that finds the
  gamut boundary from polynomial roots, not bisection. Within 1e-9, or 1e-6
  for gamut-reduced values. (_Not as built, see below._)
- **Sweeps, float64:** in-gamut pixels keep OKLab L within 1e-6 and hue
  within 1e-6, the latter as ΔH = 2·√(C₁C₂)·sin(Δh/2), so near-neutral
  pixels do not swing the angle.
- **Sweeps, rendered 8-bit:** in-gamut pixels keep L within 0.004 and ΔH
  within 0.006. This is the rounding of the output, not the operator.
- **Comparison:** each chart and skin patch gets the OKLCh chroma that
  `grade.primary` gives it, through `grade.chroma`'s `gain`; the hue and
  lightness each one moves are recorded.

_Gamut limit, revised during implementation (2026-12-24):_

- **Bisection was wrong.** The independent vectors disagreed by up to 0.2.
  Near blue, the edge of BT.709 runs almost along OKLab's lines of constant
  lightness and hue, leaving and re-entering them. The strict edge therefore
  jumps between neighbouring colors, which could draw contours in a night
  sky.
- **A tolerance does not fix it.** The first repair let channels pass zero by
  up to 8e-4. The jump only moved: one code of green still took the output's
  green from 34 to 0, and every tolerance tried, up to 0.02, has the same
  fold.
- **As built:** in linear light the gamut is convex, so the straight line
  from the input to the requested color has one exit, in closed form. Its
  share of the line scales the added chroma, twice, so lightness and hue stay
  exact. A margin (0.002 of the brightest channel below zero, 0.01 above 1)
  makes the limit continuous. Four steps end closer to the edge but bring the
  steepness back, so two are used.
- **Input already outside, corrected in review (2026-12-24):** the bound was
  fixed, so a channel that arrived below it got all of the added chroma or
  none, depending on which side the result fell. After `grade.primary`
  saturation 1.2, one code of green moved the output's green by 62 codes in
  `linear-bt709`. The margin is now measured from the input where the input is
  outside, which removes the jump. Input inside the gamut is unchanged.
- **What the vectors check:** the NumPy script now follows the same straight
  line, with the same two steps and margins, and finds its exit by bisection
  instead of in closed form. Its 1e-9 match checks the port and the color
  math, not the choice of limit.
- **Consequence:** a held-back color may sit a few codes outside before the
  quantizer clips it. The stated bounds did not change, and every vector now
  meets 1e-9, not only the values that are not reduced.

_LUT bake, a deviation from CG5's tolerance (2026-12-24):_ CG5 bakes a
pointwise stack within 2 codes at 33³ and 1 at 65³. `grade.chroma` meets that
only when it lowers chroma (1 code). Raising it reaches 3 codes at 33³ and 1 at
65³ on the chart and skin patches, and 14 and 9 on the sweeps, because a grid
cell cannot hold the gamut edge that crosses it. Bakes are allowed and the
error is documented; whether to refuse them is open.

_Measured against `grade.primary` (2026-12-24,
[results](./color-grading-cgt-t3-results.json)):_ each patch gets the same
OKLCh chroma from both. In OKLab `grade.chroma` moves neither hue nor
lightness, by design. CIELAB does not share that design, so it is the fairer
judge. Mean / largest change:

| Patches | `grade.primary`  | Its OKLab hue (°) | Its CIELAB hue (°) | `grade.chroma` CIELAB hue (°) | `grade.primary` L\* | `grade.chroma` L\* |
| ------- | ---------------- | ----------------- | ------------------ | ----------------------------- | ------------------- | ------------------ |
| Chart   | `saturation` 1.3 | 1.17 / 3.96       | 1.36 / 3.06        | 1.24 / 4.13                   | 1.31 / 4.59         | 0.33 / 0.84        |
| Chart   | `saturation` 0.7 | 1.31 / 2.96       | 1.91 / 5.93        | 1.41 / 5.28                   | 1.06 / 3.83         | 0.29 / 0.68        |
| Chart   | `colorBoost` 0.5 | 0.80 / 1.66       | 1.05 / 2.38        | 0.82 / 2.54                   | 0.78 / 2.08         | 0.20 / 0.44        |
| Skin    | `saturation` 1.3 | 0.57 / 1.30       | 0.74 / 1.31        | 0.30 / 0.67                   | 0.46 / 0.81         | 0.16 / 0.25        |
| Skin    | `saturation` 0.7 | 0.46 / 0.98       | 0.84 / 1.47        | 0.42 / 0.86                   | 0.34 / 0.61         | 0.16 / 0.24        |
| Skin    | `colorBoost` 0.5 | 0.50 / 0.92       | 0.69 / 1.21        | 0.29 / 0.63                   | 0.41 / 0.64         | 0.15 / 0.22        |

- **Skin:** less than half the hue drift and 35–46% of the lightness
  change of `grade.primary`. The drift removed is small: under 1.5° at a 30%
  chroma change.
- **Chart:** lightness changes about a quarter as much. The mean CIELAB hue
  drift is only 8–26% lower, and the worst patch is worse than
  `grade.primary`'s in two of three rows: OKLab and CIELAB disagree on blues.
- **Saturated gradients are worse than with `grade.primary`.** Three smooth
  synthetic gradients (blue, yellow, skin) showed a visible crease at the
  gamut edge in blue and yellow; `grade.primary` drew none. Largest change in
  one pixel, in codes, at gain 1.2 on yellow: 20.6, or 10.4 with plain
  clipping and no gamut limit, or 1.4 with `grade.primary`. So the crease
  comes first from scaling chroma in linear light, and the limit sharpens it
  by up to about twice. Skin stayed smooth at 1.2. A soft knee before the
  edge might ease it but would also lower in-gamut chroma; it was not tried.

### T4 — Match shots to a hero shot

**Scope**

- A solver that aligns each shot's overall tone (luma percentiles, neutral
  balance and chroma level) to one chosen shot, and writes held keys per shot
  as A5 does. It reuses A5's cut detection, sampling and guards. This is
  CG10's "match to a reference frame or clip".
- Corrections are bounded. A shot from a deliberately different setting (a
  high-key studio shot among room shots) is reported as outside the bound and
  left closer to its source, not forced to match.
- Skin matching, after T2 passes and skin-matte edges are shown not to
  flicker in the grade ([decision 15](#owner-decisions)): align the skin region's a\*/b\* to a
  reference still of the presenter, through a skin matte. Without a matte it
  is offered only where the existing skin key is clean, and the report says
  what else the key selected.

**Checks**

- [x] A synthetic two-shot fixture with a known exposure and cast difference
      is matched within a stated residual; a single-shot clip is unchanged.
- [x] A shot outside the bound is reported and not over-corrected.
- [x] Output is ordinary `grade.*` parameters that validate and render.
- [x] A5's cut and drift guards still pass on the matched result.

The four checks above cover tone matching only (2026-12-09,
[results](./color-grading-cgt-t4-results.json)); skin matching has not
started.

_Tone matching design (2026-12-09, written before implementation; the owner
chose to start it):_

- **Command:** `comp auto-color --engine grade --per-shot true
--match-frame <n>`. The hero is the detected shot containing frame `n`.
  Matching replaces A4's adaptive solve; a look (`--look`) still applies
  first, so shots are matched as they look after it.
- **Operator:** one `grade.cdl` per shot (stage `auto-shot-match`), held
  from its cut as A5 holds its effects: per-channel slope, a shared power,
  and saturation. ASC CDL is the standard shot-matching tool,
  edits in any grading application and bakes to a LUT. The hero shot gets
  none.
- **What is matched**, measured as the auto-color statistics on the sampled
  frames after the look: median luma (through the power, so black and white
  stay put), neutral balance (red/green and blue/green of the near-neutral
  pixels' linear mean, when at least 5 % of pixels are near-neutral; through
  the slopes, with the luma-weighted gain held at 1) and colour strength
  (mean HSV saturation). Contrast is not matched. The fit iterates on the
  exact prediction.
- **Bounds, per dimension:** a shot is matched on a dimension only when
  its difference from the hero is inside the bound; outside it, that
  dimension stays at source and the report says so. Luma: the median within
  ±0.12. Neutral: each ratio within ±10 %.
  Saturation: ratio within 0.8–1.25. Dead bands (no change): 0.004 luma,
  0.5 % neutral, 1 % saturation. Parameter limits: slope 0.5–2, power
  0.6–1.6, saturation 0.7–1.4.
- **Safeguards:** A4's 0.3 % added-clipping budget (corrections scaled
  ×0.75 up to four times), then A5's cut and drift guards with their
  strength ladder (1, 0.5, 0.25, then none).
- **Residual for the synthetic check:** median luma within 0.01, each
  neutral ratio within 1 %, saturation within 2 %.
- **Revised after the first LST121 try (2026-12-09):** the design first
  matched the 5th, 50th and 95th luma percentiles with slope, offset and
  power, bounded on all three. On LST121 the outer percentiles followed what
  was in frame (shoes, floor): three room shots with medians within 0.06 of
  the hero fell outside the bound, and the walking shot's fit moved its
  median away from the hero, so the cut guard scaled every shot to 25 %.
  Luma is now the median only, and saturation is the mean, which moves
  smoothly with the fit; the bounds were otherwise unchanged.
- **Not in this slice:** skin matching (the second half of T4).

_Skin matching design (2026-12-11, written before implementation; the
owner chose to start it and answered its three questions)._

- **Reference:** one still of the presenter that the owner provides. Every
  Reel is matched to it, so the presenter looks the same from Reel to Reel
  (skin research Q1).
- **Reference skin:** an AI skin mask of the still, made once offline with
  the same SAM 2.1 tool as the Reel mattes and pinned by hash. The target
  is the mean CIELAB a\* and b\* of the still's skin core, more than 10 px
  inside the mask's 0.5 contour. Lightness is not matched: shots keep their
  own L\*, so the lighting stays.
- **Command:** `comp auto-color --engine grade --per-shot true
--skin-matte <sequence manifest> --skin-reference <still>
--skin-reference-matte <mask>`, with or without `--match-frame`.
  - The skin matte is an image sequence of the clip's frame count and size,
    made on the same input, frame for frame. Anything else is refused,
    because alignment through trims is untested (T2).
  - Matte frames are read through the composition media path, as the
    renderer reads them.
  - The reference still and its mask (PNG or JPEG) are decoded with the
    pinned FFmpeg. They feed only a mean, not the render.
  - Order of stages: look, then tone match, then skin match.
- **Measure:** on A5's sampled frames, after the stages before it, per
  shot. The mean CIELAB of the skin core (matte core as above). A shot
  with fewer than 2,000 core pixels over its samples is reported as "no
  skin" and left alone.
- **Operator:** one `grade.key` with the skin matte in its slot (no
  qualifier, offset 0, `offsetMode` 1, luma mode), scoping one `grade.cdl`
  with per-channel slopes (power 1, offset 0). The slopes are held per shot
  from its cut, as A5 holds its effects. The fit moves the core's mean
  a\*b\* to the target and holds its mean L\*, iterating on the exact
  prediction. The hero has no special role.
- **Bounds:** at most 6 Δab of correction per shot. A shot further away is
  moved 6 Δab toward the target and reported as outside the bound. Below
  0.5 Δab nothing changes (dead band). Slopes are limited to 0.8–1.25.
- **Feather:** a shot whose correction exceeds 4 Δab reads a feathered
  copy of the matte (decision 15(a): hard edges are proven only up to
  4 Δab). **Changed 2026-12-11 (owner): every corrected shot is
  feathered.** On LST121 a hard edge failed 15(a) at 1.15 Δab against a
  near-white background. The copy is blurred with the engine's integer three-box kernel
  for σ 3 (`blurKernel`). When any shot is feathered, `auto-color` writes
  one derived matte sequence beside the composition, pinned like any
  sequence. Frames of feathered shots are blurred, the rest are copied
  unchanged, and the key reads it. A `blur.gaussian` on the matte layer is
  not used: the Canvas backend blurs with the browser's filter, which the
  Node prediction cannot reproduce exactly.
- **Prediction:** the exact Canvas prediction learns to read an external
  matte (the matte frame as the key's M plane). The guards, the predicted
  statistics and the diff images then cover the skin stage. Today it
  refuses any non-pointwise key.
- **Guards:** A4's clipping budget on the skin core, and A5's cut and drift
  guards on the result, as tone matching uses them.
- **Report:** a `skinMatch` block per shot:
  - core pixels and the before, target and predicted a\*b\*L\*;
  - Δab to the target before and after;
  - the applied correction, any scale and whether the matte was feathered;
  - outside or no skin.
- **Checks:**
  - A synthetic two-shot fixture with a known matte and skin cast matches
    the reference within 0.5 Δab in a\*b\*, with L\* within 0.5.
  - Pixels more than the feather radius outside the matte are
    byte-identical to the result without skin matching.
  - A shot beyond 6 Δab moves 6 Δab and is reported.
  - The prediction equals the Canvas render with the matte key byte for
    byte, and WebGL2 is within one code.
  - On LST121 with the owner's still: the decision 15(a) edge-flicker bound
    at the applied correction, and an owner review sheet (recorded apart).
- **Not in this slice:**
  - skin matching without a matte (the existing skin key alone);
  - in-engine segmentation (T5);
  - the house look's default skin hold (research S3).

_Skin matching as built (2026-12-11, `codex/cgt-t4-skin-match`):_

- `comp auto-color --skin-matte --skin-reference --skin-reference-matte`
  as designed, with the report block `temporal.skin`
  (`still-shift-skin-match-1`). `--adaptive-strength` scales the move.
- The exact prediction reads external luma mattes: `applyGradeRun` and
  `applyColorEffects` take mattes by key id. Building this found a latent
  gap: the prediction dropped effect `inputs`, so a matte key would have
  been predicted as unmatted. Now it is refused unless its plane is given.
- **Deviation:** A5's cut and drift guards are not rerun after the skin
  stage. They run on the tone stages as before. The skin stage holds L\*
  and changes only matte pixels' chroma. The design said "on the result".

Checks:

- [x] Synthetic two-shot clip:
  - a shot 1.4 Δab away matches the reference within 0.12 Δab, with L\*
    within 0.02;
  - a shot 14.2 Δab away is moved 6 Δab and reported `outside`;
  - feathered exactly when the move exceeds 4 Δab, as first built; now
    every corrected shot is feathered (owner, 2026-12-11).
- [x] Outside the matte every pixel is byte-identical. With the feathered
      matte, pixels beyond the blur's reach are too (unit tests).
- [x] Prediction against render with the matte key, hard and feathered
      mattes on a two-shot clip (CGA2 browser group): Canvas and WebGL2
      both equal the prediction (max difference 0).
- [x] LST121 against the owner's reference. **Pass, with deviation**
      (owner, 2026-12-11): the decision 15(a) bound fails by measurement on
      the hands and arms of S04, S01 and S07. The owner, reviewing the
      every-shot-feathered version, saw no flicker on the face, neck, hands
      or arms, and accepted it. Details follow, first MASTER01 (2026-12-11,
      [results](./color-grading-cgt-t4-skin-match-results.json)).
  - **Match:** five shots land within 0.34 Δab of MASTER01's a\*b\* (four
    within 0.08). S05, 6.65 Δab away, is moved 6 and reported `outside`.
    L\* is held within 0.06.
  - **Decision 15(a) bound as designed:** passes on five shots. It fails on
    S07: 0.508 Δab against 0.5, with a hard-matte correction of only
    1.15 Δab, and the whole shot runs high.
  - **Experiment, every shot feathered** (not committed): all six pass
    (S07 0.42), and the colours are identical.
  - **Reference changed (same day):** the owner then asked for the skin
    colour of a fashion photo they supplied. It is not committed; only its
    hash is recorded.
    - **Match:** five shots within 0.04 Δab. S07, 7.40 away, is moved 4.5
      (the 6 Δab bound, then ×0.75 for clipping) and reported `outside`.
    - **Flicker bound:** fails on S04, S01 and S07 (worst-frame p95 1.5–2.4
      Δab), with or without feathering. S04's worst flickering pixels are
      skin on the hands and forearms, where the SAM matte's edges wobble.
    - **Possible fix, not tried:** match the face and neck only.
  - **Owner's view** (2026-12-11, every shot feathered; recorded apart from
    the measured verdict):
    - the skin looks like the reference;
    - the owner prefers the skin-matched version;
    - no flicker on the face or neck;
    - no flicker on the hands or arms.
  - **Owner decisions (2026-12-11):**
    - The measured 15(a) fail on the hands and arms is accepted as a
      deviation: pass, with deviation.
    - Every corrected shot is feathered by default (`featherAbove` 0).
    - Not covered: other Reels, presenters and references.

_Skin-edge evidence (2026-12-11, for [decision 15(b)](#owner-decisions)):_
the question was whether a skin correction graded through T2's SAM 2.1 skin
mattes adds visible flicker at the skin's edge.

- **Setup:** F1+ on LST121, then a `grade.key` with the skin matte in its
  slot (no qualifier, offset 0) scoping a `grade.cdl` that moves skin by
  4 Δab, mostly less red (a\*). That covers the Reel's largest shot-to-shot
  skin gap, 3.7 Δab, but not necessarily what T4 will move: T4 matches skin
  to a reference still of the presenter, and this Reel's distance to that
  still was not measured. If it is larger than about 4 Δab, the 8 Δab result
  below applies. There is also a feathered variant (`blur.gaussian` 3
  on the matte) and an 8 Δab stress case. The renders ran on `e286024e`,
  with `grade.key` 1.0.0. Its offset is 0, so 1.1.0's `offsetMode`, which
  only scales the offset, changes nothing and the result carries to 1.1.0.
- **Measure:** T2's added edge flicker, motion-compensated, within 6 px of
  the skin contour, on every frame (60–70 per shot).
- **Bounds:** written before any render and pinned by hash.

| Render                               | Added, median (Δab) | Worst frame (Δab) | Median frame, 95th pct of pixels (Δab) | Worst frame, 95th pct of pixels (Δab) |
| ------------------------------------ | ------------------- | ----------------- | -------------------------------------- | ------------------------------------- |
| 4 Δab, real matte                    | −0.01 to +0.01      | ≤ +0.11           | −0.34 to 0.00                          | ≤ +0.25                               |
| 4 Δab, real matte feathered          | −0.02 to 0.00       | ≤ +0.05           | −0.26 to 0.00                          | ≤ +0.12                               |
| 8 Δab, real matte                    | +0.02 to +0.06      | ≤ +0.21           | −0.12 to +0.09                         | ≤ +0.85                               |
| 4 Δab, same matte in numpy (control) | +0.02 to +0.06      | ≤ +0.17           | −0.22 to +0.12                         | ≤ +0.36                               |
| 4 Δab, matte wobbled ±2 px (control) | +0.16 to +0.31      | ≤ +0.87           | +0.04 to +0.63                         | +1.72 to +2.43                        |

The median-frame 95th percentile is the third written bound. Its negative
values, where the edge reads calmer than F1+, likely come from the
correction itself (inferred, not tested): moving a\* down by 4 from 12–16
lowers the a\*b\* chroma the residual is measured in, so the residual
shrinks with it. "Added" therefore depends partly on the correction's
direction. Only a chroma-lowering shift was tested; one that raises chroma
could read as added flicker with a still edge.

**Verdict by the written rule: pass.** A qualification matters. The two
controls were added after the first measurement, because some values were
negative. The wobble control grows or shrinks the same matte by 2 px at
random each frame. It shows the measure does see a wobbling edge. It also
shows the written bounds (median ≤ 0.5, worst frame ≤ 1.0, median 95th
percentile ≤ 1.0) pass that wobble too, so they cannot tell a wobbling edge
from a stable one. The result therefore rests on two readings. Against F1+,
which has no matte, the real matte adds about nothing at the skin edge. And
at the worst frame's 95th percentile it is 7 (S07) to about 100 times below
the wobble control. That gap does not by itself show the edge is stable.
T2 measured this skin matte's own edge jitter, motion-compensated, at a
median of 0.27–1.20 px and a 95th percentile of 0.51–5.84 px per shot, in
the control's range or above it. The likely reason both hold (inferred, not
tested): the residual compares each frame with the mean of its two
neighbours, so it reads random frame-to-frame wobble, which is what the
control does, far more than slow or local drift. The control is therefore a
worst case for this measure, not a like-for-like comparison. The numpy
control applies the same correction through the same SAM matte outside the
renderer, so it carries the matte's own wobble. It shows only that the
renderer adds nothing beyond it, not that the edge is stable. The renderer
in fact reads calmer than it: lower at the median on every shot (by
0.03–0.05), and at the worst frame's 95th percentile 0.02–0.06 against
0.20–0.36 on five of six shots (S07: 0.25 against 0.22). The applied core
correction matches within about 0.1 Δab, so the difference is at the edge.
The cause is unknown; something in the renderer's matte path (luma-mode
decoding, resampling or quantization) may soften the edge. The proposed
bound and the feathering advice below are calibrated on the renderer's
output. If its matte path changed to match numpy, the hard matte's worst
frame would move toward 0.36, which still passes 0.5 at 4 Δab.

As a better bound for decision 15(a), this run proposes: worst frame's
95th percentile ≤ 0.5 Δab at a 4 Δab correction. It passes the real matte
on every shot and fails the wobble control on every shot. At 8 Δab it fails
the hard matte on S01 and S07 and passes the feathered one, so large skin
corrections should feather the matte. It is calibrated on skin only, after
seeing these numbers, and against random per-frame wobble only, not slow or
local drift. It is not checked against T2's trousers hold, which
the owner accepted as no visible flicker: T2 measured every third frame and
kept only the median over frames of the 95th percentile, so it has no value
for this metric. T2's S04 worst frame already added +0.39 at the median
(+0.51 in the first run), so the hold may fail it. Before it can serve as
T5's bound it needs that check, and a rule for holds and corrections other
than a 4 Δab skin shift.

Owner's view, recorded apart from the verdict (2026-12-11): asked whether
the 4 Δab real-matte pane of the face video looks as steady as F1+, the
owner answered "Looks steady". That answer does not cover the 8 Δab or
phone-size views. Scope: one Reel, one presenter, one matte tool. Records:
[results](./color-grading-cgt-t4-skin-edge-results.json).

### T5 — Segmentation worker (conditional)

**Starts only if** T2 is recorded as a pass and the owner approves a model
whose license allows the intended use. T2 fails as written and was
recorded as a pass by the owner on 2026-12-08, using SAM 2.1 (Apache 2.0 code and weights), the tested
candidate; the model approval is still the owner's. That pass does not
cover alignment through a trim or a time remap, so T5's first check runs
that test before any worker is built, and a fail there stops T5.

**Scope:** a local worker that writes matte sequences for a clip as
content-addressed assets, following the depth worker's pattern (weights
downloaded at runtime, none in the npm archive). The
[market-gap plan](./market-gap-research-2026-11-24.md) proposes a
plane-preparation worker with subject masks (G1) and names SAM 2, BiRefNet
and LaMa as candidates with licenses still to verify. Build one worker for
both uses, not two.

**Entry (2026-12-12):** the owner approved SAM 2.1, chose MediaPipe's
skin classes to seed its prompts, and scoped the first worker to skin
mattes ([decision 17](#owner-decisions)). Still owed before the worker
is built, from decision 15(a):

- the alignment check below;
- the 15(a) metric measured on T2's trousers hold;
- a rule for holds and for corrections other than a 4 Δab skin shift.

**Worker design (2026-12-12, written before implementation):**

- **Shape:** it follows the depth worker. A Python package
  (`still_shift_matte`) in the pinned `uv` environment has a CLI,
  `still-shift-matte prepare --input <clip> --kind skin --shots <a:b,...>`.
  The response is JSON with `protocolVersion: "matte-worker-1"`, validated
  by a shared schema in `scene-contract`. A `fake` adapter lets the
  protocol, cache and engine tests run without weights.
- **Models:**
  - MediaPipe's multiclass selfie segmenter (Apache-2.0) and SAM 2.1
    `hiera_base_plus` (Apache-2.0 code and weights), pinned by version or
    commit and by weight SHA-256.
  - The weights are downloaded on first use and never put in the npm
    archive.
  - Licenses, model cards and checksums go in a model record, as
    `docs/v0.2-depth-model.md` does for depth.
- **Per shot** (shots come from the engine's cut detection, so SAM never
  propagates across a cut):
  1. MediaPipe runs on the shot's middle frame. Its face-skin and
     body-skin classes, at ≥ 0.5, form the seed mask.
  2. SAM 2.1 takes the seed as a mask prompt on that frame and propagates
     forward and backward, as T2's retry did.
  3. The matte is SAM's soft mask (sigmoid × 255), written as gray PNGs,
     one per source frame.
- **Not written when unsure:** a shot whose seed is small, whose MediaPipe
  confidence is low, or whose SAM matte strays far from MediaPipe's on
  sampled frames is reported with its reason. Its frames are written
  black, so skin matching treats it as `no-skin`. The thresholds are set
  on LST121 and recorded before they are used elsewhere.
- **Determinism:** the default device is CPU, float32, with deterministic
  torch settings. The same input and model version must give byte-identical
  PNGs, and a test checks this. MPS is an opt-in for speed, recorded in
  the cache key and report as possibly non-reproducible.
- **Cache:** content-addressed by the clip's SHA-256, the shots, the kind,
  the model identities and weight checksums, the device and the pipeline
  version. Entries publish atomically and are validated on read, as the
  depth cache is. The output is a pinned `composition-sequence-1` matte.
- **Engine:** `comp auto-color --skin-matte auto` runs the worker on the
  input with the detected shots and binds the result as T4 does.
  `setup matte` installs the runtime, as `setup depth` does.
- **Flicker review (decision 18):** a separate command flags shots for
  the owner's visual review and writes the before and after close-ups. It
  needs optical flow (RAFT, torchvision, BSD), so it is its own slice.

**Slices:**

- W1: protocol, schema, CLI, `fake` adapter and cache, with tests. **Built
  2026-12-23** ([README](../services/matte-worker/README.md)). Choices the
  design left open:
  - `--shots` must cover the whole clip, so the matte always has one frame
    per source frame. A shot count that differs from the clip fails before
    any inference.
  - `--adapter` is required while `fake` is the only one, so a fake matte is
    never the silent default. W2 makes the real adapter the default.
  - The schema (`scene-contract/src/matte-worker.ts`) is imported by path and
    left out of the package index: the index is part of the native 3D
    appearance identity, which a worker protocol must not change.
  - The npm package now ships the matte worker's source, because
    `pyproject.toml` builds both workers and `setup depth` needs it.
- W2: the real MediaPipe and SAM 2.1 adapters, model record and
  determinism test. **Built 2026-12-23**
  ([model record](./cgt-t5-matte-models.md)). Three changes to the design
  above, each made on evidence from LST121:
  - MediaPipe looks twice: at the whole frame, then closer at the face. One
    look took a peach phone case in front of the face (S01) for skin.
  - SAM's own mask after four frames reseeds the full pass, because
    MediaPipe's 256 px mask is too coarse to keep and SAM returns its seed
    frame unchanged.
  - SAM 2.1 runs through the pinned `transformers`, not Meta's own package,
    so no dependency is built from a repository checkout.
- W3: `--skin-matte auto` and `setup matte`. **Built 2026-12-23.**
  `--skin-reference-matte auto` was added, so a match needs only a photo.
- W4: acceptance on LST121 against T2's mattes and the T2 bounds under
  decision 18. **Run 2026-12-23** ([results](./color-grading-cgt-t5-results.json)).
- W5: the flicker-review command. **Built 2026-12-23** as
  `comp matte-flicker`. Given T2's stored flows, its measure reproduces all
  12 per-shot values T4 recorded for two renders. Computing the flow itself,
  it stays within 0.025 Δab of the six it was run on.

**Checks**

- [x] Before the worker is built: a SAM 2.1 matte made on a source clip,
      bound through the cut's trim and through a time remap, matches the cut
      matte (IoU ≥ 0.98 per frame). A fail stops T5.
      **Run 2026-12-12: fail as written; recorded verdict pass, with
      deviation (owner, 2026-12-12)**
      ([results](./color-grading-cgt-t5-alignment-results.json)). For this
      check the IoU bound is replaced by "no time shift, and variation
      within SAM's own run-to-run variation".

      - **Binding:** the engine binds a matte through trims, stretch 2,
        stretch −1 and a keyed reverse remap exactly. On every frame the
        matte shows the video's own source frame (IoU 1.0).
      - **Source matte against cut matte:** S02 passes (min 0.9915). S07
        has 9 of 62 frames below 0.98 (min 0.970), with no time shift.
        SAM seeded on a different frame varies this much: T2's own two
        runs on the cut differ as much on S07 (min 0.971).

- [x] Owed from decision 15(a) (2026-12-12,
      [results](./color-grading-cgt-t5-alignment-results.json), `owed15a`).

      - **The bound on T2's trousers hold:** the hold the owner accepted
        fails 15(a) on S04 (0.998), S01 (0.541) and S05 (1.451).
      - **Evidence across cases:** the owner accepted up to 1.45 Δab
        (trousers) and up to 2.40 Δab (hands, T4 photo run). A matte built
        to wobble has 1.72–2.43 Δab. The ranges overlap, so the number
        cannot be a verdict on its own.
      - **Rule adopted by the owner, 2026-12-12 ([decision 18](#owner-decisions)):**
        - measure at the correction actually applied (for a hold, the
          grade's own change in the held region);
        - a shot above 0.5 Δab is flagged for the owner's visual review,
          not failed automatically;
        - mattes stay feathered.

- [x] The worker's mattes meet the T2 pass bounds on the T2 Reel, with the
      edge-jitter bound the owner sets for T5 ([decision 15](#owner-decisions)):
      SAM 2.1 fails the written one. **Measured 2026-12-23**
      ([results](./color-grading-cgt-t5-results.json)): the bounds pass, and
      the owner's view, which decision 18 puts in place of the jitter bound,
      is "Looks steady".

      - **Bounds:** area flicker (worst 95th percentile 1.2 %, worst frame
        4.1 %), skin selection (0 % on the trousers, at most 0.3 % on the
        room), alignment and halo pass on all six shots. S02 gets no
        correction from the photo run, so its halo was measured on the run
        with T4's reference mask.
      - **Against T2's mattes:** IoU 0.93–0.99 on four shots. S01 (0.70) and
        S05 (0.89) differ because T2 left out the face beside the phone and
        the worker includes it.
      - **Against T4's solve:** with T4's reference mask, every shot keeps
        its status and its correction changes by at most 0.27 Δab.
      - **Edge flicker:** S04 (1.93), S01 (1.38) and S07 (1.58) are flagged,
        the same three shots the owner accepted in T4.
      - **Owner's view, recorded apart from the numbers (2026-12-23):** asked
        whether the before-and-after close-ups of the three flagged shots
        look steady, the owner answered "Looks steady".

- [x] A low-confidence or unstable matte is reported and not written.
      Tested with stand-in models, because none of the six real shots is
      rejected. The limits do not catch everything: an illustration with an
      empty black area gave a confident wrong find
      ([limits](./cgt-t5-matte-models.md#limits-and-what-they-were-set-on)).
- [x] The same input and model version give the same matte. Two CPU runs of
      the whole cut gave 422 byte-identical frames.

### Not in CGT

- A high-bit path for keyed grades or a float compositor (see
  [conditional future work](#conditional-future-work)).
- More automatic-solve options, and ACES for display-referred clips.
- Local contrast for fabric: it is CG13's midtone detail.
- A measured "fadedness" score calibrated on the owner's past picks: it
  belongs to CG10, and needs those picks recorded first.

## CG0 — Fixtures, reference vectors and baseline

**Why:** every later claim needs numbers to check against, and the existing
outputs need a recorded baseline before a second pipeline is added.

**Scope**

- Deterministic, license-free generators (FFmpeg and scripts) for: gray and RGB
  ramps, a hue sweep, a saturation sweep, a synthetic 24-patch chart with stated
  values, a skin-tone patch set, a noisy gradient for banding, and one short
  moving clip with a colored object crossing a textured background. Each with a
  descriptor and SHA-256, well under 1 MB.
- 10-bit and log-encoded variants generated by encoding a known scene-linear
  ramp through each transfer function, for CG7.
- Reference vectors as tracked JSON: published sample points for each transfer
  function and primaries matrix, ASC CDL reference values, and LUT interpolation
  cases. Record the source document for every vector. An offline reference
  generator (for example OpenColorIO through `uv`, development-only) is allowed;
  it is never a runtime dependency.
- Record the current behavior of the ten `color.*` effects and of
  `comp lint --pixels` on a native-video fixture.

**Checks** (2026-11-20, `codex/color-grading-cg0-cg2`; numbers in
[CG0 results](./color-grading-cg0-results.json) and the
[fixture README](../benchmarks/fixtures/color/cg0/README.md))

- [x] Generators reproduce every fixture byte-identically on rerun: 49 fixture
      files (`pnpm color:cg0-fixtures --check`) and 10 vector files
      (`pnpm color:cg0-vectors --check`), on darwin-arm64 with the pinned
      toolchain.
- [x] Each reference vector names its source and the tolerance it is good for:
      19 transfer functions (11 with published anchors or an independent
      OpenColorIO check, all asserted), 19 primaries sets with three published
      matrices, nine camera input transforms, eight CDL cases, five LUTs.
- [x] Baseline hashes for existing color effects recorded (13 effects × 3
      settings × 7 stills, both backends, plus gray-ramp transfer tables);
      `pnpm check:fast` passes; no existing baseline changes.
- [x] The video pixel-lint failure is shown fixed (ET2): `comp lint --pixels
true` on a graded native-video composition exits 0 with pixels measured;
      command and report retained in `cg0-baseline.json`.

## CG1 — Color-science core and contract design

**Why:** the math must exist once, tested without a browser, before any GPU work;
and the three contract questions decide the shape of everything after.

**Scope**

- Create the pure package. Port from chroma-node with tests: types and ranges
  (as zod schemas and bounds), `.cube` and technical-LUT parsing, trilinear and
  tetrahedral interpolation, primaries and matrix construction, sRGB, BT.1886,
  PQ and HLG transfers. Remove per-stage clamps.
- Replace placeholder camera transforms with an explicit registry of
  `validated` and `unavailable` entries; nothing reports a transform it cannot
  perform.
- Decide and prove, with small spikes: the float grade stage (surface format,
  memory budget, quantization, dither), the parity rule (decision 3), and
  structured effect parameters (decision 4).
- Write the provenance record (ported file → chroma-node commit → license).

**Checks** (2026-11-20, `codex/color-grading-cg0-cg2`; numbers in
[CG1 results](./color-grading-cg1-results.json), decisions in
[CG1 decisions](./color-grading-cg1-decisions.md), provenance in
[`PROVENANCE.md`](../packages/color-science/PROVENANCE.md))

- [x] Every ported function matches its CG0 vectors within the stated
      tolerance (85 tests). chroma-node's BT.1886, PQ, HLG and Apple Log
      failed the vectors before porting and were rewritten from the
      specifications; its tetrahedral path was trilinear and its `.cube`
      parser ignored domains.
- [x] Neutral parameters are an exact identity for every operator in CG1
      (primary, CDL; identity LUTs within 1e-12).
- [x] `pnpm check:boundaries` passes with the new package; it imports nothing
      from DOM, Node or the renderer (enforced, with a DOM-free type check).
- [x] A written decision for each of the three questions, with spike evidence
      and the fallback taken or rejected: RGBA32F intermediates, one
      quantization, no dither (RGBA16F rejected); the approved parity rule,
      met by the spike (worst 1 code value, byte-identical repeat); flat scalar
      parameters for CG2–CG6 and builder lowering for CG9 (nested type
      deferred).
- [x] No rendering behavior changes; all existing baselines are unchanged.

## CG2 — Float grade stage and primary corrections

**Why:** this is the first slice that grades video, and it establishes the
unclamped pipeline that the remaining operators run in.

**Scope**

- Renderer support for a floating-point grade stage: float scratch surfaces
  inside the effect ownership and memory limits, one quantization on exit,
  correct handling of premultiplied alpha (grade straight color, preserve
  coverage). (As built: the pointwise CG2 run is one fused shader with
  float32 registers and no float surfaces; see the
  [CG1 decisions](./color-grading-cg1-decisions.md#1-float-grade-stage).)
- `grade.primary`: lift, gamma, gain, offset (RGB and master), contrast and
  pivot, saturation, hue rotation, color boost, shadows, highlights and midtone
  detail — including the five controls chroma-node declares but never evaluates.
- Temperature and tint as chromatic adaptation in linear light, replacing the
  RGB scale.
- `grade.cdl` (ASC CDL slope, offset, power, saturation, exact to the
  specification) and `grade.rgb-mixer`.
- All parameters animatable; works on video, sequence, image, precomp and
  adjustment layers.

**Checks** (2026-11-20, `codex/color-grading-cg0-cg2`; numbers in
[CG2 results](./color-grading-cg2-results.json); operators in
[float grade stage](./composition-effect-plugins.md#float-grade-stage-cg2))

- [x] Fixture: a value pushed above 1.0 by one operation is recovered by the
      next: gain 2 then 0.5 is exact on both backends (8-bit `color.exposure`
      loses 127 codes; chroma-node clamps every stage).
- [x] `grade.cdl` matches the ASC reference values within tolerance (1e-12 in
      float64; Canvas exact and WebGL2 within 1 on the renderer). Release 1.2
      is `clamp: 1`; the default `clamp: 0` is OpenColorIO's no-clamp style,
      so a default CDL is neutral inside a run (a recorded deviation in the
      CG2 results).
- [x] GPU matches the float64 reference within the approved parity bound on all
      CG0 fixtures; repeated renders are byte-identical (72 rows: Canvas 0,
      WebGL2 ≤ 1 with 32 channels at 1).
- [x] A 16-step gray ramp through ten stacked neutral-sum corrections shows no
      added banding compared with one pass (16/16 and 256/256 levels, max
      difference 0).
- [x] A graded native-video composition renders and exports through the existing
      path; effect versions appear in export metadata (both backends, 48/48
      frames, scene manifest `effectVersions`).
- [x] Existing `color.*` baselines unchanged.

_Deviation:_ midtone detail is spatial, not pointwise, and moves to CG13 so the
stage stays one fused pointwise pass.

## CG3 — Scopes, probes and machine-readable measurement

**Why:** a grade that cannot be measured cannot be verified, and an AI cannot
grade from a picture alone. This is the engine's eyes, so it comes early.

**Scope**

- Port `scopeAnalysis.ts` into `color-science`: luma waveform, RGB/YRGB/YCbCr
  parades, vectorscope with skin-tone line, RGB, hue and saturation histograms,
  CIE chromaticity, false color, exposure zones.
- `comp scopes`: JSON statistics per frame, frame range or region (luma
  percentiles, per-channel black and white points, clipped and crushed
  fractions, saturation distribution, hue histogram, neutral-cast estimate,
  skin-line deviation) and optional scope PNGs for people and vision models.
- `comp probe`: values at a point or region, before and after any stage of the
  layer stack, in encoded, linear, HSL and perceptual coordinates; suggested
  qualifier ranges for a sampled region.
- `comp grade diff`: before/after statistics, a split or side-by-side still, and
  a contact sheet across the clip.
- Output is deterministic and schema-validated so it can be diffed and tested.

**Checks** (2026-11-21, `codex/color-grading-cg3`; numbers in
[CG3 results](./color-grading-cg3-results.json); commands in the
[CLI README](../tools/still-shift-cli/README.md#color-measurement-scopes-probe-and-grade-diff))

- [x] Statistics on CG0 synthetic fixtures match analytically known values
      (12 tests: ramps, sweeps, primaries, skin line, chart neutrals at D65,
      false color, zones, pixel coordinates).
- [x] Scope JSON is byte-stable across reruns and validated by a schema (JSON
      and scope PNGs identical on rerun; `ColorScopesReportSchema`).
- [x] Probe before/after values match the float64 reference for a graded pixel
      (exact on Canvas, stage by stage).
- [x] Works on a native-video frame range within the existing media memory
      limits; over-budget requests fail with a clear diagnostic (batches of
      `mediaLimits.decodedFrameBytes`, identical results; `comp-scope-limit`).
- [x] Documented in the CLI README and generated reference (the generated
      skill; the composition reference covers fields, not CLI commands).

_As built:_ `comp scopes` embeds `comp color-stats`' statistics unchanged
(the measurement is now an accumulator with the same summation order). RGB,
YRGB and YCbCr parades are written as scope images (YCbCr added in the PR #78
review, F2); HDR scopes and CIE 1976 are not built; the probe reports the
renderer's 8-bit output per effect stage, not values inside a fused grade run.

## CG4 — Curves and tonal-range tools

**Scope**

- `grade.curves` with smooth monotone splines (not piecewise linear), master and
  per-channel, with a luminance-preserving option.
- Hue vs hue, hue vs saturation, hue vs luminance, luminance vs saturation,
  saturation vs saturation and saturation vs luminance curves.
- Three-range wheels (shadows, midtones, highlights) with adjustable range
  boundaries, zone-based exposure controls with falloff, and high/low soft clip
  with knee.
- Curves baked to float tables on the CPU for deterministic GPU evaluation.

**Checks** (2026-11-21, `codex/color-grading-cg4`; numbers in
[CG4 results](./color-grading-cg4-results.json); operators in
[curves and tonal ranges](./composition-effect-plugins.md#curves-and-tonal-ranges-cg4))

- [x] Identity curves are exact identities (the operator is dropped); spline
      evaluation matches reference vectors (SciPy PCHIP within 1e-12); no
      overshoot outside the control hull for monotone inputs (500 seeded
      curves). The three operators match independent NumPy/SciPy reference
      vectors (`grade-operators.json`, 12 cases, within 1e-9; added in the
      PR #78 review, F4).
- [x] Each hue/saturation curve changes only its target dimension on the sweep
      fixtures, within tolerance (measured with CG3): float64 < 1e-9;
      rendered off-target luma ≤ 0.0019 and radius ≤ 0.002 on in-gamut pixels
      (gamut-clipped pixels counted, not measured).
- [x] Hue curves are continuous across the 0°/360° wrap (float64 and both
      backends).
- [x] Animated curve points keep the existing ordering and point-count rules
      (the existing `curve` parameter; crossing x fails at its frame).

_As built:_ zone exposure is three zones, the same shadow, midtone and
highlight ranges as the wheels: `shadowExposure`, `midExposure` and
`highlightExposure` in stops, weighted by the ranges' adjustable boundaries
(`shadowEnd`, `highlightStart`) and one shared smoothstep `falloff`. More zones
(for example five or more HDR-style zones) and a falloff per zone are not
built; whether they are needed is an owner decision. The GPU reads baked
float32 curve tables bit-exactly through an RGBA8 texture.

## CG5 — LUT and CDL interchange

**Scope**

- LUT assets pinned by SHA-256: `.cube` 1D and 3D, domain bounds, optional
  shaper, sizes up to at least 65³, declared input and output spaces.
- `grade.lut` on the GPU with tetrahedral (default) and trilinear interpolation
  and an intensity control. Preview and export use the same kernel, closing the
  chroma-node mismatch.
- Bake a grade stack to `.cube` for use elsewhere; import and export ASC CDL
  (`.cdl`, `.cc`, `.ccc`).

**Checks** (2026-11-21, `codex/color-grading-cg5`; numbers in
[CG5 results](./color-grading-cg5-results.json); operators in
[LUTs and CDL interchange](./composition-effect-plugins.md#luts-and-cdl-interchange-cg5))

- [x] Identity LUTs of several sizes are identities within tolerance: 3D
      2–65, 1D and behind a shaper; float64 exact where nodes are k/2ⁿ, ≤ 5e-11
      otherwise (10-decimal text); 160 renders byte-identical to no effect.
- [x] GPU tetrahedral matches the CPU reference on random and edge samples
      (and trilinear, 1D, shaper, domain, intensity, 65³): 45 rows, Canvas = the
      float64 reference, WebGL2 ≤ 1 code value, repeats byte-identical.
- [x] Malformed, oversized or wrong-hash LUTs fail before rendering, with
      located diagnostics when the composition is read (no browser).
- [x] A baked `.cube` of a pointwise stack reproduces that stack within the
      stated tolerance (33³ ≤ 2 code values, 65³ ≤ 1; `grade.chroma` misses
      it when it raises chroma, see [T3](#t3--perceptual-chroma-operator)); a non-pointwise stack
      (any effect that is not `grade.*`, blur included) refuses to bake.
- [x] CDL round trip preserves values exactly (deviation from "exactly as
      text"): exact float64 values written as canonical shortest decimals, so
      `1.0000` re-exports as `1`; a re-export of an import is byte-identical.
      Correction ids that are not composition ids are renamed (`001` →
      `cdl-001`) and listed in the import report's `renamed` (PR #78 review,
      F5). Keeping the source spelling is an owner decision.

_As built:_ LUTs are `lut` assets bound through a new effect `assets` slot;
spaces accept only `legacy-srgb` until CG7; CE6 cell `catalogue-lut-grade`
(generated LUT) has its own baseline. Deviations are listed in the results.

## CG6 — Keys: qualifiers, windows and matte finesse

**Why:** secondary correction — changing only the sky, skin or one garment — is
most of what separates grading from filtering.

**Scope**

- A key on every grade operation: qualifier × windows × external matte.
- Qualifiers: HSL (ported), RGB, luma, and a sampled 3D key in a perceptual
  space built from picked samples.
- Windows from layer masks and shape paths, plus ellipse, rectangle and linear
  gradient conveniences; all animatable.
- External matte from a named layer slot (depth image, alpha, luma, a supplied
  matte sequence).
- Matte finesse: denoise, black and white clip, clean black and clean white,
  blur, shrink and grow, in/out ratio, invert, output gain and offset.
- Matte views (grayscale key, highlight, high contrast) in preview and CLI.

**Checks** (2026-11-21, `codex/color-grading-cg6`; numbers in
[CG6 results](./color-grading-cg6-results.json); contract in
[CG6 decisions](./color-grading-cg6-decisions.md); operators in
[Keys](./composition-effect-plugins.md#keys-qualifiers-windows-and-matte-finesse-cg6))

- [x] Qualifier keys on the hue and saturation sweeps match analytic masks:
      the float64 port equals masks written from the definition to 1e-12 on
      the sweep design values; rendered gray-key views on the 8-bit sweeps
      equal the analytic mask of each pixel's own HSV (12 cases: Canvas 0,
      WebGL2 ≤ 1 code). chroma-node's own qualifier matched on every
      chromatic pixel but selected every neutral pixel for a hue range
      containing red; fixed in the port.
- [x] The key is taken from the operation's input, not its output. As built,
      that input is the keyed segment's: the value entering the `grade.key`,
      evaluated once, selects every operation the key scopes, including a
      second or later one whose own input is the previous operation's output
      (stated in the decisions and the contract; tested: a key on orange scoping a 180°
      hue rotation grades the 3,776 orange pixels, and a key on the output
      would differ on 7,552 pixels).
- [x] Window edges match the existing mask rasterizer on shared fixtures:
      ellipse and rectangle windows (rotation, roundness, feather, expansion,
      fractional geometry) equal a solid layer carrying the same mask path,
      byte for byte on both backends (by construction: the renderer draws the
      window as that layer mask), on an untransformed layer and on a layer
      offset, rotated 20° and scaled 0.8 × 0.9 (window placement in layer
      space; added in review).
- [x] A matte-stability metric on the moving CG0 clip is reported per frame
      (`comp grade key`, and the CG6 browser group); finesse (denoise 2,
      clean black/white 1, blur 1.5) lowers the background key's
      frame-to-frame change away from the disc's edge by 25% (0.0043 →
      0.0032 mean) on both backends; over every pixel, true motion at the
      edge included, the drop is 11.6% (0.0093 → 0.0082). The fraction of
      changed pixels does not fall (0.120 → 0.121): blur spreads small
      changes.
- [x] A keyed correction leaves pixels outside the key byte-identical:
      1,647,554 key-0 pixels over 66 configuration × still × backend rows,
      opaque and translucent, 0 changed.

_As built:_ one `grade.key` effect scopes the grade operations after it in
its run (a CG9 serial node lowers to it); the matte is an optional layer
slot (`optionalLayers`). A key has no path window of its own: windows from
layer masks and shape paths come from a masked layer or a shape layer bound
to the `matte` slot and read by alpha (both tested against the matte as
rendered: Canvas exact, WebGL2 ≤ 1 code). The external matte has two
sources, alpha (`matteMode` 0) and luma (1): a depth image or a supplied
matte sequence is an image, video or sequence layer bound to the slot and
read by luma (or alpha), not a mode of its own; the linear gradient is computed, not rasterized
(deviation); CE6 cell `catalogue-key-grade` has its own baseline. Matte views
reach preview through the `view` parameter and the CLI through
`comp grade key --view`; the lab key editor is CG14.

_Follow-up, `grade.key` 1.1.0 (2026-12-10):_ CGT T2 found that a matte bound
to a key with an offset cannot hold a region, because the offset is added
after W · G · M (its skin key's 0.4 left 40% of the boost on the trousers).
`offsetMode` 1 scales the offset by W · G · M, so pixels outside the spatial
limits keep key 0. The question asked only about the matte; mode 1 also
scales by the window and gradient on purpose, because a 1.0.0 offset leaks
past them in the same way, and one rule for every spatial limit keeps a key
from holding through one limit but not another. Mode 0 stays the default and the 1.0.0 key, with the same
shader text. The CG6 browser group checks a protection key (inverted HSL,
gain 0.6, offset 0.4) on an alpha matte on both backends:

- mode 0 changes all 72,674 pixels outside the matte;
- mode 1 changes none of them;
- the 14,593 pixels fully inside are identical in both modes (8-bit output;
  the float64 key is identical bit for bit, the WebGL2 key is not read back);
- both modes match the float64 reference exactly.

This was the owner's decision 16.

## CG7 — Scene-referred input and working space

**Why:** log and 10-bit footage cannot be graded properly in an 8-bit
display-referred pipeline. This is the largest and riskiest milestone.

**Scope**

- Extend the media color contract beyond SDR BT.709: BT.2020 and P3 primaries,
  PQ and HLG, limited and full range, and author-declared camera encodings
  (metadata alone often cannot identify a log curve).
- High-bit decode: 10- and 12-bit sources to a 16-bit frame cache and float
  textures, within revised media memory limits.
- Input transforms validated against published specifications, in priority
  order to be confirmed: Apple Log, ARRI LogC3/LogC4, Sony S-Log3, Canon Log
  2/3, Panasonic V-Log, RED Log3G10, Blackmagic Film Gen 5, DJI D-Log, Fujifilm
  F-Log/F-Log2, Nikon N-Log.
- Composition-level working space: legacy (default), linear BT.709, ACEScct /
  ACEScg, and a wide-gamut log intermediate. `grade.color-space-transform` for
  explicit conversions inside a stack.
- Compositing rules for mixing graded scene-referred media with existing
  display-referred layers (text, shapes) are specified and tested.

**Checks**

- [x] Each transform round-trips and matches its published reference points;
      each has a provenance entry. Unvalidated transforms are rejected, not
      approximated. (Nine camera transforms into ACEScg within 2e-5 of
      OpenColorIO; round trips within 1e-10; PQ and HLG at the BT.2408
      reference white within 1%; the seven unavailable ones refuse.)
- [x] A 10-bit ramp decoded, passed through neutral grading and re-encoded at
      10 bits is lossless to the stated bound. (Bound: 0 code values. All 128
      samples of 11 CG0 ramps through the 16-bit cache and ACEScct; the
      re-encode is the published Y′ equation, since 10-bit delivery is CG8.)
- [x] A composition without color management renders byte-identically to
      before. (Composition baselines, CG0–CG6 and effect groups unchanged.)
- [x] Decode cache, live-frame and GPU memory stay within documented limits on
      the 4K fixture; over-budget cases fail before allocation.
- [x] A declared space that contradicts stream metadata produces a diagnostic
      (warning `comp-media-color-declared`).

Owner decisions (2026-11-23): ACEScct default working space, opt-in per
composition; no camera priority. Decisions, compositing rule and budgets:
[CG7 decisions](./color-grading-cg7-decisions.md); numbers:
[CG7 results](./color-grading-cg7-results.json).

## CG8 — Output transforms and 10-bit delivery

**Scope**

- Output transform per composition: target primaries and transfer, tone mapping
  and gamut compression from published references, with documented parameters.
- 10-bit delivery profiles (ProRes 422 HQ, 10-bit HEVC/H.264, 16-bit PNG
  sequence) with correct color tags, verified by the existing ffprobe output
  validation.
- A viewing transform for preview that never alters exported pixels.
- HDR mastering output stays [conditional](#conditional-future-work).

**Scope as decided (2026-12-01, [CG8 decisions](./color-grading-cg8-decisions.md))**

The owner decisions narrow the scope above; the scope lines are kept as
written so the change stays visible.

- One output target: SDR 100-nit Rec.709/sRGB, through either the CG7 `clip`
  exit or the ACES 2.0 output transform, with ACES 1.3 RGC as optional gamut
  compression. There is no per-composition choice of target primaries or
  transfer.
- The output transform applies to scene-referred sources (camera encodings,
  PQ, HLG), per layer before compositing. Display-referred sources keep the
  colorimetric exit.
- No new delivery profile. The existing `hevc10`, `prores422hq`,
  `prores4444` and `png16` profiles carry real high-bit pixels only on the
  direct path (one full-frame clip with pointwise grades); every other
  high-bit export carries the 8-bit composite and warns
  `comp-output-precision`. 10-bit H.264 is not added: `h264` stays 8-bit,
  and `hevc10` is the 10-bit delivery codec.
- A float compositor, which would give every composition high-bit output, is
  deferred.

**Checks** (merged 2026-12-02 as PR #92, 069883a5; numbers in
[CG8 results](./color-grading-cg8-results.json), checks as decided in
[CG8 decisions § 6](./color-grading-cg8-decisions.md))

- [x] Output tags match pixels on the high-bit profiles: `hevc10`,
      `prores422hq` and `prores4444` tags by ffprobe, and decoded pixels
      against `png16` on the ramp fixture. The decoded-pixel check was not
      rerun on `png8`, `h264` and `vp9alpha`: their paths are unchanged and
      stay covered by the existing output tests.
- [x] Tone-mapped and gamut-compressed results match reference vectors
      (ACES 2.0 and RGC against OpenColorIO 2.4.2, 346 samples, within the
      recorded bound); no negative or non-finite values reach the encoder
      (fuzzed).
- [ ] 10-bit output of a smooth gradient has measurably fewer unique-step
      artifacts than the 8-bit profile. **Missed as written, owner decision
      open:** the decided criterion was more than 256 distinct levels, and
      the CG0 S-Log3 ramp has only 124 source codes. The direct path keeps 97
      of them in `png16` (8-bit path: 69) and 82 luma levels in `prores422hq`
      (8-bit path: 69).
- [x] `pnpm release:check` scope is reviewed: CG8 adds no profile, so nothing
      joins the installed-package verification. Whether to add an installed
      high-bit export is an open owner decision.

Owner visual review of ACES 2.0 on authorized log footage has not happened
(needs [owner decision](#owner-decisions) 7).

## CG9 — Node graph and reusable looks

**To settle at entry (2026-12-02), before any code:**

- The scope below predates
  [CG1 decisions § 3](./color-grading-cg1-decisions.md), which chose the
  fallback: the builder lowers a `grade-1` graph to stacked atomic effects
  and adjustment layers, and a nested parameter type is revisited only if
  lowering cannot express a needed graph (parallel or layer mixing of keyed
  nodes). Rewrite this scope to say what is lowered and what, if anything,
  needs a nested type.
- Look 2 (`still-shift-look-2`, CGA2 A3) is the shipped look format. "Looks
  as standalone files with versions" extends or migrates it.
- State which lowered graphs keep the CG8 direct high-bit path. A key with a
  window, a matte, a gradient or matte finesse ends the pointwise run.

**Scope**

- `grade-1` document: serial nodes, parallel mixer, layer mixer with blend
  modes, key mixer, channel split and combine, shared nodes, per-node enable and
  mix. Nodes carry the CG2–CG6 operators and keys.
- A compiler that fuses consecutive pointwise nodes into one pass and caches
  node outputs under the existing graph identity.
- Looks as standalone files with versions, applied to layers or adjustment
  layers. Clip, group and timeline levels map to layers, precomps and adjustment
  layers.
- Path addressing, drivers, expressions and animation for node parameters.

**Checks**

- [ ] A serial graph equals the same operators as stacked atomic effects,
      byte-identical.
- [ ] Parallel and layer mixing match the float64 reference on fixtures.
- [ ] Cycles, dangling inputs and unknown operators fail validation with the
      owning node named.
- [ ] Fused and unfused compilation produce identical output; pass count and
      timings are recorded.
- [ ] One look file applied to two clips stays linked; a per-clip override is
      visible in the normalized JSON.

## CG10 — Grade lint and solvers

**Hana grading plan (2026-12-07): priority 2, for two rules only:**
skin-tone deviation in a declared region and shot-to-shot mismatch between
adjacent clips. The rest of CG10 is later.

**Already delivered (2026-12-02):** CGA2 A4 built white balance from a
neutral region (`--neutral-region`). A5 built guards on the median-luma jump
at a cut and on neutral drift within a shot; they run inside the per-shot
solve and are not yet `comp lint` rules. If CGT is approved, T1 delivers a
product-colour rule (a declared region against a target) and T4 the match to
a reference shot. CG10 starts from these and does not rebuild them.

**Scope**

- Grade rules in `comp lint`: clipped highlights and crushed shadows beyond
  policy, out-of-range delivery levels, gamut excursions, oversaturation,
  skin-tone deviation in a declared region, banding risk, key chatter, neutral
  drift over time, shot-to-shot mismatch between adjacent clips, LUT applied in
  the wrong declared space, and text contrast after grading (shared with ET3).
- Deterministic solvers that write editable parameters, never an opaque result:
  white balance from a neutral region, exposure and contrast to target
  percentiles, match to a reference frame or clip, and chart match from four
  given corners. Each returns the parameters and a residual report.

**Checks**

- [ ] Each rule has a passing and a failing fixture with measured values.
- [ ] Solvers recover a known applied cast, exposure offset and CDL on synthetic
      fixtures within stated residuals.
- [ ] Solver output is ordinary grade parameters that validate and render.
- [ ] Rules run on native video (requires the ET2 fix) within memory limits.

### CG10a — Skin and shot lint

The two rules the Hana plan asks for: skin that is off its target, and shots
that do not match across a cut. The other CG10 rules and all solvers stay later.

_Design (2026-12-24, approved by the owner the same day, written before implementation):_

**Why it is worth having.** `comp auto-color` checks its own result while it
solves. Nothing checks skin and tone across the shots of a finished Reel: one
graded by hand, assembled from separate clips, or changed after the solve. LST121
shows the gap. Tone matching (T4) brought the room shots within 0.016 median luma
at each cut, yet widened the skin gap at three of the five cuts. Skin distance
across each cut, mean a\*b\* of the skin core:

| Cut       | Ungraded (Δab) | Tone-matched (Δab) | Tone and skin matched, accepted by the owner (Δab) |
| --------- | -------------- | ------------------ | -------------------------------------------------- |
| S02 → S04 | 1.0            | 2.8                | 0.1                                                |
| S04 → S01 | 2.7            | 1.2                | 0.2                                                |
| S01 → S03 | 3.4            | 1.3                | 0.2                                                |
| S03 → S05 | 1.9            | 5.1                | 0.3                                                |
| S05 → S07 | 3.8            | 7.4                | 2.8                                                |

A whole-frame measure cannot see this, so skin and tone are separate rules.

**What the test on LST121 settled** ([evidence](./color-grading-cg10-results.json);
one Reel, one presenter):

- **Skin is selected by a matte, not by a box.** This departs from the plan's
  "declared region". A box fixed on the face in the middle frame differed from
  the skin matte by 1.1–12.0 Δab. With a skin-colour gate it still differed by up
  to 3.5, and it gave the wrong answer at cuts (1.0 where the matte reads 2.9,
  3.9 where it reads 1.1). The boxes were placed by a script, not by hand, so a
  careful hand-drawn box may do better. The presenter still moves out of it.
- **The measure is steady.** Within a shot, single frames stay within 0.65 Δab of
  the shot's mean. Five sampled frames give that mean within 0.08 Δab, three
  within 0.16. The rule samples five.
- **A feathered matte is good enough.** Compositions written by `auto-color` hold
  only the feathered copy. Its core reads within 0.07 Δab of the raw matte's.
- **Deliberate changes must be declared.** The studio shot S07 differs from S05 by
  0.20 luma, 15 % neutral and a saturation ratio of 0.28. That is the design of
  the Reel, not an error.

**Policy.** A new optional `shotColor` block in the `comp lint` policy. Shots come
from the policy's existing `shots`; no cuts are guessed. Without the block, lint
and its report are unchanged.

```json
{
  "shots": [
    { "id": "S05", "start": 0, "end": 72 },
    { "id": "S07", "start": 72, "end": 134 }
  ],
  "shotColor": {
    "footage": { "S05": "clip", "S07": "clip" },
    "skin": { "matte": "skin-matte", "target": [54.723, 13.77, 20.58] },
    "tolerance": {
      "skinTarget": 1.5,
      "skinCut": 1.5,
      "tone": { "luma": 0.03, "neutral": 0.04, "saturation": [0.85, 1.18] }
    },
    "waivers": [
      {
        "shot": "S07",
        "rules": ["tone-shot-mismatch"],
        "reason": "studio look"
      }
    ]
  }
}
```

The numbers under `tolerance` show the format only; they are not proposed bounds.

- `footage` names the graded layer of each shot. Shots left out, such as title
  cards, are skipped.
- `skin.matte` is a layer of the composition, hidden or not, as `auto-color`
  writes it. `skin.target` is the CIELAB of the presenter's reference still,
  which `auto-color` already reports. Without `target` only the cut rule runs.
- Each tolerance is optional. A missing one is measured and reported, and
  produces no finding.

**Rules**

| Code                 | Measures                                                                                                   | Reported beside it, never judged         |
| -------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `skin-target`        | Δab from the shot's skin to `target`                                                                       | ΔL\*, the same distance before the grade |
| `skin-shot-mismatch` | Δab between the skin of two neighbouring shots                                                             | ΔL\*, the same distance before the grade |
| `tone-shot-mismatch` | T4's three tone measures between two shots: median luma, neutral ratios, mean saturation; one finding each | The same differences before the grade    |

- **Before and after.** Each sample is measured with and without the layer's
  effects, as T1 does, so a finding says whether the clip or the grade caused it.
- **Lightness is never judged on skin.** T4 keeps each shot's own L\* on purpose.
- **Waivers** need a reason and are listed in the report. The shots on either side
  of a waived shot are then compared with each other. A tone waiver does not
  cover skin: the presenter should look the same in the studio.
- **Severity** is a warning, so lint still exits 0. A policy can raise it through
  the existing `severities`.

**Unmeasured is never a pass.** The report lists these as limitations:

- lint without `--pixels true`;
- a shot with fewer than 2,000 skin-core pixels over its samples (T4's floor). The
  cut rule then compares the nearest shots that do have skin;
- fewer than 5 % near-neutral pixels, for the neutral measure only (T4's floor);
- a visible adjustment layer with effects above the footage. The layer is
  measured alone, so that grade would be missed.

An unknown layer or shot, or a matte that is not opaque grey, is an error.

**Implementation**

- Evidence is gathered before the analysis and passed in, as the ET3 font check
  does (`withTextLegibilityFonts`). The rules are pure functions beside the other
  lint rules.
- Reused as they are: `keyInputComposition` and `renderLayerRegions` (T1's isolated
  source and graded renders), `productSampleFrames`, `skinCore`, `meanCoreLab`,
  `deltaAb` and `shotTone`. The matte is rendered as its own isolated layer, so
  trims and retimes apply to it as they do to the footage.
- New: the policy schema, the evidence step, the rules and report block, and reading
  shots in batches. `renderLayerRegions` returns every requested frame at once, and
  six shots of whole 1080×1920 frames before and after would be about 500 MB.

_Bounds, stated before measuring:_

- **Recovery:** on a synthetic two-shot clip with a known matte, skin offset and tone
  offset, every measure is within 0.1 Δab, 0.005 luma, 0.5 % neutral and 1 %
  saturation of the applied value.
- **Agreement:** on LST121 the rules give the table above within 0.2 Δab.
- **Memory:** at most 128 MiB of frame pixels held at once, whatever the shot count.

_Checks for this slice_ ([results](./color-grading-cg10-results.json), 2026-12-24):

- [x] Each rule has a passing and a failing fixture with measured values.
- [x] LST121, with `skinCut` set to 4 for the test: the tone-matched render is flagged
      at S03 → S05 and S05 → S07 only, and the accepted render nowhere.
- [x] A waived shot is reported as waived, its neighbours are compared, and its skin
      is still judged.
- [x] Every unmeasured case above appears in the report and none reads as a pass.
- [x] Reports without `shotColor` keep their bytes, and the rules run on native video
      within the memory bound.
- [x] Time on a six-shot 1080×1920 Reel is recorded: 118 s for the whole pixel lint of
      LST121 (422 frames), against 99 s without the rules.
- [ ] The owner's calibration is recorded, apart from the software checks.

_As built (2026-12-24, review fixes 2027-01-02):_ synthetic video recovers known
offsets within the bounds on both backends. LST121 agrees with the table within
0.17 Δab. The memory bound holds for what Node keeps of a batch (pixels, their base64
text and the skin cores), by calculation. The browser's copies and the message between
the processes come on top and were not measured. Differences from the design:

- The matte is drawn over black, as `grade.key` reads one, so a cropped matte or one
  with alpha works. Only a coloured matte is an error: channels may differ by 8 codes, as
  gray in lossy video does.
- A hidden matte that no effect reads has no prepared frames, so lint prepares it.
- More cases are listed as not measured or uncertain: footage that draws nothing on
  sampled frames, a matte placed differently from the footage, effects that are not
  colour effects, native 3D, and frames over about 9.3 million pixels.
- The grade is every effect on the layer, on its parents and, for a group or precomp,
  inside it. The design counted only the layer's own.
- A matte that shows other source frames than the footage is listed; when their sources
  have different lengths, its timing is listed as not checked.
- A skin tolerance without the matte or target it needs is an error.
- `comp probe` and `comp product-color` share a faster way of reading frames (2 ms
  against 211 ms to encode a 1080×1920 frame), with the same bytes.

**Calibration.** The recorded views cannot set a bound. The owner preferred the
skin-matched LST121, which still holds a 2.8 Δab step into the studio shot. They were
never asked which steps they can see. The proposed sheet follows decision 11: blind
pairs of neighbouring shots with the skin set 0–8 Δab apart, judged "same" or
"different", and a second set for tone. It uses existing footage and mattes and costs
nothing to make.

**Not in this slice**

- Skin hue spread and chroma rules (skin research S4), and every other CG10 rule.
- Any automatic fix. The finding points to `comp auto-color`'s matching.
- Drift that builds up in small steps over many shots. `skin-target` catches it for
  skin; nothing catches it for tone.
- A face-only measure. On LST121 the face and all visible skin gave different answers
  at S04 → S01 (4.6 against 1.1 Δab), from very few face pixels in S01. The slice
  measures all visible skin, as T4 matches it.

**Owner decision:** [19](#owner-decisions).

## CG11 — AI and code authoring surface

**Scope**

- Builder API in `@still-shift/motion` for grades, nodes, keys and looks, with
  source maps back to the program.
- A parametric looks library (original recipes with named, documented controls;
  no third-party LUTs).
- Generated reference sections and a `grade-with-still-shift` skill describing
  the loop: measure → propose → render → measure → lint → iterate.
- Blind trials: an AI is given footage and a written brief and must reach lint
  targets; record iterations, failures and the human review separately.

**Checks**

- [ ] Every operator and command is reachable from the builder and documented in
      the generated reference.
- [ ] Trial protocol and results recorded (as with
      `composition-ce10-skill-trials.json`), including failed attempts.
- [ ] No trial result is described as visual acceptance.

## CG12 — Tracking and object mattes

**Scope:** port the translation tracker as `comp track`, writing keys that a
window follows through existing constraints; add confidence and failure
reporting; then affine or planar tracking. Object mattes arrive as external
matte sequences; an optional local segmentation worker (like the depth worker)
is conditional on a model with an acceptable license.

_Status (2026-12-02):_ the matte slot that receives those sequences exists
(`grade.key`, CG6). The tracker is not started. The segmentation worker is
[CGT T5](#t5--segmentation-worker-conditional), gated on the
[T2 matte test](#t2--subject-matte-test-through-the-existing-matte-slot).

**Checks**

- [ ] Recovers a known synthetic motion within a stated pixel error; stops and
      reports instead of writing low-confidence keys.
- [ ] Tracked window output is ordinary keys, editable and deterministic.

## CG13 — Texture and finishing operations

**Hana grading plan (2026-12-07): priority 2, for midtone detail only**, so
pleats and fabric texture read at phone size. The rest of CG13 is by need.

**Scope:** key-aware blur, sharpen and midtone detail; spatial noise reduction;
grain, halation, glow and vignette inside the float stage, reusing existing blur
and noise kernels where they are exact. Temporal noise reduction is conditional.

**Checks**

- [ ] Each operation has a reference, parity within the approved bound, and
      correct bounds expansion.
- [ ] Grain is deterministic per frame and seed.

### CG13a — Midtone detail

The first slice, and the only part of CG13 in the Hana plan. Sharpen, noise
reduction, grain, halation, glow and vignette in the float stage stay by need.

_Design (2026-12-24, written before implementation):_

- **Effect:** `grade.midtone-detail` 1.0.0, the first `grade.*` operator that
  reads neighbouring pixels. Five scalars: `amount` (−1 to 2, neutral 0; −1
  removes the detail, 1 doubles it), `size` (1–32, default 6; the Gaussian σ
  in composition pixels), `edge` (0.01–0.5, default 0.06; the local contrast
  above which a change counts as an edge and is left alone), `shadowEnd`
  (0.01–0.5, default 0.15) and `highlightStart` (0.5–0.99, default 0.8).
- **Formula:** Y is BT.709 luma of the working codes entering the operator,
  clamped to 0–1. The base B is a self-guided filter (He, Sun and Tang, 2013)
  with Gaussian windows G: m = G(Y), s = max(0, G(Y²) − m²),
  a = s / (s + edge²), b = m · (1 − a), B = G(a) · Y + G(b). The output adds
  amount · w(B) · (Y − B) to R, G and B alike, so Cb and Cr do not change.
  w rises over 0–`shadowEnd` and falls over `highlightStart`–1 (Hermite).
- **Why not a plain blur:** on three frames of the owner's footage a Gaussian
  base glows around logos, collars and the presenter. On a 0.25/0.75 step at
  `amount` 1 it overshoots by 61 codes; the guided base, by about 5.
- **Highlights:** Flow footage is high-key (median luma about 0.72), so the
  weight stays full to 0.8 by default and still reaches cream fabric.
- **Coverage:** alpha never changes, so bounds do not expand. Each blur axis
  averages covered pixels only; a transparent pixel has no color to
  contribute. Frame edges clamp.
- **Keys:** `grade.key` scopes it like any operator. The neighbourhood is read
  from the operator's whole input frame, before the key mixes the result.
- **Run:** the value stays in float. The run's shader is evaluated up to the
  operator to write Y; eight blur passes and one slope pass follow on float32
  bits in RGBA8 textures (the CG6 finesse method); the fused shader then reads
  G(a) and G(b). A run without the operator keeps its shader text unchanged.
- **Not pointwise:** it cannot be baked to a LUT, predicted per color or run
  in the CG7 source stage or CG8 direct path. Each of those refuses it or
  hands it to the ordinary run; none may drop it silently.

_Bounds, stated before measuring:_

- **Parity:** Canvas equals the float64 reference on opaque pixels; WebGL2 is
  within one 8-bit code value (decision 3); repeats are byte-identical.
- **Reference vectors:** an independent NumPy implementation (direct 2D
  convolution on the opaque cases), within 1e-12.
- **Halo:** on a 0.25/0.75 step at the defaults and `amount` 1, the overshoot
  is at most 8 codes, and at most a fifth of a Gaussian base's.
- **Chroma:** Cb and Cr of unclipped pixels move by at most 1e-12 in float64.
- **Coverage:** alpha is byte-identical, and pixels next to a transparent area
  do not depend on the color stored there.

_Checks for this slice:_

- [x] Float64 reference, GPU passes, neutral identity and reference vectors
      within the bounds above. 24 cells: Canvas exact, WebGL2 within 1 code
      (91 channels at 1); rendered halo 7 codes against a bound of 8.
- [x] Every pointwise-only consumer refuses the operator or routes around it:
      bake, looks, the auto-color prediction, the source stage and the direct
      path. The op type has no per-color `apply`, so a new consumer does not
      compile until it decides.
- [x] Time per 1080×1920 frame recorded, with and without it: about 0.44 s at
      the default `size`, 0.03 s for a lone `grade.primary`. These are WebGL2;
      on Canvas, 2.9 s against 0.17 s (measured 2026-12-26).
- [x] Tried on the owner's footage; the owner's view of the look is recorded.
      _Tried 2026-12-24:_ jacket texture +24% at `amount` 1 and +11% at 0.5,
      with the mean color within 0.32 of a code. It also lifts compression
      artefacts and shimmer, and roughens skin unless a key holds it.
      _Owner, 2026-12-24,_ on four versions of one LST021 shot: "0.5 with skin
      held looks right".

[Results](./color-grading-cg13-results.json).

## CG14 — Lab grading workspace

**Scope:** a grading panel in `apps/lab`: viewer with split, wipe and reference
still; scope panels; node list; wheels and curve editors; qualifier picker; matte
view; look versions. It reads and writes the same grade data as code. Reuse
chroma-node renderer pieces (`scopeRender.ts`, viewer geometry, hooks) where they
fit.

**Checks**

- [ ] Every edit round-trips through the normalized composition JSON.
- [ ] Viewer pixels match export pixels for the same frame.
- [ ] Browser tests cover the panel; no change to non-grading lab sessions.

## CG15 — Parity proof and acceptance on authorized footage

**Scope:** on owner-supplied footage (at least one log 10-bit clip), apply the
same CDL, LUT and color-space transform here and in a reference grading
application, and compare decoded frames with a ΔE report. Then one complete
grade by a person and one by an AI, reviewed by the owner.

**Checks**

- [ ] ΔE statistics per clip recorded with the reference application version and
      settings; tolerance agreed before the run.
- [ ] Differences above tolerance are explained or filed, not averaged away.
- [ ] Owner review recorded separately from software results.

---

## Conditional future work

- HDR mastering delivery (HDR10, HLG) and HDR scopes.
- Temporal noise reduction and optical-flow tools.
- A hue-saturation mesh warper.
- Local segmentation model for object mattes (CGT T5, gated on the T2 matte
  test).
- Baking OpenColorIO configurations to LUT assets offline.
- A float compositor, which would give keyed, matted and multi-layer
  compositions high-bit output. Deferred by the owner in CG8. It needs
  high-bit sources to matter: on 8-bit sources the direct path does not
  visibly reduce banding.
- Dither at the 8-bit exit, only if banding is observed on a graded smooth
  area.

## Out of scope

- Camera RAW decoding (BRAW, R3D, ARRIRAW); transcode before authoring.
- Real-time playback guarantees and hardware control surfaces.
- Dolby Vision and other licensed mastering formats.
- Proprietary neural effects and third-party plug-in hosting.
- Merging the chroma-node application shell, licensing, telemetry or its CI.

## Risks

| Risk                                                           | Mitigation                                                                    |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Float GPU results differ across machines                       | Reference-first parity bound; CPU-baked tables; record GPU and driver         |
| A second pipeline regresses existing exact-parity effects      | Grade stage is additive; baselines checked at every milestone                 |
| High-bit decode multiplies memory and cache size               | Budgets revised and enforced before allocation in CG7                         |
| Incorrect camera transforms presented as accurate              | Registry of validated transforms only; provenance and vectors required        |
| Structured effect parameters do not fit drivers and lint       | Proven in CG1; builder-lowering fallback                                      |
| Scope too large for one stream of work                         | Stopping points after CG2, CG3, CG6, CG8; later milestones are independent    |
| Mixed-license or unlicensed LUTs and footage enter the package | Assets are user-supplied and pinned; nothing third-party committed unrecorded |
| Mattes of generated clips flicker or halo at the edges         | T2 tests this with outside mattes before any worker is built (T5 is gated)    |
| A listing photo is treated as the product's true colour        | T1 reports source and grade apart; tolerances are owner-calibrated inputs     |
| A tolerance is fitted to the grade it is meant to judge        | Bounds are set from owner-reviewed frames and the measured noise, before use  |

## Owner decisions

1. Approve CGA alone, or CGA plus a first stopping point in the larger plan.
   Decisions 2–9 are not needed for CGA.
2. Confirm ported chroma-node code enters this repository under GPL-3.0.
   **Decided 2026-11-20: approved** ("Approve both"); provenance per ported
   file records the chroma-node source commit.
3. Approve the bounded parity rule for the float grade stage (decision 3).
   **Decided 2026-11-20: approved** ("Approve both"): the float64 reference is
   authoritative, the GPU matches it within one 8-bit code value, repeat renders
   on one machine are byte-identical; existing effects keep their current
   parity (exact for the CGA three, within one code for the original ten).
4. Choose the default working space for color-managed projects (CG7).
   **Decided 2026-11-23: ACEScct** (ACEScg its linear companion), opt-in per
   composition.
5. Priority order of camera input transforms (CG7). **Decided 2026-11-23: no
   preference**; the nine validated transforms ship, the seven unavailable
   ones keep refusing.
6. Whether the lab grading workspace (CG14) is in scope.
7. Supply authorized log and 10-bit footage, and say whether reference renders
   from another grading application are available for CG15.
8. Priority against the pending editorial typography plan; ET2 is a shared
   dependency for pixel checks on video.
9. What happens to chroma-node afterward: archive, keep as a separate app, or
   later rebuild its UI on this engine.
10. Approve CGT, and its place before CG9 (proposed 2026-12-02).
    **Decided 2026-12-07: approved** ("approve CGT, start T1").
11. Calibrate the product-colour tolerance (CGT T1) on reviewed frames: which
    graded frames read as the product's colour, and which do not.
    **Decided 2026-12-08 (owner: "S04 up to D, S07 up to N"):**
    `addedDistance` pass ≤ 1.6, review 1.6–1.9, fail > 1.9; no bound on
    distance to the listing. Evidence: one Reel, cream trousers (LST121),
    16 crops; recalibrate for a product unlike it (darker, saturated). Still
    open: the graded a\* (peach) range, which this sheet could not separate
    from b\*.
12. Choose the tool that makes the test mattes for CGT T2, and approve its
    cost if it is paid. A local model needs its license checked. **Decided
    2026-12-08:** "use SAM 2.1 locally" (Apache 2.0 code and weights, free,
    on the owner's Mac). The retry was run (owner: "Yes, run the retry"),
    and T2 is recorded as a pass with deviation (owner: "Pass, with
    deviation").
13. CG8: revise the missed high-bit levels criterion or add a finer ramp;
    and whether `pnpm release:check` adds an installed high-bit export. Open.
    Not for Hana.
14. Visual review of the merged work: the CGA2 A6 default switch (including
    the 0.9 highlight knee), and ACES 2.0 on authorized log footage (needs
    decision 7). **A6 decided (2026-12-09): Solver 2 stays the default.**
    - Solver 2 beat the original on all 12 A6 clips.
    - In a blind four-way review of full graded frames, Solver 2 won 5 clips,
      Look 2 · 60% 4, Solver 1 2 and Solver 2 + A4 1.
    - The review gave no preference on the 0.9 highlight knee: Solver 2 + A4
      was neither best nor worst on the roll-off clips 8–10.

    Record: [A6 review results](color-grading-cga2-a6-review-results.json).
    ACES 2.0 on log footage is still open and is not for Hana.

15. Matte bounds after CGT T2. (a) Which edge-jitter bound T5's mattes must
    meet. (b) Whether T4's skin matching needs skin-edge evidence first: the
    added-edge-flicker measure on a skin-matted grade, since the skin mattes
    fail jitter and T2 graded no skin through a matte. On (a): The written T2 bound (median ≤ 0.5 px, p95 ≤ 1.0 px) fails for
    SAM 2.1, raw and motion-compensated; T2's pass replaced it, for T2
    only, with the added-edge-flicker evidence. Options: that evidence, a
    bound the measurement can resolve, or the written bound. (a) is open
    and needed at T5 entry; (b) was needed before T4's skin matching.
    **(b) decided (2026-12-09): yes.** T4's skin matching waits for the
    added-edge-flicker measure on a skin-matted grade. **Met 2026-12-11:**
    see the T4 skin-edge evidence and the owner's view ("Looks steady"), so
    T4's skin matching may start.
    **(a) decided (2026-12-11): adopt the proposed bound**
    ([T4 skin-edge results](./color-grading-cgt-t4-skin-edge-results.json),
    `candidateBoundFor15a`). A matte passes when the edge flicker it adds,
    at the 95th percentile of pixels on its worst frame, is at most 0.5 Δab
    under a 4 Δab correction, on every shot. This replaces the written T2
    pixel-jitter bound for T5.
    Two items the proposal lists as unchecked are still owed at T5 entry:
    - the same metric on T2's accepted trousers hold;
    - a rule for holds and for corrections other than a 4 Δab skin shift
      (above about 4 Δab, feather the matte, as the 8 Δab result shows).

16. A key offset that leaks through a matte. A 1.0.0 `grade.key` adds its
    `offset` after W · G · M, so a matte bound to a key with an offset
    cannot hold a region. CGT T2 found this with F1+'s skin key (offset
    0.4), which left 40% of the boost on the trousers, and held the product
    with an ungraded copy instead
    ([T2 results](./color-grading-cgt-t2-results.json), `method.hold`). The
    question was raised as question 4 of the
    [skin-tone research note](skin-tone-grading-research.md#6-open-questions-for-the-owner).
    **Decided 2026-12-09: fix it.** Done as
    `grade.key` 1.1.0 `offsetMode`, which also scales the offset by the
    window and gradient; see the CG6 follow-up for why.

17. T5 entry (2026-12-12, the owner chose to start T5 after T4 skin
    matching merged):
    - **Model:** SAM 2.1 is approved (Apache-2.0 code and weights, the
      model T2 tested). Weights download at runtime and never go in the npm
      archive.
    - **Finding skin without clicks:** MediaPipe's multiclass selfie
      segmenter (Apache-2.0; face-skin and body-skin classes) seeds SAM
      2.1's prompts, and SAM draws the edge and propagates through the
      shot. The rejected options were MediaPipe alone (coarser, and weaker
      on Monk tones 9–10 by its own model card) and owner clicks per shot.
    - **Scope:** skin mattes only. Product and garment mattes come later.
    - **Flicker measurement (added 2026-12-24):** torchvision's RAFT
      (`raft_large`) is approved for `comp matte-flicker`. Its code is
      BSD-3-Clause and its weights were trained partly on research datasets.
      It only measures; it never touches a rendered picture.

18. How a matte's edge flicker is judged (2026-12-12; this replaces 15(a)'s
    pass bound). The 15(a) number cannot be a verdict on its own. The
    trousers hold the owner accepted measures up to 1.45 Δab, the hands in
    the accepted T4 photo run up to 2.40, and a matte built to wobble
    1.72–2.43 Δab. **Adopted:**
    - The number is measured at the correction each shot actually gets.
      For a hold, that is the grade's own change in the held region.
    - A shot above 0.5 Δab (worst frame, 95th percentile) is flagged for
      the owner's visual review, with a close-up of the flagged region
      before and after. It is not failed automatically, and the owner's
      view is recorded apart from the number.
    - Mattes stay feathered for every corrected shot.

19. CG10a, the skin and shot lint ([design](#cg10a--skin-and-shot-lint)).
    **Decided 2026-12-24** (owner: "Build, no limits yet. Approve as drafted; rules
    report numbers until you judge the sheet"):
    - (a) The slice is approved, with skin selected by a matte. A Reel without a
      skin matte gets the tone rule only.
    - (b) No bounds ship. A rule without a tolerance reports its numbers and gives no
      finding. The calibration sheet is still to be made and judged.

Decisions 6, 7, 8 and 9 are also still open.
