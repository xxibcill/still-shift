# Film grain 2.0.0 — implementation plan

Drafted on 2026-12-08 from the [film grain research](./film-grain-research.md)
and the owner's answers to its open questions. G1–G6 are built on
`codex/film-grain-2`; see [Checkpoints](#checkpoints). Ordinary branch rules apply: start from
`main` as `codex/film-grain-2`, target the PR at `main`, verify locally (GitHub
Actions are prohibited).

## Owner decisions (2026-12-08)

| #   | Question         | Decision                                                                                                                                                                                                                                                                                                                                                                                                            |
| --- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Versioning       | Bump `stylize.grain` to **2.0.0 and replace 1.0.0**. The engine keeps one definition per effect id and documents do not pin versions, so every scene using grain gets the new look, and exports captured with 1.0.0 are rejected by `comp-effect-version`. This follows the rule in [composition-effect-plugins.md](./composition-effect-plugins.md) ("Change the semantic version when changing kernel behavior"). |
| 2   | Transparency     | Grain changes **only existing color**. Transparent pixels stay transparent and alpha is never changed.                                                                                                                                                                                                                                                                                                              |
| 3   | Motion blur      | Grain is **fixed for the whole frame**: every shutter sub-sample of a frame uses the same grain. See [Exposure hold](#exposure-hold), which is new behavior, not current behavior.                                                                                                                                                                                                                                  |
| 4   | Space            | **Screen space**, as now.                                                                                                                                                                                                                                                                                                                                                                                           |
| 5   | Size unit        | **Composition pixels**, the unit `stylize.fractal-noise` uses for `scale`. There is no separate render scale today, so this equals output pixels.                                                                                                                                                                                                                                                                   |
| 6   | Brightness curve | **Presets only**. A custom curve can be added in a later minor version.                                                                                                                                                                                                                                                                                                                                             |
| 7   | Band-pass        | **Included in 2.0.0**.                                                                                                                                                                                                                                                                                                                                                                                              |
| 8   | Dithering        | **Not part of grain**. Dithering, if wanted, becomes its own effect or export option later.                                                                                                                                                                                                                                                                                                                         |

## Effect contract: `stylize.grain` 2.0.0

The parameter names that already exist are kept, so existing documents still
validate. The meaning of `amount` changes, and the release notes must say so.
Numbers marked _tunable_ are starting points for the visual review in G6.

| Parameter   | Type and bounds | Default | Meaning                                                                                                                                                                                                                                                                                                      |
| ----------- | --------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `amount`    | scalar 0–1      | 0       | Grain standard deviation at the response peak, as a fraction of full scale. `amount = 1` gives σ = 0.1 (about 25.5 code values) _(tunable)_. 0 is an exact passthrough.                                                                                                                                      |
| `seed`      | integer 0–2³¹−1 | 1       | Hashed together with the frame number, never added to it. This removes the 1.0.0 collision where seed `s` at frame `e` equals seed `s+7919` at frame `e−1`.                                                                                                                                                  |
| `evolution` | scalar ±216000  | 0       | Each integer value gives fully new grain. Fractional values crossfade grain ⌊e⌋ into ⌊e⌋+1 with 256 weight steps, keeping variance constant.                                                                                                                                                                 |
| `size`      | scalar 0.5–8    | 1       | Grain correlation length: the σ of the shaping blur, in composition pixels _(bounds tunable after G6 timing)_.                                                                                                                                                                                               |
| `chroma`    | scalar 0–1      | 0       | Share of grain that is independent in each channel. 0 is monochrome. Variance is normalised so `amount` keeps its meaning.                                                                                                                                                                                   |
| `response`  | integer 0–2     | 1       | Brightness curve preset: 0 = flat, 1 = negative (strong in shadows and midtones, weak near white), 2 = print (strong in midtones, weak at both ends) _(curve points tunable)_. The contract has no enum type, so the preset is an integer code, like the 0/1 `skipUnchanged` switch on an existing built-in. |
| `bandpass`  | scalar 0–1      | 0       | Strength of subtracting a wide blur (σ = 4 × `size`) from the grain. This removes slow blotchy variation and makes grain crisper. Variance is renormalised.                                                                                                                                                  |

Definition flags change from `generatesContent: true` to
`generatesContent: false, preservesOpaque: true`, because of decision 2.

## Algorithm (integer-exact on both backends)

Every step is integer arithmetic in the same order in JS and GLSL ES 3.00
(`precision highp int`, `uint` wraps mod 2³² by spec). That is what lets
Canvas and WebGL match byte for byte. The existing
[noise effects](../packages/renderer-core/src/composition/render/noise-effects.ts)
already use the same fixed-point style and a 256-step evolution weight. Reuse
their conventions where possible.

1. **Key.** `key = pcg(seed, epoch, channel)` with `epoch = ⌊evolution⌋`,
   computed with a pcg-style mix (`Math.imul(...) >>> 0` in JS).
2. **White noise.** For each pixel, `h = pcg3d(x, y, key)`. Approximate a
   Gaussian by summing the eight bytes of its first two words (Irwin–Hall,
   n = 8; G1 chose 8 over 4 for closer Gaussian tails at no real cost),
   centred to zero mean. This avoids `log`/`cos`, which are not bit-exact
   across GPUs.
3. **Shaping.** A separable integer Gaussian blur with σ = `size`. The fixed-point
   kernel is computed once in JS and sent to the shader as a uniform array, with
   radius `⌈3σ⌉`. With `bandpass > 0`, a second separable blur with σ = 4 ×
   `size` is subtracted. Both are normalised by their exact Σw² so variance stays
   fixed. Intermediate sums must stay below 2³¹.
4. **Chroma.** Mix a shared field with per-channel fields by `chroma`, again
   normalising variance. When `chroma = 0`, only one field is computed.
5. **Crossfade.** When evolution has a fraction, compute grain for `epoch` and
   `epoch + 1` and combine them with weights from a 256-entry integer table of
   `(w0, w1)/√(w0² + w1²)`.
6. **Response.** A 256-entry integer table for each preset, indexed by luma
   (BT.709 weights in integers) of the unpremultiplied source pixel.
7. **Apply.** Unpremultiply, add `grain × response × amount` to each channel,
   round half up, clamp to 0–255, then premultiply again. Use the conventions of
   `colorEffectChannel` in
   [color-effects.ts](../packages/renderer-core/src/composition/render/color-effects.ts).
   Pixels with alpha 0 are skipped.

Coordinates are screen pixels (decision 4), and the kernel's origin is always 0.
`stylize.grain` does not set `usesLayerSpace`, so the graph renders it in scope
(screen) space on a surface aligned with the scope viewport. When a mesh
captures offscreen art, the effect carries an `EffectWindow`, and
`applyWindowEffects` crops that window back to a viewport-sized region before
running the effect (effect-window.ts). So surface pixel coordinates already are
screen coordinates. (The G1 note that G2 would pass the window offset as an
origin was wrong; G2 found the crop.) Because the noise is a hash of
coordinates, the blur reads past a surface's edges, so grain at a screen pixel
never depends on the surface's size or bounds.

**Limit (found in the PR #108 review):** a 3D layer's effects run on its local
raster, and a precomp's layers are drawn on the precomp's surface. Their grain is
fixed to that surface and moves with it, as in 1.0.0. The exposure hold keeps one
pattern, but motion blur still averages it over the movement: at 16 pixels per frame
and `size` 1, the standard deviation fell from 15.6 to 7.2 code values on both
backends. Grain on 2D layers and adjustments in the main composition kept 15.1. The
reference recommends a full-frame adjustment layer, which family scenes use.

## Exposure hold

Today the adapters bake `evolution = frame − active.start` as keys. Shutter
sub-samples evaluate at fractional times
([exposure.ts](../packages/renderer-core/src/composition/evaluate/exposure.ts)),
so 1.0.0's `floor` makes sub-samples before a frame's centre use the previous
frame's grain. CE4c rejected "central-frame-only grain during exposure" because
it differed from the reference at that time by delta 4 (dev log 2026-10-06).
Decision 3 now makes it the intended behavior, and 2.0.0 regenerates the
references anyway.

Mechanism (built in G4): a scalar effect property can set `exposureHold: true`
in its contract definition. `stylize.grain` sets it on `seed` and `evolution`,
the two values that choose the pattern. Every exposure path (fixed, adaptive
and scope cuts) goes through `mixExposure`
([exposure.ts](../packages/renderer-core/src/composition/evaluate/exposure.ts)).
`holdExposureTree`
([effects.ts](../packages/renderer-core/src/composition/evaluate/effects.ts))
replaces held values in each sub-sample's tree, precomps included, with the
frame's own evaluation. This is the same tree a render without motion blur uses,
so enabling motion blur never changes the grain. Effect inputs read the same
tree. `time.echo` history evaluates earlier times, so the graph builder holds
each echo to the same echo of the frame itself (added in the PR #108 review;
G4 held only each layer's own effects). Compositions without held values are
evaluated as before. It stays internal to built-ins for now; it is documented for
plugin authors only if a plugin needs it.

## Slices

Each slice ends with `pnpm check:fast` and the browser groups that exercise
grain (find them by grepping `tests/browser` for `grain`). Run the full
`pnpm check` only if the owner asks for it.

### G1 — Reference kernel and statistics

- Write a pure TS implementation of steps 1–7 in `renderer-core`. It is used by
  the Canvas backend and also serves as the test oracle.
- Unit tests:
  - The same seed gives the same bytes.
  - The seed collision is gone.
  - Mean shift is close to 0.
  - Measured σ is within tolerance of `amount × response`.
  - The autocorrelation length follows `size`, and `bandpass` reduces
    low-frequency energy.
  - Alpha 0 is untouched and alpha is never changed.
  - `amount = 0` is an exact passthrough.
- Confirm the surface coordinate mapping described above.

### G2 — Contract 2.0.0 and Canvas backend

- Make `stylize.grain` an effect plugin
  ([film-grain-effect.ts](../packages/renderer-core/src/composition/render/film-grain-effect.ts)),
  as the color and stylize effects are, and remove its Canvas and WebGL
  built-ins. Plugins take precedence on both backends.
- Until G3, WebGL reads the input back, runs the same kernel and uploads the
  result, so both backends stay byte-identical on every commit.
- Update the definition in
  [scene-contract effects.ts](../packages/scene-contract/src/composition/effects.ts),
  then regenerate the schema, the
  [composition reference](./composition-reference.md) and the native
  appearance closure.
- `paintFilmGrain` stays in `pixel-generators.ts` only for the frozen legacy
  oracle, which G5 switches over.

### G3 — WebGL2 backend

- Replace G2's readback with shader passes in the grain plugin
  ([film-grain-effect.ts](../packages/renderer-core/src/composition/render/film-grain-effect.ts)).
- Integer intermediates travel as offset 24-bit integers in RGBA8 textures
  (R32I targets are not available through the effect context).
- Keep the readback only as a fallback for frames that exceed the effect's
  scratch budget. (G6 removed it: the passes now run in strips that always fit.)
- The browser check `checkWebglFilmGrain` compares against the kernel byte for
  byte, and fails if a test size would use the fallback.

### G4 — Exposure hold

- Add the `exposureHold` contract flag, mark grain's `seed` and `evolution`,
  and apply it in `mixExposure`.
- Unit tests: every sub-sample of a frame carries identical grain, other
  values and effects still follow the sub-sample clock, precomps are covered,
  and still layers are unchanged.

### G5 — Adapters, oracle, docs and baselines

- Update the story, commerce and cinematic adapter mapping in
  [adapters/effects.ts](../packages/renderer-core/src/composition/adapters/effects.ts).
  The legacy `grain` type has only `amount` and `seed`, so the new parameters use
  their defaults. (G6 changed this: three times `amount`, at `size` 0.5.)
- Switch the legacy grain path in
  [legacy-effects-oracle.ts](../tests/helpers/legacy-effects-oracle.ts) to the
  G1 reference kernel.
- Update the [user guide](./user-guide.md), the compose and ask skills, and the
  catalogs that mention grain.
- Regenerate the composition baselines with `pnpm composition:baselines --write`
  and record the reason. Fixtures exist for darwin-arm64, linux-x64 and
  linux-arm64. The Linux sets need a Linux machine or container; if one isn't
  available, record that as deferred rather than claiming it passed.

### G6 — Performance and visual acceptance

- Time Canvas and WebGL at 1080p and 4K for `size` 1, 4 and 8, with and without
  `bandpass`. Set the `size` bound and the kernel radius cap from the results.
- Build an owner review sheet: 1.0.0 against 2.0.0 presets on a gradient, a dark
  scene, a bright scene and a moving shot with motion blur.
- Tune `amount` scaling and preset curves only from the owner's feedback.
  Software checks are not visual acceptance (AGENTS.md).

## Risks

- **Canvas cost.** Blur passes over full-frame ImageData in JS, doubled by
  `bandpass`, are the main performance risk. G6 sets the limits.
- **Baseline churn.** Every fixture that uses grain changes, across three
  platform sets.
- **Users of the published 0.1.0.** The grain look and the meaning of `amount`
  change. The changelog and release notes must say so, and old captured exports
  are rejected by `comp-effect-version`. The note is in
  [the next release's notes](./npm-release-next.md).
- **Patent.** Do not fit the blur to analytic Boolean-model statistics
  (US 2024/0312091 A1). Plain hash-plus-blur grain stays clear of that
  specific claim, but no clearance has been done.
- **Integer textures.** If R32I render targets are not available in the pinned
  headless Chromium, G3 falls back to recomputing hashes on the fly (more ALU,
  no intermediate). Decide this in G3.

## Not decided yet

- Whether to document `exposureHold` for plugin authors. G4 kept it internal to
  built-ins; revisit if a plugin needs it.

## Checkpoints

### 2026-12-12 — G1 reference kernel

- **Done:** [film-grain.ts](../packages/renderer-core/src/composition/render/film-grain.ts)
  implements steps 1–7 as a pure integer pipeline. `filmGrainPlan` does all the
  floating-point work once (kernels, normalisation, crossfade and chroma
  weights, keys, response tables); `filmGrainChannels` and `applyFilmGrain` use
  only 32-bit integer operations. Nothing is wired into the renderer yet, so
  1.0.0 output is unchanged.
- **Fixed-point layout:**
  - Each 1D kernel sums to 4096. Horizontal sums are rounded down by 2⁴ and
    vertical sums by 2¹⁴, so a blurred field is 64 × the weighted mean noise
    (|value| ≤ 65,280).
  - Normalisation is `(d · scale + 2^(shift−1)) >> shift`, with the largest
    shift that keeps the worst case within int32. Fields are clamped to ±8σ.
  - `filmGrainBounds` reports every stage's worst case, and a test asserts each
    one is within int32 at the parameter extremes.
- **Starting response curves (tunable in G6):**
  - flat = 1
  - negative = (0, 0.4), (0.35, 1), (0.7, 0.8), (1, 0.15)
  - print = (0, 0.15), (0.5, 1), (1, 0.15)
- **Results:** [composition-film-grain.test.ts](../tests/unit/composition-film-grain.test.ts),
  16 tests:
  - Frozen keys, noise, plan constants and field values: the byte target for G3.
  - Determinism, and the 7919 seed collision is gone.
  - σ within 5 % of 256 for size ≤ 2, and within 12 % for size 4–8, at every
    band-pass level. Means are within four standard errors.
  - Lag-1 autocorrelation matches exp(−1/4σ²) for size 1–4.
  - Band-pass cuts the spread of 32-pixel block means to about 0.4× (probe over
    4 seeds: 0.33–0.44).
  - Crossfade keeps σ, and 3.5 correlates with 3 at about 1/√2.
  - Chroma 0.5 gives a channel correlation of about 0.75.
  - Mid-grey mean shift over 8 seeds is −0.009 codes, and σ is within 10 % of
    `amount × 25.5`.
  - Alpha is preserved, transparent pixels are untouched, and `amount = 0` is
    a passthrough.
  - Crops with an origin match the full render.
  - `pnpm check:fast` passes: 495 files, 5,201 tests. No browser group was run
    because no renderer path changed.
- **Rejected:** fixed thresholds of 0.05σ for the mean and 0.15 codes for the
  mid-grey shift. Correlated grain has fewer independent samples, so these
  failed on ordinary sampling noise (single seeds vary by ±1.3 codes at amount 1).
  The tests now use standard errors and average over several seeds.
- **Risk found:** kernel weights use `Math.exp`, which is not guaranteed to be
  correctly rounded across JS engines. Canvas and WebGL stay identical because
  both read the same plan, but a different engine could round a weight
  differently. If that matters for exports across browsers, G2 can freeze the
  kernels as tables.
- **Next:** G2, the 2.0.0 contract and the Canvas backend.

### 2026-12-12 — G2 contract and Canvas backend

- **Done:**
  - `stylize.grain` is now 2.0.0 with `size`, `chroma`, `response` and
    `bandpass`, and `preservesOpaque: true` without `generatesContent`, because
    grain no longer adds content over transparent areas.
  - The new plugin renders Canvas by reading straight bytes back and recovering
    the stored premultiplied byte, using the half-up rounding the GPU color
    shader uses. WebGL temporarily runs the same kernel on read-back bytes.
  - The Canvas and WebGL grain built-ins, the 1.0.0 tile shader and its
    fixed-function blend cleanup are removed.
  - The composition reference and the native appearance closure are
    regenerated.
- **Coordinate finding:** the origin is always 0, because window effects crop
  back to the viewport. This corrects the G1 note; see the algorithm section.
- **Tests:**
  - Grain was removed from the WebGL built-in metadata tests (now 13 traces).
  - The 1.0.0 tile and blending checks were replaced by `checkWebglFilmGrain`:
    byte-exact against the kernel for 3 sizes × 4 parameter sets × layer and
    screen targets.
  - The pixel and WebGL references now use full 2.0.0 parameters (seed
    4294967295 became 2147483647, the contract maximum).
- **Results:**
  - `pnpm check:fast` passes: 495 files, 5,200 tests.
  - `test:browser:composition-webgl` passes (24 film grain checks).
  - `test:browser:composition-effects` stops at the frozen CE6 catalogue hashes.
    Only `catalogue-stylize-light`, the grain fixture, differs: 32 Canvas and
    32 WebGL frame hashes.
  - A rerun with `--write-ce6-baseline`, used only to get past that assertion,
    passes. Its grain pixel references match exactly: 10 native targets at
    maxDelta 0, and the adjustment cases at maxDelta 1, the same as every other
    treatment. All baseline files it wrote were restored.
- **Not run:** the adapter, legacy, family timeline and baseline groups. They
  compare grain scenes against the frozen legacy oracle or the baselines, and
  are expected to differ until G5.
- **Observed, unrelated to grain:** in the write-mode rerun, the Canvas hashes of
  `catalogue-transition` (a fixture with no grain) differed from the frozen
  baseline. The first, normal run matched them. _Corrected in G5: this is not
  variation. The original catalogue file is frozen, and the transition fix has
  its own versioned hash file that the normal run applies on top._
- **Risk carried to G6:** the kernel's typed arrays are not counted by managed
  render memory, and a full-HD frame with chroma, band-pass and a fractional
  evolution allocates on the order of 100 MB of transient fields.
- **Next:** G3, the WebGL2 shader that replaces the readback.

### 2026-12-12 — G3 WebGL2 shader passes

- **Done:** three integer shaders, with at most 7 compiled variants:
  - **Horizontal:** a pcg3d hash and Irwin–Hall noise convolved with the
    narrow or wide kernel. It writes `height + 2·radius` rows so the vertical
    pass needs no edge handling.
  - **Vertical:** finishes the narrow blur, subtracts the wide blur when
    band-pass is on, normalises, clamps to ±8σ, and crossfades with the first
    epoch's field when needed.
  - **Final:** recovers straight bytes with integer half-up rounding
    `(510·P + a) / 2a`, then applies the luma response, chroma mix, amount and
    rounding, and premultiplies back with `(2·S·a + 255) / 510`.
- **How data moves:**
  - Integers travel as offset 24-bit values in RGBA8 bytes.
  - Kernels and the response table are uploaded as two-byte table textures.
  - Float uniforms carry integers below 2²⁴, and keys are split into 16-bit
    halves.
  - Negative pixel coordinates are wrapped to two's complement explicitly,
    instead of relying on `uint(int)` conversion.
- **Budget:**
  - `effectScratchPixels`, `EFFECT_SCRATCH_SURFACES` and `EFFECT_SCRATCH_SIDE`
    moved to `effect-shared.ts` so the plugin uses the same limits as
    `EffectSurfaces`.
  - `filmGrainFitsGpu` estimates the peak. Heavy settings (size 8, chroma,
    band-pass, fractional evolution) use the shaders at 1920×1080 and the
    readback at 3840×2160. Light settings use the shaders at 4K.
- **Results:**
  - `test:browser:composition-webgl` passes: 24/24 film grain checks
    byte-exact on the shader path, and the Canvas-versus-WebGL grain entries
    both at maxDelta 0.
  - `pnpm check:fast` passes: 5,201 tests, including a new budget unit test.
- **Not measured yet:** shader timing compared with the readback, and the
  readback at 4K. Both belong to G6.
- **Next:** G4, the exposure hold.

### 2026-12-21 — G4 exposure hold

- **Done:**
  - `EffectScalar.exposureHold`, validated as a boolean when present.
  - `stylize.grain` marks `seed` and `evolution`, and no other built-in marks
    anything (a test scans every built-in definition).
  - `holdExposureEffects` runs in `mixExposure` for motion-blurred layers. It
    copies held values from the frame's own evaluation, recurses into precomps,
    and returns the sub-sample's own array when nothing is held.
- **Behavior change:** the family timeline test asserted that each shutter
  sub-sample carried its own `evolution`, which was the 1.0.0 behavior. It now
  expects the frame's value.
- **Results:**
  - [composition-exposure-hold.test.ts](../tests/unit/composition-exposure-hold.test.ts),
    4 tests. They show sub-samples at 9.625–10.375 all carry the frame-10 seed
    and evolution, while `amount`, the blur radius and position still vary.
  - `pnpm check:fast` passes: 496 files, 5,205 tests.
  - `test:browser:composition-exposure` passes (34 s).
- **Not covered:** no browser fixture combines grain with motion blur. Those
  scenes come from the commerce and story adapters, whose groups are already
  deferred to G5, where held grain should show up as part of the expected
  baseline changes.
- **Next:** G5, which covers adapters, the legacy oracle, docs and baselines.

### 2026-12-22 — G5 adapters, oracle, docs and baselines

- **Done:**
  - The adapters needed no code change: they already pass `amount` and `seed` and
    leave the new parameters at their defaults.
  - The legacy oracle applies the reference kernel at those defaults and holds the
    output frame's pattern for a whole exposure. `paintFilmGrain` had no users
    left and is removed.
  - `checkGrainExposureFrames` in the exposure group closes the G4 gap. It compares
    grain with motion blur, on an adjustment and on a moving layer, with an
    independent average, and fails if the check could not tell held from moving
    grain.
  - `commerce/atom-grain` is the only composition baseline item that uses grain.
    It was rewritten with `--write --only`; the other 175 items are unchanged.
  - The CE6 catalogue follows the transition precedent: the original file and PNGs
    stay frozen, and `darwin-arm64-grain-2.0.0.json` holds the new hashes for
    `catalogue-stylize-light` (all 32 frames change on both backends).
  - Grain is documented in the reference notes, user guide, plugin guide, commerce
    effects guide and the compose and ask skills.
- **Strength (for G6):** measured on flat gray at the same `amount`, default
  parameters. Grain standard deviation in code values, 1.0.0 → 2.0.0:

  | `amount` | luma 40      | luma 128     | luma 235     |
  | -------- | ------------ | ------------ | ------------ |
  | 0.045    | 3.49 → 0.82  | 3.32 → 1.09  | 3.52 → 0.42  |
  | 0.15     | 11.74 → 2.57 | 11.06 → 3.51 | 11.92 → 1.26 |

  Family scenes cap `amount` at 0.15 and the commerce demo uses 0.045, so their
  grain is now much fainter. Whether to rescale `amount`, or only the adapter
  value, is an owner decision for G6. Version 1.0.0 also pulled the average
  toward gray (40 → 46.7 at 0.15); 2.0.0 does not.

- **Results:**
  - `pnpm check:fast`: 496 files, 5,205 tests.
  - `composition-exposure`: all four grain cases at maxDelta 0.
  - `composition-effects`: passes without a write flag against the new file.
  - `composition-baselines`: 176 items, 36,061 frames, all match.
  - `composition-story-adapter` passes.
- **Finished after the commit:**
  - `composition-commerce-adapter` passes: 127 cases, 28,200 frames, 50 minutes.
    `commerce/atom-grain` is exact; four blur cases differ by at most 1.
  - `composition-cinematic-adapter` was stopped partway at the owner's request, so
    the group has no full pass. `threshold-push/effects-grain` had finished: exact
    on both backends, exports included.
  - A grain-only run of the remaining groups passes in about 5 minutes:
    - `composition-family-defaults --only commerce/atom-grain`: 240 frames, exact.
    - `composition-story-fixtures`, filtered to `component/story-state` and
      `effects-group-grain`: 192 frames per backend, exact on Canvas, maxDelta 2 on
      WebGL2 with `--webgl` (the scene also has focus blur; within the limits).
    - `composition-family-timeline`, `commerce-effects` and `composition-mesh`:
      complete groups.
    - `commerce-spatial --pixels-only`, which includes the grain active-window check.
- **Not run:** the non-grain cases of the filtered groups, the rest of the cinematic
  group, `composition-legacy-adapter`, `commerce` and `commerce-components`.
  `composition-webgl` last passed in G3; the grain kernel and shaders have not
  changed since.
- **Deferred:** the `linux-arm64` and `linux-x64` baselines. Docker was not running.
  They were already stale: they record the older `chromium-software-1` profile, so
  a partial write is refused and each needs a full regeneration.
- **Next:** G6.

### 2026-12-22 — G6 performance and review page

- **Problem found:** at 4K, `bandpass` or a heavy mix of settings exceeded the
  scratch budget and fell back to the JavaScript kernel: 2–41 s per frame, even on
  a GPU that runs the same shaders at 1080p in 11–87 ms.
- **Done:**
  - The shader passes run in horizontal strips that always fit the budget and the
    8192-pixel texture side. The readback fallback is removed.
  - The JavaScript kernel works row by row and keeps only the rows its blurs can
    reach. Working memory no longer depends on frame height: under 40 MB for the
    heaviest 4K settings, where whole fields needed over 1 GB, and under 200 KB at
    the 1080p defaults. The Canvas path counts it in managed render memory.
  - `scripts/composition/film-grain-benchmark.ts` times every case and hashes its
    output. Every case timed before and after is byte-identical: all 20 at 1080p
    (Canvas and pinned WebGL), 6 of 10 at 4K on pinned WebGL, and 13 of 20 on the
    GPU. 4K Canvas, and 4K WebGL at `size` 2, have no "before" run.
- **Timing**, milliseconds per frame after the change
  ([all results](./film-grain-g6-timing-results.json)). Another program was using
  the CPU, so the pinned columns are upper estimates:

  | Settings                                         | 1080p Canvas | 1080p pinned | 1080p GPU | 4K Canvas | 4K pinned | 4K GPU |
  | ------------------------------------------------ | ------------ | ------------ | --------- | --------- | --------- | ------ |
  | `size` 1 (default)                               | 34           | 32           | 3         | 132       | 120       | 2      |
  | `size` 4                                         | 64           | 71           | 3         | 249       | 278       | 8      |
  | `size` 8                                         | 106          | 125          | 6         | 413       | 501       | 9      |
  | `size` 8, `bandpass`                             | 501          | 598          | 11        | 1,908     | 2,628     | 45     |
  | `size` 8, `bandpass`, `chroma`, half `evolution` | 4,007        | 5,446        | 84        | 15,135    | 21,783    | 363    |

- **Size limit:** stays at 8. Size alone is affordable everywhere. The slow case
  needs `bandpass`, `chroma` and a fractional `evolution` together, on a software
  renderer; the reference documents that cost.
- **Rejected:** hashing the noise once into a texture instead of at every blur tap.
  It gives the same bytes but is 8–27% slower on the pinned renderer (two
  alternating runs each) and no faster on the GPU.
- **Results:**
  - The `check:fast` steps all pass: 496 files, 5,207 tests.
  - `composition-webgl` (40 byte-exact grain checks, including a two-strip frame),
    `composition-exposure`, `composition-effects`, `composition-family-timeline`
    and `composition-mesh` pass.
  - Grain-only runs pass: `composition-family-defaults` (`commerce/atom-grain`),
    `composition-cinematic-adapter --effects-only --smoke`, and the
    `composition-story-fixtures` grain case.
  - The Canvas speed checks caught a real cost. They divide by the legacy renderer,
    which uses the same kernel and got about 28% faster, and at size 0.5 the story
    case reached 1.27 and `commerce/atom-grain` 1.37 against the 1.25 limit. The
    Canvas effect now skips its alpha conversion for opaque and clear pixels and
    writes into its own input copy: 1.07 and 1.10. The WebGL story case is at 1.07;
    its own time did not rise (13.5 s before G6, 11.9 s after).
- **Review page:** `node --import tsx scripts/composition/film-grain-review.ts`
  writes `benchmarks/results/film-grain-2-review/index.html` (not committed). It
  compares any two looks on a gradient, a dark scene, a bright scene and a moving
  shot with motion blur.
- **Owner decision (2026-12-22):** existing family scenes use three times their
  `amount` and `size` 0.5, chosen from the review page. `stylize.grain` itself is
  unchanged, so native documents keep the 2.0.0 meaning of `amount`. The default
  negative curve stays. At the same source `amount`, midtones are back to the 1.0.0
  strength; shadows have about two thirds of it and near-white about one third.

### 2026-12-23 — PR #108 review fixes: speed

- **Done:** shutter samples of one frame share the grain fields. Each backend owns
  a bounded store for the length of an exposure
  ([exposure-share.ts](../packages/renderer-core/src/composition/render/exposure-share.ts));
  the first sample fills it and the rest only apply the grain. When the fields do
  not fit, each sample computes its own as before.
- **Output:** unchanged. The four motion-blurred grain cases stay at maxDelta 0,
  and `checkWebglFilmGrain` now also compares a filled and a reused store with the
  kernel, including the two-strip frame.
- **Timing**, median ms per 1080p frame at `size` 0.5 with an adjustment layer over
  one moving solid. The machine was busy, more so for the "before" runs. These came
  from a one-off script: the raw samples were not kept, and
  `film-grain-benchmark.ts` has no motion-blur case, so treat them as indicative:

  | Case                                   | Canvas | Pinned WebGL |
  | -------------------------------------- | ------ | ------------ |
  | Grain, no motion blur                  | 39     | 35           |
  | 16 samples, no grain                   | 201    | 33           |
  | 16 samples with grain, before this fix | 711    | 548          |
  | 16 samples with grain, after           | 468    | 367          |

  Applying the grain to each sample is the remaining cost.

- **Compared with 1.0.0:** grain is much slower on Canvas. The `commerce/atom-grain`
  baseline (1080×1350) went from 2.19 to 19.4 ms per frame. The 1.07 and 1.10
  ratios in G6 cannot show this, because the legacy oracle runs the same new kernel.
