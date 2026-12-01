# Color grading CG8: output transforms and high-bit delivery

Date: 2026-12-01. Milestone
[CG8](./color-grading-engine-plan.md#cg8--output-transforms-and-10-bit-delivery)
of the color grading engine plan, started from `main` `dfbb69d1` on
`codex/color-grading-cg8`. Numbers will be in the CG8 results file. Software
measurements are not visual acceptance.

Owner decisions (2026-12-01):

- **Precision path: "Direct path".** Output transform where scene values leave
  the working space; real high-bit pixels only for single-clip grading
  compositions, which bypass the 8-bit compositor; any other high-bit export
  warns that it carries 8-bit precision. A float compositor is later work.
- **Tone mapping: ACES 2.0** SDR 100-nit Rec.709 output transform.

## 1. Where the pixels are

CG7 chose a **source stage** ([CG7 decisions § 1](./color-grading-cg7-decisions.md#1-where-the-pixels-are-today)):
a video layer in a color-managed composition is converted and graded in
float64 on the CPU at source resolution, then leaves the working space through
the display transform (clip to 0–1, sRGB encode) as an RGBA8 frame that the
unchanged 8-bit compositor draws. Every layer leaves the working space at its
own boundary ([CG7 § 4](./color-grading-cg7-decisions.md#4-compositing-rule)).

Two consequences for CG8, measured on `main`:

1. **There is no "end of the pipeline" in float.** Values above display white
   are clipped per layer before compositing, so a tone-mapping output
   transform cannot run once on the finished frame without a float
   compositor.
2. **High-bit profiles carry 8-bit pixels.** `hevc10`, `prores422hq`,
   `prores4444` and `png16` receive the renderer's RGBA8 capture; the 16-bit
   path multiplies each byte by 257 (`createCompositionOutputConversion`). CG0
   recorded it: a 256-code ramp exported as `hevc10` keeps 256 levels.

The pinned Chromium 151 supports float16 2D canvases (`colorType:
"float16"`, `getImageData(..., { pixelFormat: "rgba-float16" })`) and
`EXT_color_buffer_float`, so a float compositor is possible on both backends.
It touches most of `renderer-core` (42 2D contexts, 37 image-data sites, the
8-bit parity rules of every existing effect). Deferred by the owner.

**What the direct path can and cannot do.** Extra levels exist only where the
source has them: a 10/12-bit camera, PQ or HLG source decoded to the CG7
16-bit cache. An 8-bit source (every Google Flow clip) graded in float and
written at 10 bits still has at most 256 input levels per channel; the direct
path then only removes the exit rounding, which does not visibly reduce
banding. Legacy single-clip compositions are still eligible (§ 4) because it
costs little and keeps one export path for single-clip grading.

## 2. Contract

`colorManagement` gains two optional fields:

| Field              | Values                               | Absent |
| ------------------ | ------------------------------------ | ------ |
| `outputTransform`  | `clip`, `aces-2.0-sdr-100nit-rec709` | `clip` |
| `gamutCompression` | `none`, `aces-rgc-1.3`               | `none` |

- `clip` is the CG7 display transform: working → linear BT.709 (Bradford
  D65), clip to 0–1, sRGB encode. Absent fields keep every CG7 render
  byte-identical.
- `aces-2.0-sdr-100nit-rec709` is § 3.
- `gamutCompression: aces-rgc-1.3` is the ACES 1.3 Reference Gamut
  Compression, applied to scene-referred sources right after the input
  transform (in ACES2065-1, as the OpenColorIO builtin LMT), before any grade.
  It brings camera values outside AP1 (saturated LED light, for example) back
  inside before grading and output.
- Both fields are rejected on a legacy composition (no `colorManagement`
  means no working space to leave).

**Where the output transform applies.** At the exit of the source stage of a
**scene-referred** source: a declared camera `encoding`, PQ (`smpte2084`) or
HLG (`arib-std-b67`). Everything else leaves the working space through the
CG7 colorimetric exit, unchanged:

- display-referred sources (`bt709`, `iec61966-2-1` transfer) in the source
  stage — they are already display-referred, and they keep CG7's exact 8-bit
  round trip;
- grade runs after the draw (display layers, and the part of a stack after a
  non-pointwise key), which enter from display and leave to display.

So "per composition" means one declared transform for every scene-referred
source in it. With one graded clip (the common case) this equals applying it
at the end; with several layers it is applied per layer before compositing,
which is the CG7 compositing rule, recorded rather than hidden.

No inverse output transform is needed in this design; ACES 2.0's inverse is
later work (it would let display-referred material enter an ACES-rendered
composition "invisibly").

## 3. ACES 2.0 SDR output transform

**Source.** Ported in float64 from OpenColorIO v2.4.2 (BSD-3-Clause),
`src/OpenColorIO/ops/fixedfunction/ACES2/{Transform.cpp,Common.h}` and the
builtin `ACES-OUTPUT - ACES2065-1_to_CIE-XYZ-D65 - SDR-100nit-REC709_2.0`
(`transforms/builtins/ACES.cpp`, `ACES2_OUTPUT::Generate_output_transform`).
Provenance goes in `packages/color-science/PROVENANCE.md` with the tag and the
licence notice. OpenColorIO is never a runtime dependency.

**Parameters** (the builtin's): peak luminance 100 cd/m²; limiting and
encoding primaries Rec.709 (D65); linear scale 1; no white scaling. Model
constants (CAM16 viewing conditions L_A = 100, Y_b = 20, dim surround; the
tonescale's n_r = 100, g = 1.15, c = 0.18, c_d = 10.013, t_1 = 0.04, r_hit
128–896; chroma and gamut compression constants) are copied with their names.

**Chain** (working → display):

1. working space → ACES2065-1 (CG7 conversions);
2. AP0 → AP1, clamp to [0, 1024] (the builtin's `8 × r_hit` bound at 100
   nits), → AP0;
3. the ACES 2.0 fixed function: JMh (CAM16-based), tonescale, chroma
   compression, gamut compression to the Rec.709 limiting gamut, back to
   linear Rec.709 (1.0 = 100 cd/m²);
4. clamp to [0, 1];
5. sRGB encode (D-colour: exports carry sRGB-encoded samples tagged BT.709,
   which players show as sRGB).

The builtin ends in XYZ D65; OpenColorIO's own `DISPLAY -
CIE-XYZ-D65_to_sRGB` converts the reference to step 5, so the reference chain
is OpenColorIO end to end.

**Tables.** The reach and cusp tables (360 hues plus two wrap entries), the
hue table and the upper-hull gammas are built once per parameter set, by the
same searches and tolerances as OpenColorIO, in float64. They are pure data:
cached per process, never per pixel.

**Reference vectors.** A new generator section (`scripts/color/`, pinned
OpenColorIO 2.4.2 as CG0) evaluates the full chain on: a grey ramp across
the scene range, Macbeth-like patches, the six cube corners at several
exposures, out-of-AP1 values, negatives and values above the clamp. The
float64 port must match within a bound **set from the measured float32
spread** of OpenColorIO itself; target: half a 10-bit code value (4.9e-4) of
encoded output. The bound and every miss are recorded, never widened
silently.

**Performance.** The source stage memoizes identical samples; ACES 2.0 costs
roughly 3 pow + 2 trig + 2 table lookups per new sample. Measured on the 4K
fixture and recorded; a lookup table is a later optimisation only if it meets
the same bound.
Measured 2026-12-02 (`scripts/color/cg8-stage-timing.ts`, Apple M5 Pro,
Node v22.23.1): one 4K frame takes 6324 ms through ACES 2.0
against 2143 ms for the CG7 clip exit (2.95×); 16-bit output
6407 ms, with RGC 7062 ms.

## 4. Direct high-bit path

**Eligible** (whole composition, decided before rendering): exactly one
layer; it is a video layer whose decoded size equals the composition size;
transform at identity for every frame (no move, scale, rotation, crop or
motion blur), opacity 1, normal blend, no masks or mattes; every enabled
effect is a pointwise `grade.*` effect that the source stage takes (in a
legacy composition: the leading pointwise run, computed by the float64
reference from the 8-bit decode). Time remapping and frame blending are
allowed only if the same frame sampler picks one source frame per output
frame. A legacy source whose probed pixel format carries alpha
(`yuva*`, `gbrap*`, `rgba*`, …) is not eligible: the legacy decode keeps
its alpha, and the 16-bit stage is opaque (review of PR #92, 2026-12-02).
Color-managed sources decode to opaque planes on both paths.

**Path.** For an eligible composition and a profile above 8 bits, frames are
computed by the same float64 source stage and quantized once to **16 bits**
(`round(v × 65535)`, clamped), then piped to the encoder as `rgba64le`; the
encoder's matrix and range conversion are unchanged. Alpha is opaque (65535).

**Equality guard.** Two checks keep the direct path one implementation
with the ordinary render. (1) The same stage writing 8-bit output equals the
ordinary render byte for byte on Canvas (in a legacy composition it equals
the float run's CPU reference), and within the float-stage parity bound (one
8-bit code) on WebGL. (2) The 16-bit output differs from that 8-bit output by
at most half an 8-bit code plus half a 16-bit code. Re-rounding the 16-bit
output to 8 bits is **not** required to equal the 8-bit render: double
rounding can move a value that sits within 1/514 of a code boundary by one
code (found while writing the tests, 2026-12-01).

**Not eligible + high-bit profile:** the export still runs at 8-bit
precision, as today, with the warning `comp-output-precision` naming the
first reason and frame (for example `layer "clip" is moved, scaled or
rotated (frame 0)`). Output bytes are unchanged.

**Wiring (2026-12-01).** `comp render` takes the direct path for an
eligible composition on a high-bit profile when `--transport` is omitted or
`raw_rgba` (it forces raw transport, since PNG transport carries 8-bit
frames). The page re-decides eligibility with its prepared LUTs and refuses a
mismatch: the export fails rather than falling back to 8-bit, because the
scene manifest and metrics already record `directOutput: true` and a silent
fallback would make them false. The same holds for the page's transparent
pixel check on a legacy source that the pixel-format probe let through
(review of PR #92, 2026-12-02). Each frame is only prepared
(`prepareFrame` makes its decoded source resident, under the same
managed-memory accounting), not composited: the 8-bit composite would be
discarded (review of PR #92, 2026-12-02), so the export statistics record
no compositor submissions for direct frames. The page then captures from
the resident decoded frame through the 16-bit stage and uploads
`rgba64le`. The worker expects 8 bytes per pixel and passes them to the encoder unchanged
(its high-bit input was already `rgba64le`). The scene manifest's
`outputProfile` and the export metrics both record `directOutput: true`.

**Measured on real exports** (S-Log3 10-bit ramp, ACEScct, ACES 2.0, one
grade; Canvas and WebGL2 identical, since the stage runs on the CPU for
both; `research/color-grading-cg8/browser-results.json`):

| Export                             | Direct                    | 8-bit path            |
| ---------------------------------- | ------------------------- | --------------------- |
| png16 vs png8, worst               | 0.001938 (bound 0.001968) | —                     |
| png16 distinct green levels        | 97                        | 69 (png8)             |
| prores422hq luma levels            | 82                        | 69                    |
| prores422hq vs png16, 10-bit codes | mean 0.28, worst 0.61     | mean 0.75, worst 2.53 |
| hevc10 vs png16, 10-bit codes      | mean 1.13, worst 6.34     | mean 1.27, worst 6.98 |

x265 at CRF 18 dominates hevc10's error, so its luma level count (329 against 328) proves nothing; the check compares mean error instead. Legacy clip
without effects: png16 equals png8 × 257 exactly.

## 5. Preview view transform

`comp preview --view clip | aces-2.0-sdr-100nit-rec709 | none` puts `view=`
on the preview URL; the lab page passes it to `createCompositionPreview` as
`viewTransform`, which reaches the render graph as an option. There it
replaces the composition's output transform on scene-referred sources only;
`none` shows working values unconverted, clipped to 0–1. Display-referred
sources are never affected.

**It cannot alter exported pixels**, by construction rather than by a hash
comparison: `comp render` rejects `--view` as an unknown option, the export
page never sets `viewTransform`, the preview's own export request carries
only the document and backend, and a composition cannot store a view (the
schema has no field for it). Checked by unit tests (graph and stage), the
CLI integration test, and a live preview of the S-Log3 ramp (green across
the ramp: default and `aces-2.0…` 0, 3, 85, 218, 253; `clip` 0, 26, 113,
255, 255; `none` 19, 45, 104, 162, 218).

## 6. Checks and fixtures

- **Transforms.** ACES 2.0 and RGC match the OpenColorIO vectors within the
  recorded bound; no negative or non-finite value reaches the encoder
  (fuzzed inputs including ±Inf, NaN, ±1e30).
- **Legacy and CG7 byte identity.** A composition without the new fields
  renders exactly as on `main` (composition baselines, CG0–CG7 groups).
- **Tags match pixels.** Every profile: ffprobe tags plus a decoded-pixel
  check on the ramp fixture (decode the export, compare to the expected
  values within the codec's bound).
- **High-bit levels.** A CG0 10-bit ramp through an eligible composition
  exported as `hevc10`, `prores422hq` and `png16` keeps more than 256
  distinct levels per channel (target: every source level), and the same
  stage writing 8-bit output equals the ordinary render (§ 4 equality guard;
  re-rounding the 16-bit output is not required to).
  **Missed as written (recorded 2026-12-02):** the S-Log3 ramp has only 124
  distinct source codes, so more than 256 levels cannot occur on it. The
  direct path keeps 97 of them in png16 (png8: 69) and 82 luma levels in
  prores422hq (8-bit path: 69). The criterion is not revised here; see
  `misses` in the [results](./color-grading-cg8-results.json).
- **Precision warning.** A non-eligible composition on a high-bit profile
  warns `comp-output-precision`; on an 8-bit profile it does not.
- **View transform.** The view changes the preview and cannot reach export (see § 5).
- **Release scope.** `pnpm release:check`'s installed-package verification
  covers any new profile behaviour (no new profile is planned).
