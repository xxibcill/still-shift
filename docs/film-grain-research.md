# Film grain research for `stylize.grain`

Date: 2026-12-08. This note is research only. It changes no code and makes no
implementation decision. Activity dates and licenses were read on this date
from the repositories' own LICENSE files, file headers and commit history.
Unless a claim is marked **inferred**, it comes from the cited source. Items
marked **not verified** could not be checked against a primary source.

## 1. Summary

- **Recommendation:** replace the 128×128 black-and-white tile with
  procedural grain that is integer-exact and shaped. Hash each pixel with a
  counter-based integer hash. Approximate a Gaussian with integer arithmetic,
  then give the grain spatial correlation (its "size") with a separable
  integer blur. Scale the grain with a luma response LUT and add it with zero
  mean to straight (unpremultiplied) display-encoded color. Every step can run
  in exact integer arithmetic in GLSL ES 3.00 and in JavaScript, so Canvas 2D
  and WebGL2 can match bit for bit. Evolution becomes continuous through a
  variance-preserving crossfade between integer grain frames.
- **The physical Boolean model** ([Newson et al. 2017](https://www.ipol.im/pub/art/2017/192/))
  is the most realistic model and does not depend on resolution. It is far
  from real time, though: the authors report 2.4 s for a 512×512 image with
  the parallel CPU pixel-wise algorithm. All of its open code is GPL. Use it
  as a reference for the look, not as the engine.
- **AV1 grain** ([AV1 spec §7.18.3](https://aomediacodec.github.io/av1-spec/#film-grain-synthesis-process))
  is bit-exact, integer-only and adapts to brightness. It is a good model for
  the luma scaling LUT and the seeding discipline. It works on a fixed sample
  grid, so it is not resolution-independent. Its patent grant only covers
  encoders and decoders.
- **Usable permissive code:** libplacebo's `film_grain_av1.c`, which is MIT
  (dual-licensed in its file header) and shows AV1 grain applied in GLSL; the
  dav1d and libaom grain synthesis code (BSD-2-Clause); InterDigital's VFGS
  (BSD-3-Clause-Clear, which explicitly grants no patent rights); and
  three.js, postprocessing and PixiJS, which are MIT/Zlib but whose grain is
  trivial and relies on hashes built on `sin`.
- **Copyleft, reference only:** darktable (GPL-3), the Newson IPOL and GPU code
  (GPL-3+), Natron SeGrain (GPL-2), Blender (GPL), cinegrain2 (GPL-3), mpv
  (GPL-2+ by default), G'MIC (CeCILL / CeCILL-C), and libplacebo's H.274 and
  common grain files (LGPL-2.1+).
- **Unusable:** Shadertoy shaders without an explicit license (the default is
  CC BY-NC-SA 3.0), lygia (Prosperity, noncommercial), and repositories with
  no license (Lesné's neural grain, haasn's mpv grain shaders).

## 2. Current still-shift implementation and its gaps

Files read:
[`pixel-generators.ts`](/Users/jjae/Documents/playground/still-shift/packages/renderer-core/src/pixel-generators.ts)
(`paintFilmGrain`),
[`webgl-effects.ts`](/Users/jjae/Documents/playground/still-shift/packages/renderer-core/src/composition/render/webgl-effects.ts)
(`case "stylize.grain"`),
[`render/effects.ts`](/Users/jjae/Documents/playground/still-shift/packages/renderer-core/src/composition/render/effects.ts),
[`adapters/effects.ts`](/Users/jjae/Documents/playground/still-shift/packages/renderer-core/src/composition/adapters/effects.ts),
[`scene-contract effects.ts`](/Users/jjae/Documents/playground/still-shift/packages/scene-contract/src/composition/effects.ts)
and [`composition-reference.md`](/Users/jjae/Documents/playground/still-shift/docs/composition-reference.md) ("Light, particles and grain").

**How it works:** the seed is `seed + floor(evolution) × 7919`, made unsigned
32-bit. An LCG (`state·1664525 + 1013904223`) fills a 128×128 tile. For each
texel, one state picks black or white (Canvas uses `random() < 0.5`, WebGL uses
the top bit) and the next state sets an alpha byte of `round(u·amount·255)`.
Canvas paints the tile as a repeating pattern with source-over. WebGL
evaluates the same LCG with jump-ahead in a fragment shader and composites
with fixed-function `ONE, ONE_MINUS_SRC_ALPHA`. The story and commerce
adapters bake `evolution = frame − activeStart`, so it advances by whole
frames.

**Gaps** (the first five confirm the brief; the rest are new):

1. **Lifts blacks and dims whites.** With grain value `v ∈ {0,1}` (p = ½) and
   alpha `a` averaging `amount/2`, source-over gives an expected output of
   `d + (amount/2)(½ − d)`. At `amount = 1`, black averages 25 % and white
   75 %; at `amount = 0.2`, black averages about 5 % (12.75/255). The effect
   is a contrast reduction toward mid-grey, not grain. (**Inferred** from the
   code by arithmetic.)
2. **Ignores brightness.** The same alpha distribution applies at every input
   level, and there is no response curve.
3. **No size, no color.** Grain is always one output pixel and monochrome.
4. **Depends on resolution.** The tile is in output pixels, so a 4K export has
   grain half the relative size of a 1080p preview.
5. **Visible repeat.** The period is 128 px in both axes, anchored at the
   target's origin. This is regular and easy to see on flat areas or under
   slow camera moves.
6. **Stepped evolution.** `floor(evolution)` gives no in-between states.
   Shutter samples before a frame's centre use the previous frame's grain and the
   rest use the frame's own, so an exposure averages two patterns. The CE4c
   shutter work kept that behavior ([dev-log 2026-10-06](/Users/jjae/Documents/playground/still-shift/docs/dev-log.md)
   rejected "central-frame-only grain during exposure").
7. **Seed collisions (new).** `seed + floor(evolution)·7919` is linear, so
   seed `s` at frame `e` is identical to seed `s + 7919` at frame `e − 1`. Two
   layers whose seeds differ by a multiple of 7919 show the same grain, offset
   in time. (**Inferred** from the code.)
8. **Weak generator (new).** Consecutive LCG states feed adjacent texels. The
   [JCGT hash survey](https://jcgt.org/published/0009/03/02/) shows LCG-based
   generators failing quality tests with visible banding (its Fig. 1a).
9. **Covers transparent pixels (new).** Source-over across the whole target
   adds grain alpha where the input is transparent. This matches the declared
   `generatesContent: true`, but it is a semantic choice that a film-grain
   model would usually not make. See the open questions.

## 3. Algorithm survey

### 3.1 Boolean-model grain (Newson, Delon, Galerne) and follow-ups

**How it works.** Grain is a union of discs whose centres follow a Poisson
process. The local intensity λ(y) is chosen so that the covered fraction
equals the normalised input grey level ũ ∈ [0, 1): `λ = log(1/(1−ũ)) / E[πr²]`.
Radii are constant or log-normal. The binary coverage is filtered by a
Gaussian of standard deviation σ, which models enlargement and vision. The
convolution is estimated by Monte Carlo: N random Gaussian offsets, the same
for every pixel. Because the model is continuous, it can be rendered at any
zoom, down to individual grains. It needs no blending, and grey level is
preserved in expectation.
[IPOL article §3–4](https://www.ipol.im/pub/art/2017/192/article_lr.pdf);
[CGF paper](https://onlinelibrary.wiley.com/doi/abs/10.1111/cgf.13159).

**Parameters.** Mean grain radius μr and σr/μr (in input pixels), output zoom
s, filter σ (default 0.8 output px), N Monte Carlo samples, and maximum radius
r_m at the 0.999 quantile.
[IPOL Table 1 and §4.5](https://www.ipol.im/pub/art/2017/192/article_lr.pdf).
The GPU code defaults to N = 800
([`film_grain_rendering_main.cpp`](https://github.com/alasdairnewson/film_grain_rendering_gpu)).
For color, the model is applied independently per channel (IPOL §5.2).

**Algorithms and cost.** The _grain-wise_ version keeps N binary images. The
_pixel-wise_ version regenerates the grains of each cell on demand from a
seeded per-cell PRNG and visits neighbouring cells, so it is embarrassingly
parallel. Complexity is O(mnN × cells × grains per cell). The authors call it
"far from being real-time": 40 s grain-wise and 2.4 s pixel-wise for a
512×512 grey image on a parallel CPU (IPOL §5.4). Other limitations they
state: sparse grains look wrong in dark areas, and the model cannot produce
"white grain" stocks such as Ilford Delta 3200.

**Determinism and GPU.** The pixel-wise algorithm is deterministic by
construction. The CUDA port uses a Wang hash of the cell coordinate to seed a
xorshift PRNG and draws Poisson counts by inversion
([`film_grain_rendering.cu`](https://github.com/alasdairnewson/film_grain_rendering_gpu)).
Porting it to GLSL ES 3.00 is mechanically possible, because the GLSL ES 3.00
spec guarantees highp `uint` arithmetic wraps exactly
([GLSL ES 3.00 §4.1.3](https://registry.khronos.org/OpenGL/specs/es/3.0/GLSL_ES_Specification_3.00.pdf)).
However, `log`/`exp` in the Poisson and log-normal draws only have bounded ULP
error, not exact results (§4.5.1), so matching Canvas bit for bit would need
lookup tables. **Inferred:** at 1080p with N ≈ 800, at least 4 cells and a few
grains per cell, the cost is on the order of 10¹⁰ operations per frame. That
is not real time in WebGL2 or Canvas. No GPU timing was found in a primary
source (**not verified**).

**Follow-ups.**

- _Gaussian approximation_ (SSVM 2017): derives the expectation and covariance
  of the filtered Boolean model and synthesises a Gaussian texture with them
  ([Springer chapter](https://link.springer.com/chapter/10.1007/978-3-319-58771-4_16);
  full text not read).
- _Zhang, Wang, Tian, Pappas, "Film Grain Rendering and Parameter Estimation"_
  (ACM TOG 42(4), 2023): analytic second-order statistics of the Boolean
  model, realised as filtered noise. The search abstract reports a six
  orders of magnitude speed-up
  ([DOI](https://doi.org/10.1145/3592127); the ACM page returned HTTP 403 and
  was not read directly). **Patent:** the authors list
  [US 2024/0312091 A1](https://patents.google.com/patent/US20240312091A1/en),
  "Real time film grain rendering and parameter estimation" (Northwestern
  University; filed 2024-03-18). It describes signal-dependent correlated
  noise filtered to match analytically derived Boolean-model statistics.
  Google Patents marks it as granted (US12705810B2), which Google itself
  flags as an assumption. This document did not verify the grant
  independently. No official code was found.
- _Neural Film Grain Rendering_ (Lesné, Gousseau, Ladjal, Newson; CGF 2025): a
  lightweight network with a texture-aware loss
  ([DOI](https://doi.org/10.1111/cgf.70076); abstract only, because the page
  returned HTTP 403). The code is PyTorch with **no license file**
  ([repo](https://github.com/Gwilherm-LESNE/Neural_Film_Grain_Rendering)).
  Network inference is not a sensible fit for bit-exact parity.

### 3.2 AV1 / AOM film grain synthesis

Source: [AV1 spec §7.18.3](https://aomediacodec.github.io/av1-spec/#film-grain-synthesis-process)
and the syntax and semantics sections, read from the
[spec source](https://github.com/AOMediaCodec/av1-spec).

- **PRNG.** A 16-bit LFSR. Each step XORs register bits 0, 1, 3 and 12 into
  bit 15, and `get_random_number(bits)` returns the top bits. It is seeded
  per frame from the 16-bit `grain_seed`, with the chroma planes seeded at
  `grain_seed ^ 0xb524` / `^ 0x49d8`. Each 32-row luma stripe re-seeds with
  `grain_seed ^ ((n·37+178)&255)<<8 ^ ((n·173+105)&255)`. libaom's encoder
  advances the seed per frame by `+= 3381`
  ([`encoder_utils.c`](https://aomedia.googlesource.com/aom/+/refs/heads/main/av1/encoder/encoder_utils.c)).
- **Grain template.** White noise is taken from an 11-bit index into the
  2048-entry `Gaussian_Sequence` table (σ ≈ 512, clipped to [−2048, 2047]).
  It fills a 82×73 luma template (44×38 for 4:2:0 chroma) and is shifted by
  `12 − BitDepth + grain_scale_shift`.
- **Autoregressive filter.** It is causal, with lag 0–3 (up to 24 luma
  coefficients). Coefficients are 8-bit with shift `ar_coeff_shift` 6–9
  (ranges [−2, 2) to [−0.25, 0.25)). The chroma AR includes one extra tap on
  co-located luma grain, which is how AV1 correlates chroma with luma.
- **Scaling function.** A piecewise-linear 256-entry LUT built from up to 14
  luma points (`point_y_value`, `point_y_scaling`) and up to 10 points per
  chroma plane, with integer interpolation. Grain is scaled by
  `scale_lut(intensity)` and shifted by 8–11 (`grain_scaling_minus_8 + 8`).
  The chroma index can mix luma and chroma (`cb_mult`, `cb_luma_mult`,
  `cb_offset`) or reuse the luma curve (`chroma_scaling_from_luma`).
- **Blocks and overlap.** The image is built from 32×32 luma blocks. Each block
  copies a crop of the template at a random offset (two 4-bit values give
  2·offset + 9). With `overlap_flag`, the two columns and rows at block seams
  are blended with weights (27, 17)/32 and (17, 27)/32, or (23, 22)/32 for
  subsampled chroma.
- **Blend.** Grain is added (`orig + noise`) in the decoded YCbCr code values
  and clipped to full or studio range.
- **Fit.** Every step is integer, so it is deterministic by design. A WebGL2
  port is plausible: generate the template and LUTs on the CPU in JS, upload
  them as textures, and run the per-pixel lookup, scaling and blend in the
  shader. libplacebo does exactly this (§4). **Limitations for still-shift
  (inferred):** the grain lives in sample units, with no size parameter and
  no resolution independence; evolution is a new seed per frame, with no
  continuity; and the spatial texture is limited to what a lag-3 causal AR
  can express.

### 3.3 H.264/HEVC/VVC film grain characteristics SEI and SMPTE RDD 5

- **The SEI message** (H.264 Annex D; generalised in
  [ITU-T H.274](https://www.itu.int/rec/T-REC-H.274), whose primary text was
  not read) signals `model_id` (0 = frequency filtering, 1 = autoregression)
  and `blending_mode_id` (0 = additive, 1 = multiplicative). It also signals
  per-component intensity intervals, each with model values (scale and
  horizontal/vertical cut frequencies), and `log2_scale_factor`. The field
  meanings here are as documented in FFmpeg's
  [`film_grain_params.h`](https://github.com/FFmpeg/FFmpeg/blob/master/libavutil/film_grain_params.h).
- **[SMPTE RDD 5-2006](https://pub.smpte.org/latest/rdd5/rdd05-2006.pdf)** (free
  PDF, read in full) makes this bit-exact. It allows only frequency filtering,
  additive blending, non-overlapping intensity intervals, at most 10 distinct
  cut-frequency pairs, and progressive content only. A database of 13×13
  patterns, each 64×64, is built once. Each pattern comes from Gaussian LUT
  values that are low-pass masked in the frequency domain and passed through
  a 64×64 integer inverse transform.
- **Per frame**, a 32-bit LFSR (x³¹ + x³ + 1) is seeded from a 256-entry seed
  LUT indexed by picture order count plus a per-colour offset. It is updated
  for each 16×16 area. Its top and bottom 16 bits give the offsets of an 8×8
  crop within the pattern, and bit 0 gives a sign flip. Each 8×8 block picks
  its pattern and scale from the block's mean intensity, so the scaling is a
  step function. A 3-tap filter deblocks vertical block edges, and the grain
  is added and clipped.
- **Patent notice:** the document states the technology may be subject to
  patent rights, licensed on RAND terms by the proponent (Thomson).
- **Fit.** It is deterministic. It is suitable for WebGL if the database is
  uploaded as a texture. However, per-8×8-block intensity selection creates
  block-structured strength changes, and the grain is tied to sample units.
  InterDigital's VFGS replaces the 8×8 average with per-sample LUT adaptation
  ([README](https://github.com/InterDigitalInc/VersatileFilmGrain)), which is
  closer to what an effect needs.

### 3.4 Shaped procedural noise

- **Filtered Gaussian noise.** White Gaussian noise, low-pass or band-pass
  filtered, matches grain's noise-power spectrum (NPS). Stephenson & Saunders
  filter white noise in the Fourier domain
  ([TPCG 2007](http://dx.doi.org/10.2312/LocalChapterEvents/TPCG/TPCG07/069-072),
  cited in IPOL §2.1). Oh et al. stress that spatial correlation is essential
  for realism (cited in the same section). darktable sums three simplex-noise
  octaves with weights it describes as fitted to the power spectrum of real
  grain scans
  ([`grain.c`](https://github.com/darktable-org/darktable/blob/master/src/iop/grain.c),
  GPL). The cinegrain2 README reports that plain blurred noise keeps too much
  coarse energy compared with scans, and that subtracting a wide blurred copy
  (a band-pass) matched ten scans better
  ([README](https://github.com/mr-berndt/cinegrain2), GPL; the author's own
  measurement, **not verified**).
- **Cost.** A separable blur costs O(taps) per pass per pixel. Lattice value
  noise or simplex noise costs a few hash calls per octave.
- **Blue noise.** It is useful for _dithering_: high-frequency error with no
  low-frequency clumps. Christoph Peters' tileable textures are CC0
  ([page](https://momentsingraphics.de/BlueNoise.html)). Real grain clumps and
  has its energy at low to mid frequencies (IPOL §2.1). Blue noise is
  therefore the wrong spectrum for grain, although it would help to dither the
  final 8-bit quantisation. Animating blue noise over time has its own
  pitfalls ([3D blue noise post](https://momentsingraphics.de/3DBlueNoise.html)).
  (**Inferred** that blue noise is a poor grain model.)
- **Per-channel correlation.** Natron's SeGrain mixes each channel's noise
  toward Rec. 709 luma by a `correlation` factor, and uses separate size,
  irregularity and intensity per channel
  ([`SeGrain.cpp`](https://github.com/NatronGitHub/openfx-io/blob/master/SeExpr/SeGrain.cpp),
  GPL-2). AV1 adds a luma tap to the chroma AR (§3.2).
- **Determinism.** GLSL ES 3.00 leaves the precision of trigonometric
  functions undefined. `exp` and `log` have ULP bounds, and `a*b+c` may or may
  not be fused (§4.5.1). Hashes of the form `fract(sin(x)·43758.5453)` (as in
  three.js `rand`, PixiJS `NoiseFilter` and the old LCG-style shaders) are
  therefore not reproducible across GPUs, and cannot match JavaScript. Integer
  hashes are exact. JCGT recommends `pcg3d` / `pcg4d` as high-quality
  multi-dimensional hashes and `xxhash32` for 3→1 hashing
  ([Jarzynski & Olano 2020 §5–6](https://jcgt.org/published/0009/03/02/paper.pdf)).
  The paper is CC BY-ND 3.0; reimplement the published algorithm rather than
  copying the supplemental code, whose license was not checked.

### 3.5 Brightness-dependent strength: negative versus print

- Kodak publishes RMS granularity as a curve against density for each layer.
  It notes that perceived graininess depends on scene content, colour and
  density, as well as processing and transfer
  ([VISION3 500T 5219 data sheet](https://www.kodak.com/content/products-brochures/motion-picture/KODAK-VISION3-5219-7219-technical-information.pdf)).
  The curve values were not transcribed (they are a chart).
- **Inferred from the Boolean model:** coverage p = ũ, and a binary field has
  variance p(1−p), so unfiltered grain is strongest at mid-grey and vanishes at
  0 and 1. The filtered covariance is more complex (SSVM 2017).
- **Negative versus print (inferred).** Grain forms in the negative's density.
  The print then maps negative density through its own S-shaped
  characteristic curve. Visible grain amplitude is roughly the negative's
  granularity times the local slope of the print curve. That slope is high in
  the midtones and compressed in the print's toe and shoulder, which are the
  deep shadows and highlights on screen. darktable models this directly: it
  adds noise in an "exposure" domain and maps it through a sigmoid _paper
  response_ whose midtone bias is a parameter, then stores the result as a 2D
  LUT over (noise, lightness) (`paper_resp`, `evaluate_grain_lut` in
  [`grain.c`](https://github.com/darktable-org/darktable/blob/master/src/iop/grain.c)).
- **Real titles vary.** The cinegrain2 README plots measured amplitude-vs-luma
  curves for six films that "have little in common". This is the author's
  analysis and was **not verified**, but it argues for an editable curve
  rather than a fixed bell. AV1's 14-point piecewise-linear LUT is the
  established, compact representation.

### 3.6 Color grain per channel

Color negative film has separate red, green and blue sensitive layers, so
independent grain per channel is a good approximation (IPOL §5.2). Kodak's
data sheet shows per-layer granularity curves. SeGrain presets labelled with
Kodak stock numbers use per-channel size and intensity, with blue typically
the largest and strongest
([`SeGrain.cpp` `gPresets`](https://github.com/NatronGitHub/openfx-io/blob/master/SeExpr/SeGrain.cpp)).
Whether those presets were measured was **not verified**. Blender's Film Grain
node exposes a grain _Saturation_ control
([manual](https://docs.blender.org/manual/en/latest/compositing/types/camera_lens_effects/film_grain.html)).
In practice there are two controls: how much grain is shared across channels
(luma grain) and how much is independent (chroma grain).

### 3.7 Working space, and adding versus multiplying

| Implementation                                                                                                          | Space                                       | Operation                                                               |
| ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | ----------------------------------------------------------------------- |
| AV1 ([spec](https://aomediacodec.github.io/av1-spec/#film-grain-synthesis-process))                                     | Decoded YCbCr code values (display-encoded) | Additive, scaled by a LUT on intensity                                  |
| H.274 / RDD 5 ([RDD 5](https://pub.smpte.org/latest/rdd5/rdd05-2006.pdf))                                               | Decoded code values                         | RDD 5: additive only. H.274 also signals multiplicative mode            |
| Newson                                                                                                                  | Normalised input grey levels                | No blend: the image _is_ the filtered grain coverage                    |
| darktable ([`grain.c`](https://github.com/darktable-org/darktable/blob/master/src/iop/grain.c))                         | Lab L ("non-linear, Lab, display-referred") | Additive in a sigmoid exposure domain via LUT                           |
| SeGrain ([`SeGrain.cpp`](https://github.com/NatronGitHub/openfx-io/blob/master/SeExpr/SeGrain.cpp))                     | Whatever the host passes                    | `pix + n·(pix·intensity + black)`, a mix of multiplicative and additive |
| PixiJS NoiseFilter ([`noise.frag`](https://github.com/pixijs/pixijs/blob/dev/src/filters/defaults/noise/noise.frag))    | Straight (unpremultiplied) color            | Zero-mean additive, then premultiplies again                            |
| three.js FilmShader ([`FilmShader.js`](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/shaders/FilmShader.js)) | Whatever the pass receives                  | `base + base·clamp(0.1 + noise)`: not zero-mean, so it always brightens |

**Inferred guidance:**

- Multiplicative grain in linear light makes grain proportional to
  brightness. It is strongest in highlights and absent in blacks, which looks
  like sensor shot noise, not a film print.
- Adding in a log or density domain and mapping through a print curve is the
  most physical option. It needs a defined scene-to-print transform that
  still-shift's display-referred 8-bit pipeline does not have.
- Additive, zero-mean grain in display-encoded values, with a brightness LUT,
  is what the codecs standardised. It approximates the print result in the
  output space and keeps the mean. Do it in straight color, not premultiplied,
  as PixiJS does, so that alpha does not scale the grain.

### 3.8 Avoiding visible repetition

- **Random crops of a template:** AV1 uses 32×32 blocks from an 82×73 template
  with 256 possible offsets, plus seam overlap. RDD 5 uses 8×8 crops from
  64×64 patterns with a sign flip and deblocking. Both trade a little
  repetition risk for a cheap, bit-exact pattern memory.
- **Random tile offsets** for a texture tile (a GPU texture plus a hashed
  per-tile offset) hide periodicity but add seam artifacts, unless the tiles
  are blended as in AV1. (**Inferred.**)
- **Hash per pixel (stateless):** with no period at all, any pixel at any frame
  can be evaluated independently, which supports random access and backward
  seeks. This is what pcg-style hashes give, at about 10–20 integer operations
  per call (JCGT §6). It also removes edge handling: a blur near a surface
  edge simply hashes the coordinates outside the surface.

### 3.9 Keeping grain consistent across resolutions

- Newson's model is resolution-free (§3.1).
- darktable divides coordinates by `min(width, height)`, so grain is defined
  relative to the image. When zoomed out, it supersamples the noise with a
  rank-1 lattice to filter it (`process` in
  [`grain.c`](https://github.com/darktable-org/darktable/blob/master/src/iop/grain.c)).
- SeGrain divides grain size by the host render scale
  ([`SeGrain.cpp`](https://github.com/NatronGitHub/openfx-io/blob/master/SeExpr/SeGrain.cpp)).
- cinegrain2 defines size at 2160p and says it attenuates fine grain at lower
  output resolutions (author's claim, not verified).
- AV1 and RDD 5 are tied to sample units; RDD 5 has no size parameter beyond
  the cut frequencies.
- **Inferred rule for a pixel-based procedural field:** set the grain
  correlation length in composition units (for example "size in px at render
  scale 1"), and scale the blur σ by the render scale. Statistics stay the
  same, but the exact pattern changes with resolution, because the hash runs
  on the pixel grid. When the grain is finer than a pixel, the averaged
  amplitude falls roughly in proportion to the size ratio. That attenuation
  should be applied on purpose, not left to aliasing.

### 3.10 Comparison

| Approach                                                           | Realism                                    | Cost per output pixel                      | Determinism                                      | WebGL2 fit                  | Canvas 2D fit                    |
| ------------------------------------------------------------------ | ------------------------------------------ | ------------------------------------------ | ------------------------------------------------ | --------------------------- | -------------------------------- |
| Current 128² B/W tile, source-over                                 | Poor: contrast loss, visible repeat        | Very low                                   | Exact (integer LCG)                              | Exists                      | Exists                           |
| Boolean model, Monte Carlo (Newson)                                | Highest; resolution-free                   | Very high (N≈800 × cells × grains)         | Exact with integer PRNG; `log`/`exp` need LUTs   | Not real time (inferred)    | Not practical                    |
| Boolean-model Gaussian approximations (SSVM 2017, ZWTP23)          | High at normal zoom                        | Moderate (filtered noise)                  | Possible                                         | Feasible                    | Feasible but slow                |
| Neural (Lesné 2025)                                                | High (paper claim)                         | Network inference                          | Not bit-exact across backends                    | Poor                        | Poor                             |
| AV1 AR template + 32×32 random crops + LUT                         | Good for coded video; tied to sample units | Low (LUT lookups); template built on CPU   | Exact by design                                  | Good (libplacebo precedent) | Good (integer)                   |
| H.274 frequency filtering / RDD 5                                  | Good; block-stepped intensity              | Low after DB build                         | Exact by design                                  | Good (DB as texture)        | Good                             |
| Hash white noise + separable integer blur + luma LUT (recommended) | Good; size-controllable                    | Medium (2 blur passes, about 4σ taps each) | Exact if integer end to end                      | Good (two passes)           | Feasible; cost needs measurement |
| Simplex/value fBm (darktable, SeGrain, glsl-film-grain)            | Good, organic                              | Medium (3D noise per octave)               | Float gradients: not bit-exact across GPU and JS | Good                        | Feasible, parity is hard         |
| Blue-noise texture                                                 | Wrong spectrum for grain; good for dither  | Very low                                   | Exact (texture)                                  | Good                        | Good                             |

## 4. Implementations

Status and licenses were checked on 2026-12-08. "Last activity" is the latest
commit touching the named file where it was obtained, otherwise the latest
repository push. **CL** marks copyleft licenses: do not copy their code or
derive from it; read them for ideas only.

| Project / file                                                                                                                                                                                                 | Algorithm                                                                                                                            | Language, GPU        | License (verified from)                                                                                                                                                                                     | Last activity                           | Flag                                              | Port to Canvas 2D + GLSL ES 3.0?                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | ------------------------------------------------- | ------------------------------------------------- |
| [Newson IPOL code](https://www.ipol.im/pub/art/2017/192/)                                                                                                                                                      | Boolean model (grain-wise and pixel-wise)                                                                                            | C++, CPU (OpenMP)    | GPL-3.0-or-later (IPOL software BibTeX entry)                                                                                                                                                               | v1.0 2016-10-20; README edit 2018-04-26 | **CL**                                            | Too slow; reference only                          |
| [alasdairnewson/film_grain_rendering_gpu](https://github.com/alasdairnewson/film_grain_rendering_gpu)                                                                                                          | Boolean model, pixel-wise                                                                                                            | CUDA                 | README says "GPL V3+"; no LICENSE file                                                                                                                                                                      | 2020-11-11                              | **CL**                                            | Too slow; reference only                          |
| [Gwilherm-LESNE/Neural_Film_Grain_Rendering](https://github.com/Gwilherm-LESNE/Neural_Film_Grain_Rendering)                                                                                                    | Neural grain                                                                                                                         | Python/PyTorch       | No license file (all rights reserved)                                                                                                                                                                       | 2026-02-03                              | **Unusable**                                      | No                                                |
| [libaom `av1/decoder/grain_synthesis.c`](https://aomedia.googlesource.com/aom/+/refs/heads/main/av1/decoder/grain_synthesis.c)                                                                                 | AV1 reference grain synthesis                                                                                                        | C, CPU               | BSD-2-Clause (LICENSE) + AOM Patent License 1.0 (PATENTS; covers encoder/decoder "Implementations" only)                                                                                                    | Repo 2026-12-08                         | Permissive                                        | Yes (integer); patent scope caveat                |
| [dav1d `src/filmgrain_tmpl.c`, `fg_apply_tmpl.c`](https://github.com/videolan/dav1d/tree/master/src)                                                                                                           | AV1 grain synthesis                                                                                                                  | C + SIMD asm, CPU    | BSD-2-Clause (COPYING, GitHub mirror; origin code.videolan.org was behind a bot check)                                                                                                                      | 2026-12-04                              | Permissive                                        | Yes, the C reference                              |
| [libplacebo `src/shaders/film_grain_av1.c`](https://github.com/haasn/libplacebo/blob/master/src/shaders/film_grain_av1.c)                                                                                      | AV1 grain: CPU-built grain, offset and scaling LUTs; GLSL apply (compute or fragment)                                                | C emitting GLSL      | **MIT** (file header; dual-licensed with LGPL-2.1+)                                                                                                                                                         | 2026-06-01                              | Permissive (this file)                            | Yes: best GPU reference for the AV1 approach      |
| [libplacebo `film_grain_h274.c`, `film_grain.c`](https://github.com/haasn/libplacebo/tree/master/src/shaders)                                                                                                  | H.274 grain, common glue                                                                                                             | C emitting GLSL      | LGPL-2.1+ (file headers)                                                                                                                                                                                    | Repo 2026-12-06                         | **CL** (weak)                                     | Reference only                                    |
| [FFmpeg `libavcodec/h274.c`](https://github.com/FFmpeg/FFmpeg/blob/master/libavcodec/h274.c), [`aom_film_grain*.c`](https://github.com/FFmpeg/FFmpeg/blob/master/libavcodec/aom_film_grain_template.c)         | H.274 (RDD 5) and AV1 grain                                                                                                          | C, CPU               | LGPL-2.1+ (headers; the AOM template also carries dav1d's BSD notice)                                                                                                                                       | 2026-10-20 / 2026-11-17                 | **CL** (weak)                                     | Use dav1d or the spec instead                     |
| [FFmpeg `libavfilter/vf_noise.c`](https://github.com/FFmpeg/FFmpeg/blob/master/libavfilter/vf_noise.c)                                                                                                         | Generic noise filter (not inspected beyond the header)                                                                               | C, CPU               | LGPL-2.1+ (header)                                                                                                                                                                                          | 2026-06-13                              | **CL** (weak)                                     | Not needed                                        |
| [InterDigital VFGS](https://github.com/InterDigitalInc/VersatileFilmGrain)                                                                                                                                     | Hardware model: H.274 frequency filtering and AR, AV1/AFGS1, per-sample LUT adaptation                                               | C                    | BSD-3-Clause-Clear (LICENSE; no patent grant)                                                                                                                                                               | 2026-06-04                              | Permissive, patent caution                        | Yes, integer                                      |
| [fraunhoferhhi/vvdec `source/Lib/FilmGrain`](https://github.com/fraunhoferhhi/vvdec/tree/master/source/Lib/FilmGrain)                                                                                          | VVC film grain synthesis, based on VFGS                                                                                              | C++ + SIMD           | BSD-3-Clause-Clear (LICENSE.txt; no patent grant)                                                                                                                                                           | 2026-12-01                              | Permissive, patent caution                        | Use VFGS instead                                  |
| [mpv](https://github.com/mpv-player/mpv)                                                                                                                                                                       | Delegates AV1/H.274 grain to libplacebo (`--vd-lavc-film-grain`, gpu-next only)                                                      | C                    | GPL-2.0+ by default, LGPL-2.1+ build option (Copyright file)                                                                                                                                                | 2026-12-06                              | **CL**                                            | Use libplacebo's MIT file                         |
| [haasn gentoo-conf `filmgrain.glsl`, `filmgrain-smooth.glsl`](https://github.com/haasn/gentoo-conf/tree/xor/home/nand/.mpv/shaders)                                                                            | Float permutation PRNG + rational Gaussian approximation; smooth version adds a compute-shader Gaussian blur                         | mpv user-shader GLSL | No license header, no repo LICENSE. A third party says a 2015 version was MIT (**not verified**)                                                                                                            | 2018-10-31                              | **Unusable** as is                                | Ideas only                                        |
| [mr-berndt/cinegrain](https://github.com/mr-berndt/cinegrain)                                                                                                                                                  | Luma-weighted bell curve, multi-scale value noise, chroma layer                                                                      | mpv GLSL             | MIT (LICENSE), but the README says its PRNG derives from LGPL libplacebo work                                                                                                                               | 2026-09-24                              | Provenance unclear                                | Ideas only                                        |
| [mr-berndt/cinegrain2](https://github.com/mr-berndt/cinegrain2)                                                                                                                                                | Band-passed noise, 5-zone luma equaliser                                                                                             | mpv GLSL             | GPL-3.0 (LICENSE)                                                                                                                                                                                           | 2026-10-12                              | **CL**                                            | Ideas only                                        |
| [three.js `FilmShader.js`](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/shaders/FilmShader.js) / [`FilmNode.js`](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/tsl/display/FilmNode.js) | `sin`-hash noise, brightening blend                                                                                                  | GLSL / TSL           | MIT (LICENSE)                                                                                                                                                                                               | 2026-07-13                              | Permissive                                        | Trivial; not bit-exact                            |
| [pmndrs/postprocessing `NoiseEffect`](https://github.com/pmndrs/postprocessing/blob/main/src/effects/glsl/noise.frag)                                                                                          | `rand(uv·(1+time))`, default SCREEN blend                                                                                            | GLSL                 | Zlib (LICENSE.md)                                                                                                                                                                                           | 2026-11-22                              | Permissive                                        | Trivial; not bit-exact                            |
| [PixiJS `NoiseFilter`](https://github.com/pixijs/pixijs/blob/dev/src/filters/defaults/noise/noise.frag), [`OldFilmFilter`](https://github.com/pixijs/filters/tree/main/src/old-film)                           | `sin` hash, zero-mean additive on straight color                                                                                     | GLSL / WGSL          | MIT (LICENSE)                                                                                                                                                                                               | 2026-12-01 / 2026-12-07                 | Permissive                                        | Trivial; alpha handling worth copying             |
| [mattdesl/glsl-film-grain](https://github.com/mattdesl/glsl-film-grain)                                                                                                                                        | 3D simplex/periodic noise, frame as z; README suggests luma-based falloff                                                            | GLSL (glslify)       | MIT (LICENSE.md)                                                                                                                                                                                            | 2016-03-11                              | Permissive                                        | Float noise; parity is hard                       |
| [sarathsaleem/grained](https://github.com/sarathsaleem/grained)                                                                                                                                                | Random Canvas tile animated with CSS translate keyframes                                                                             | JS + CSS             | MIT (LICENSE)                                                                                                                                                                                               | 2024-06-11                              | Permissive                                        | Uses `Math.random`, so not deterministic          |
| [ashima/stegu webgl-noise](https://github.com/stegu/webgl-noise)                                                                                                                                               | Simplex and classic noise                                                                                                            | GLSL                 | MIT (LICENSE)                                                                                                                                                                                               | 2025-04-27                              | Permissive                                        | Float; parity is hard                             |
| [patriciogonzalezvivo/lygia `distort/grain`](https://github.com/patriciogonzalezvivo/lygia)                                                                                                                    | Grain helper (not inspected)                                                                                                         | GLSL/HLSL/MSL/WGSL   | Prosperity 3.0.0 (noncommercial) / Patron (LICENSE.md, README)                                                                                                                                              | 2026-10-24                              | **Unusable** (not open source for commercial use) | No                                                |
| [darktable `src/iop/grain.c`](https://github.com/darktable-org/darktable/blob/master/src/iop/grain.c)                                                                                                          | 3-octave simplex fitted to scan spectra, paper-response LUT                                                                          | C + OpenCL           | GPL-3.0-or-later (header, LICENSE)                                                                                                                                                                          | 2026-11-02                              | **CL**                                            | Ideas only                                        |
| [G'MIC `fx_simulate_grain`](https://github.com/GreycLab/gmic/blob/master/src/gmic_stdlib.gmic)                                                                                                                 | Scanned grain samples (`gmic_grain.gmz`) + random-phase texture synthesis + blend modes                                              | G'MIC script         | Dual CeCILL-C / CeCILL 2.1 (file header, COPYING); grain data license not verified                                                                                                                          | Filter 2016-08-02; repo 2026-12-07      | **CL**                                            | No                                                |
| [Natron SeGrain (openfx-io)](https://github.com/NatronGitHub/openfx-io/blob/master/SeExpr/SeGrain.cpp)                                                                                                         | Per-channel 3D fBm, time as z, correlation, `pix·intensity + black`                                                                  | C++                  | GPL-2.0-or-later (header)                                                                                                                                                                                   | 2026-12-08                              | **CL**                                            | Ideas only                                        |
| [Natron `filmgrain-natron.frag.glsl`](https://github.com/NatronGitHub/openfx-misc/blob/master/Shadertoy/presets/default/filmgrain-natron.frag.glsl)                                                            | `mod`-based float hash                                                                                                               | GLSL                 | Copied from Shadertoy `4sXSWs` with no license header (Shadertoy default applies); repo is GPL-2.0                                                                                                          | Repo 2026-12-07                         | **Unusable**                                      | No                                                |
| [Blender Film Grain node / VSE modifier](https://docs.blender.org/manual/en/latest/compositing/types/camera_lens_effects/film_grain.html)                                                                      | Presets by gauge and ISO; softness, acutance, coarseness, patchiness, saturation, luma bias, Animated (implementation not inspected) | C++/GLSL             | GPL (Blender COPYING)                                                                                                                                                                                       | Repo 2026-12-08                         | **CL**                                            | Parameter ideas only                              |
| [Peters blue noise textures](https://momentsingraphics.de/BlueNoise.html)                                                                                                                                      | Void-and-cluster blue noise                                                                                                          | PNG data             | CC0 (page)                                                                                                                                                                                                  | 2016                                    | Public domain                                     | Dither only                                       |
| [JCGT pcg3d / pcg4d](https://jcgt.org/published/0009/03/02/)                                                                                                                                                   | Integer hash                                                                                                                         | Paper pseudo-code    | Paper CC BY-ND 3.0; supplemental code license not checked                                                                                                                                                   | 2020                                    | Reimplement                                       | Yes, exact in both                                |
| Shadertoy shaders                                                                                                                                                                                              | Various                                                                                                                              | GLSL                 | Default CC BY-NC-SA 3.0 unless the shader states otherwise ([terms, archived 2024-01-01](https://web.archive.org/web/20240101004745/https://www.shadertoy.com/terms); the live page was behind a bot check) | —                                       | **Unusable** by default                           | Only if it carries an explicit permissive license |

## 5. Recommendation

**Adopt hash-based shaped grain: integer white noise, a separable integer
Gaussian blur, a luma response LUT and a zero-mean additive blend in straight
display-encoded color.** Use AV1's piecewise-linear scaling and its per-frame
seeding as models, and Newson / Boolean-model renders as the visual reference.
Do not port codec code or adopt the Boolean model as the runtime.

### Parameter sketch (proposal, not decided)

| Parameter   | Proposed meaning                                                                                                                                                                                                         |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `amount`    | 0–1. Grain standard deviation at the response peak, as a fraction of full scale (for example 1 → σ = 0.1). Changing its meaning requires a new effect version.                                                           |
| `size`      | Grain correlation length (blur σ) in composition pixels at render scale 1. Values below about 0.5 output px attenuate amplitude in proportion instead of aliasing.                                                       |
| `chroma`    | 0–1. Share of grain that is independent per channel. 0 means monochrome. Mix with variance normalisation so that `amount` keeps its meaning.                                                                             |
| `response`  | A small piecewise-linear curve over luma, with default points for shadows, midtones and highlights (for example 0.35 / 1 / 0.35). Store it as a 256-entry integer LUT, as AV1 does.                                      |
| `seed`      | Integer. Hash it into the key, `pcg(seed, frame)`, never add it linearly. That removes the 7919 collision.                                                                                                               |
| `evolution` | Continuous. Integer steps give fully new grain, as with film. Fractional values crossfade grain frames ⌊e⌋ and ⌊e⌋+1 with variance-preserving weights `(w0·g0 + w1·g1)/√(w0²+w1²)`, read from a quantised integer table. |

### Keeping Canvas and WebGL identical

1. **Integer hash per pixel and frame.** For example `pcg3d(x, y, key(seed, frame))`,
   using `Math.imul(...) >>> 0` in JS and highp `uint` in GLSL. Declare
   `precision highp int`, because the fragment default is mediump (GLSL ES
   3.00 §4.5.4).
2. **Gaussian from integers.** Sum four bytes of the hash (Irwin–Hall, n = 4)
   instead of Box–Muller, which would need `log`, `sqrt` and `cos`, none of
   which are bit-exact.
3. **Integer separable blur** with a fixed-point kernel computed in JS and sent
   to the shader as a uniform array. Normalise variance by the exact Σw².
   Keep sums below 2³¹. On WebGL this is two passes into an integer or RG32I
   intermediate, or recomputing hashes on the fly. On Canvas, use typed arrays.
4. **Integer response LUT and crossfade table**, shared byte for byte.
5. **Apply to unpremultiplied bytes.** Round half up, then premultiply again,
   following the conventions already used in
   [`color-effects.ts`](/Users/jjae/Documents/playground/still-shift/packages/renderer-core/src/composition/render/color-effects.ts)
   (`colorEffectChannel`). On Canvas, use `getImageData`/`putImageData`, as the
   color effects do, instead of a pattern with source-over.
6. **Test parity with exact byte equality** on seeded fixtures across seeds,
   fractional evolutions, sizes and alpha edges. Also run statistical checks:
   mean shift close to 0, σ against `amount × response`, and the
   autocorrelation length against `size` at two render scales.

### Main risks

- **Canvas cost.** Two blur passes per channel over full-frame ImageData in
  JS could be slow at 1080p and above. Measure before choosing defaults.
  Small sizes can use short kernels.
- **Shutter interaction.** With continuous evolution, averaging subframe
  samples mixes different grain fields and lowers grain amplitude near frame
  boundaries. The current `floor` behaviour keeps subframes identical within
  a frame. Decide which rule applies under motion blur (open question 3).
- **Clipping bias.** Zero-mean noise clipped at 0 or 1 still raises black or
  lowers white slightly. A response near 0 at the extremes limits this
  (**inferred**).
- **Visual acceptance.** Software checks cannot judge whether the grain looks
  like film. Comparison renders against Boolean-model output or real scans
  need the owner's review, per AGENTS.md.
- **Patents (not legal advice).**
  - The Zhang et al. patent (US 2024/0312091 A1, shown as granted) covers
    filtered noise fitted to analytic Boolean-model statistics. Fitting the
    blur to the Boolean-model covariance specifically should be reviewed
    before anyone implements it.
  - AOM's royalty-free patent grant covers only encoder and decoder
    implementations, so it may not reach a standalone grain effect.
  - RDD 5 carries a RAND patent notice, and the VFGS and vvdec licenses
    expressly grant no patent rights.
  - Generic hash-plus-blur grain is long-standing practice (for example
    Stephenson & Saunders 2007), but this research did no clearance.
- **Compatibility.** Existing fixtures depend on `stylize.grain` 1.0.0 pixels.
  A changed algorithm needs a version bump or a new effect id, and refreshed
  goldens.

## 6. Open questions for the owner

1. Should this be a new version of `stylize.grain` (2.0.0, with 1.0.0 kept for
   old fixtures) or a new effect id?
2. Should grain affect only existing color, so that transparent pixels stay
   transparent as in a film-grain model, or keep generating content over
   transparent regions as 1.0.0 does?
3. Under motion-blur shutter sampling, should grain stay fixed for the whole
   exposure (the current behaviour) or evolve continuously within it?
4. Should grain be in screen or surface space, as now, or attached to the
   layer, so that it moves with a panned layer? The story adapter currently
   treats grain as screen space.
5. Which reference defines "size": composition pixels at render scale 1, or a
   fraction of frame height? Does the renderer have a preview render scale
   that should feed into it?
6. Is an editable response curve wanted, or only a few presets (for example
   negative-like, print-like and flat)?
7. Is a band-pass option worth its cost (subtracting a wide blur, the
   cinegrain2 observation)? It would add a third blur pass.
8. Should the effect add blue-noise dithering of the final 8-bit output
   (CC0 textures), which is separate from grain?

## 7. Sources

Papers and specifications

- Newson, Faraj, Delon, Galerne, _Realistic Film Grain Rendering_, IPOL 7 (2017): [article page](https://www.ipol.im/pub/art/2017/192/), [PDF](https://www.ipol.im/pub/art/2017/192/article_lr.pdf)
- Newson, Delon, Galerne, _A Stochastic Film Grain Model for Resolution-Independent Rendering_, CGF 36(8), 2017: [Wiley](https://onlinelibrary.wiley.com/doi/abs/10.1111/cgf.13159)
- Newson et al., _Analysis of a Physically Realistic Film Grain Model, and a Gaussian Film Grain Synthesis Algorithm_, SSVM 2017: [Springer](https://link.springer.com/chapter/10.1007/978-3-319-58771-4_16)
- Zhang, Wang, Tian, Pappas, _Film Grain Rendering and Parameter Estimation_, ACM TOG 42(4), 2023: [DOI](https://doi.org/10.1145/3592127); patent [US 2024/0312091 A1](https://patents.google.com/patent/US20240312091A1/en); author page [wjxway.github.io](https://wjxway.github.io/)
- Lesné, Gousseau, Ladjal, Newson, _Neural Film Grain Rendering_, CGF 2025: [DOI](https://doi.org/10.1111/cgf.70076)
- Stephenson, Saunders, _Simulating film grain using the noise-power spectrum_, TPCG 2007: [DOI](http://dx.doi.org/10.2312/LocalChapterEvents/TPCG/TPCG07/069-072)
- AV1 Bitstream & Decoding Process Specification: [HTML](https://aomediacodec.github.io/av1-spec/), [source repo](https://github.com/AOMediaCodec/av1-spec)
- SMPTE RDD 5-2006, _Film Grain Technology — Specifications for H.264 | MPEG-4 AVC Bitstreams_: [PDF](https://pub.smpte.org/latest/rdd5/rdd05-2006.pdf)
- ITU-T H.274: [recommendation page](https://www.itu.int/rec/T-REC-H.274) (text not read)
- Khronos, _OpenGL ES Shading Language 3.00_: [PDF](https://registry.khronos.org/OpenGL/specs/es/3.0/GLSL_ES_Specification_3.00.pdf)
- Jarzynski, Olano, _Hash Functions for GPU Rendering_, JCGT 9(3), 2020: [page](https://jcgt.org/published/0009/03/02/), [PDF](https://jcgt.org/published/0009/03/02/paper.pdf)
- Kodak VISION3 500T 5219/7219 technical data: [PDF](https://www.kodak.com/content/products-brochures/motion-picture/KODAK-VISION3-5219-7219-technical-information.pdf)
- Christoph Peters, free blue noise textures: [2D](https://momentsingraphics.de/BlueNoise.html), [3D/4D](https://momentsingraphics.de/3DBlueNoise.html)

Code and license files

- libaom: [LICENSE](https://aomedia.googlesource.com/aom/+/refs/heads/main/LICENSE), [PATENTS](https://aomedia.googlesource.com/aom/+/refs/heads/main/PATENTS), [grain_synthesis.c](https://aomedia.googlesource.com/aom/+/refs/heads/main/av1/decoder/grain_synthesis.c), [encoder_utils.c](https://aomedia.googlesource.com/aom/+/refs/heads/main/av1/encoder/encoder_utils.c)
- dav1d (GitHub mirror): [repo](https://github.com/videolan/dav1d), [COPYING](https://github.com/videolan/dav1d/blob/master/COPYING)
- libplacebo: [film_grain_av1.c](https://github.com/haasn/libplacebo/blob/master/src/shaders/film_grain_av1.c), [LICENSE](https://github.com/haasn/libplacebo/blob/master/LICENSE)
- FFmpeg: [h274.c](https://github.com/FFmpeg/FFmpeg/blob/master/libavcodec/h274.c), [aom_film_grain_template.c](https://github.com/FFmpeg/FFmpeg/blob/master/libavcodec/aom_film_grain_template.c), [film_grain_params.h](https://github.com/FFmpeg/FFmpeg/blob/master/libavutil/film_grain_params.h)
- InterDigital VFGS: [repo](https://github.com/InterDigitalInc/VersatileFilmGrain); vvdec: [repo](https://github.com/fraunhoferhhi/vvdec)
- mpv: [Copyright](https://github.com/mpv-player/mpv/blob/master/Copyright), [options.rst](https://github.com/mpv-player/mpv/blob/master/DOCS/man/options.rst)
- haasn mpv shaders: [gentoo-conf shaders](https://github.com/haasn/gentoo-conf/tree/xor/home/nand/.mpv/shaders)
- cinegrain: [v1](https://github.com/mr-berndt/cinegrain), [v2](https://github.com/mr-berndt/cinegrain2)
- Newson GPU code: [repo](https://github.com/alasdairnewson/film_grain_rendering_gpu); neural grain: [repo](https://github.com/Gwilherm-LESNE/Neural_Film_Grain_Rendering)
- three.js: [FilmShader.js](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/shaders/FilmShader.js), [FilmNode.js](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/tsl/display/FilmNode.js), [common.glsl.js](https://github.com/mrdoob/three.js/blob/dev/src/renderers/shaders/ShaderChunk/common.glsl.js)
- postprocessing: [noise.frag](https://github.com/pmndrs/postprocessing/blob/main/src/effects/glsl/noise.frag), [NoiseEffect.js](https://github.com/pmndrs/postprocessing/blob/main/src/effects/NoiseEffect.js)
- PixiJS: [noise.frag](https://github.com/pixijs/pixijs/blob/dev/src/filters/defaults/noise/noise.frag), [filters old-film](https://github.com/pixijs/filters/tree/main/src/old-film)
- glsl-film-grain: [repo](https://github.com/mattdesl/glsl-film-grain); grained: [repo](https://github.com/sarathsaleem/grained); webgl-noise: [repo](https://github.com/stegu/webgl-noise); lygia: [repo](https://github.com/patriciogonzalezvivo/lygia)
- darktable: [grain.c](https://github.com/darktable-org/darktable/blob/master/src/iop/grain.c)
- G'MIC: [gmic_stdlib.gmic](https://github.com/GreycLab/gmic/blob/master/src/gmic_stdlib.gmic), [COPYING](https://github.com/GreycLab/gmic/blob/master/COPYING)
- Natron: [SeGrain.cpp](https://github.com/NatronGitHub/openfx-io/blob/master/SeExpr/SeGrain.cpp), [filmgrain-natron.frag.glsl](https://github.com/NatronGitHub/openfx-misc/blob/master/Shadertoy/presets/default/filmgrain-natron.frag.glsl)
- Blender: [Film Grain node](https://docs.blender.org/manual/en/latest/compositing/types/camera_lens_effects/film_grain.html), [Film Grain modifier](https://docs.blender.org/manual/en/latest/video_editing/edit/montage/modifiers/camera_lens_effects/film_grain.html), [COPYING](https://github.com/blender/blender/blob/main/COPYING)
- Shadertoy terms (archived 2024-01-01): [web.archive.org](https://web.archive.org/web/20240101004745/https://www.shadertoy.com/terms)

### Not verified

- Full text of the CGF 2017, SSVM 2017, TOG 2023 and CGF 2025 papers (paywalls, or HTTP 403 / bot checks). Claims about them come from abstracts, the IPOL paper or patent pages.
- ITU-T H.274 primary text and ITU-T H Suppl. 21 (the download was rejected).
- The independent grant status of US12705810B2.
- GPU timings of the Newson CUDA code.
- The Blender Film Grain implementation and its license, beyond Blender's GPL.
- The G'MIC grain sample data license.
- The provenance of the SeGrain presets.
- The cinegrain2 measurements.
- A claimed earlier MIT version of haasn's `filmgrain.glsl`.
- The license of the JCGT supplemental code.
- The current Shadertoy terms (the live page blocked automated access; the archived 2024 text was used).
