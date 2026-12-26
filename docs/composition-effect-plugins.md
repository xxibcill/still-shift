# Composition effect plugins and color correction

The scene contract owns effect descriptors, validation, animation defaults and
property paths. The renderer pairs each descriptor with a GPU callback and an
optional Canvas reference callback. Register custom effects in each rendering
host before validating a document or preparing its preview/export.

```ts
import { defineCompositionEffect } from "@still-shift/scene-contract";
import { registerCompositionEffect } from "@still-shift/renderer-core";

const release = registerCompositionEffect({
  id: "example.invert",
  definition: defineCompositionEffect({
    version: "1.0.0",
    properties: {
      amount: { type: "scalar", default: 1, min: 0, max: 1 },
    },
  }),
  renderGpu(context, input, params) {
    const output = context.createSurface(input.width, input.height);
    context.pass(
      `uniform float amount;
       void main() {
         vec4 value = texelFetch(source, ivec2(gl_FragCoord.xy), 0);
         pixel = bytes(vec4(mix(value.rgb, vec3(value.a) - value.rgb, amount), value.a));
       }`,
      output,
      [input],
      { amount: params.amount as number },
    );
    return output;
  },
});

// Release when the host no longer uses the plugin.
release();
```

For installed applications, import from `still-shift/schema` and
`still-shift/renderer` respectively. Register the callbacks in every rendering
host; a composition JSON file contains the effect identity/parameters and does
not install executable plugins into the stock CLI.

GPU textures contain premultiplied RGBA in top-left image coordinates. A pass has
`source`, `backdrop`, `coverage`, then `input3`, `input4`, etc. samplers. The shader
header supplies `uv`, `pixel` and the byte-rounding function `bytes`. Uniforms are
finite scalar controls, vectors with 2/3/4 components, or 3×3 matrices. Kernels use
actual GPU passes; host code can compute deterministic control values.
`uploadBytes(surface, bytes)` uploads exactly `width × height × 4` premultiplied
RGBA bytes to an owned scratch surface; foreign surfaces and mismatched lengths
fail before upload.

Each callback owns its input snapshot and scratch surfaces for that invocation.
It can return the input or an unreleased surface created through its context;
the output must have the input dimensions. Input/output texture feedback and
foreign or released outputs fail explicitly. Scratch ownership is limited to
32 surfaces and 128 MiB, or four full-size frames for larger compositions; the
input copy and the copies of layer inputs count. (A built-in grade run with
[`grade.midtone-detail`](#midtone-detail-cg13a) may own eight frames.)
Surfaces are released after success or failure. The target receives the output
only after callback and output validation succeed. Canvas callbacks use the same
ownership rules and can draw/read their owned Canvas surfaces. A missing optional
Canvas callback produces `comp-effect-unavailable` on that backend.

Descriptors support bounded animated scalars, colors and joint/separated 2D
points and curves with 2–16 ordered control points. Curve coordinates are bounded
to 0–1, endpoint x values are 0 and 1, and x values strictly increase. Whole-curve
keys retain the same point count; individual points support joint or separated
keys. Paths such as `box.effects[grade].curve[p1].y` address point components.
Drivers and expressions can target supported components. Pure
`expandBounds` callbacks receive the evaluated parameters and surface bounds;
return a finite ordered rectangle, or `null` when input bounds do not constrain
the output. `validateParams` checks pure cross-parameter invariants after drivers
and expressions, using an immutable snapshot; it must synchronously return no
value. Failures include the owning layer and root frame.

Effect versions enter evaluated graph identity and captured export metadata.
Change the semantic version when changing kernel behavior. Compiled validation
also follows registration revisions. An export host rejects captured effect
versions that differ from its installed definitions. Documents carry effect IDs,
parameters and versions; executable callbacks belong to each rendering host.

## Native color corrections

The current color slice provides `color.levels`, `color.tint`,
`color.hue-saturation`, `color.exposure`, `color.brightness-contrast`, `color.fill`,
`color.gradient-ramp`, `color.invert`, `color.posterize` and `color.curves`, plus
the CGA [grade corrections](#grade-corrections-cga) and the CG2
[float grade stage](#float-grade-stage-cg2). See the generated
[parameter reference](./composition-reference.md) for bounds and defaults.

Corrections evaluate encoded sRGB channels and preserve input coverage. Color
alpha scales correction strength. Gradient ramps project surface pixel centers
onto their animated start/end points; coincident endpoints use the start color.
Levels support reversed input/output ranges; coincident input endpoints produce
a threshold. Hue rotation uses HSL, saturation scales its saturation component,
and lightness moves toward white or black. Exposure multiplies by `2^exposure`,
adds offset and applies the inverse gamma. Positive contrast divides by
`max(0.001, 1 - contrast)`; negative contrast scales by `1 + contrast` around 0.5.

Both adapters reconstruct stored premultiplied input bytes, round straight
channels with explicit half-up ties, apply the correction, round corrected
straight bytes and preserve the original alpha. This rule avoids platform
unpremultiplication rounding differences at posterize boundaries. The permanent regression
covers all 32,895 valid nonzero-alpha byte pairs at six posterize level counts.

Curves interpolate linearly between controls and mix the result with the input
using `amount`. Ordering is validated after drivers and expressions resolve. The
GPU uses a deterministic 256-entry transfer table derived from control values;
all image pixels are transformed in a GPU pass without image readback. Canvas
uses the piecewise equation directly. Exhaustive byte parity includes tightly
spaced controls and sixteen-point curves.

The final CE6 audits and full milestone acceptance are tracked in
[CE6 results](https://github.com/xxibcill/still-shift/blob/3852ba5b/docs/composition-ce6-completion-results.json).

### Grade corrections (CGA)

`color.matrix`, `color.white-balance` and `color.vibrance` correct flat SDR
footage ([color grading plan, CGA](./color-grading-engine-plan.md#cga--automatic-exposure-contrast-saturation-and-white-balance-for-flat-sdr-clips)).
They map straight encoded-sRGB bytes to bytes with integer arithmetic or a
host-built byte table, so Canvas, WebGL and Node-side measurement
(`gradeBytes`, `applyGradeToRgba`) give identical bytes. Neutral controls are an
exact identity. Straight bytes are recovered from stored premultiplied bytes
with the half-up rule above; alpha is preserved.

- `color.matrix` applies `(I + strength·(M − I))·rgb + strength·offset`. The nine
  coefficients are named output-then-input (`rr`, `rg`, … `bb`, −4…4) and offsets
  `ro`/`go`/`bo` (−1…1, normalized code values). The effective coefficients are
  quantized to 1/4096 and offsets to 1/4096 code value, then each channel is
  `clamp((Σ + 2048) >> 12)`. With `--engine legacy`, Look 1 files apply
  through this effect. The default grade engine applies them as one
  `grade.rgb-mixer`.
- `color.white-balance` multiplies linear light by channel gains: temperature
  ±100 is a one-stop red/blue ratio (positive amber), tint ±100 moves green by
  half a stop (positive magenta), and the gains are normalized so a neutral
  keeps its BT.709 luminance. Each channel is a 256-entry table computed in
  float64.
- `color.vibrance` scales each channel's distance from encoded byte luma
  (weights 54/183/19 of 256) by `(1 + saturation)·(1 + vibrance·(1 − s)·(1 −
protectSkin·skin))`, with `s` the HSV saturation index `floor(255·chroma/max)`
  and `skin` a smooth 0–1 weight over 0–50° hues in the `r ≥ g ≥ b` sector
  (peak at 25°). Factors are bounded to 0–4 and tabulated in 1/4096 over
  256 saturation × 256 hue rows; channel output is
  `clamp((luma·4096 + (c·256 − luma)·factor + 2¹⁹) >> 20)`.

`pnpm test:browser:composition-grade-effects` checks 524,288 opaque colors per
case, all 32,895 premultiplied byte pairs and the color-effect layer/seek
matrix: every byte matches between backends and the integer reference.

### Float grade stage (CG2)

`grade.primary`, `grade.white-balance`, `grade.cdl` and `grade.rgb-mixer` are
the first operators of the [float grade stage](./color-grading-cg1-decisions.md)
([plan, CG2](./color-grading-engine-plan.md#cg2--float-grade-stage-and-primary-corrections)).
A run of consecutive `grade.*` effects on a layer is evaluated as one stage on
straight color, unclamped, and quantized once (round half up) on exit: one
fused fragment shader in float32 on WebGL2, and the float64 references of
`@still-shift/color-science` on Canvas. Values pushed above 1 or below 0 by one
operator are recovered by the next. Each operator saturates its output at
±10,000 (`GRADE_LIMIT`) and every power saturates there before it can overflow,
identically on both backends, so settings at the contract bounds stay finite
(no Infinity or NaN) and meet the parity rule; nothing inside ±10,000 is
clamped. Neutral operators are dropped, so a neutral
run leaves pixels unchanged on both backends. The working space is encoded sRGB,
as for `color.*`; white balance adapts in linear light. Parameters are flat
scalars (CG1 decision 3), so paths, drivers, expressions and keys work as for
any effect.

- `grade.primary`: per channel with the master combined (lift and offset add,
  gamma and gain multiply): `v + lift·(1 − v)` (black moves, white stays) →
  `v^(1/gamma)` (negative values unchanged) → `·gain` → `+offset` → contrast
  about `pivot` → `shadows`/`highlights` (a luma-weighted offset of up to ±0.25:
  shadows weight `1 − smoothstep(0, 0.6, Y)`, highlights `smoothstep(0.4, 1, Y)`)
  → `saturation` about Rec.709 luma → `hue` rotation about the luma axis in
  degrees → `colorBoost` (saturation scaled by `1 + colorBoost·(1 − s)`, `s` the
  HSV saturation, so soft colors move most). Midtone detail is spatial: see
  [`grade.midtone-detail`](#midtone-detail-cg13a).
- `grade.white-balance`: Bradford chromatic adaptation in linear BT.709 light
  from the stated illuminant to D65, BT.709's white, so a grey lit by that
  illuminant becomes R = G = B. `temperature` is the illuminant's correlated
  colour temperature (1667–25000 K, Kang et al. 2002 Planckian locus); `tint`
  ±100 moves it ±0.02 Duv in CIE 1960 uv, perpendicular to the locus (positive
  is greener, so the result turns magenta). Tint 0 is not the locus itself: D65
  lies about +0.0032 Duv above the 6500 K locus point, as daylight does, and
  the tint-0 line keeps that offset at every temperature, so 6500 K with tint
  0 is exactly D65 and the identity. A daylight-like light is neutralized at
  its temperature with tint 0; a light on the black-body locus (tungsten) needs
  tint ≈ −16 (within 0.1 of a code). Setting the temperature to the scene's
  light neutralizes it: 3200 K cools a tungsten scene. Unlike
  `color.white-balance` (channel gains), this keeps neutrals neutral under
  any illuminant. On the CG0 chart the closest `color.white-balance` setting
  differs as recorded in the [CG2 results](./color-grading-cg2-results.json)
  (`whiteBalanceComparison`), and cannot reach a 3200 K correction.
- `grade.cdl`: ASC CDL slope, offset, power (per channel) and saturation;
  `clamp` 0 (the default) is unclamped with the power skipped for negative
  values (OpenColorIO's no-clamp style), so a default CDL is neutral inside a
  run; `clamp` 1 is Release 1.2, clamped to 0–1 before the power and after
  saturation. Use `clamp` 1 for a CDL that must match other tools' ASC CDL
  output.
- `grade.rgb-mixer`: `color.matrix`'s parameters and formula
  (`(I + strength·(M − I))·rgb + strength·offset`) in float, without the 1/4096
  quantization.

`pnpm test:browser:color-grading-cg2` checks every operator, a five-operator
chain and a neutral run on the CG0 stills: Canvas equals the float64 reference
exactly on opaque pixels, WebGL2 is within one code value (owner decision 3),
repeated WebGL2 renders are byte-identical, gain 2 then 0.5 recovers exactly,
eleven neutral-sum passes lose no levels, the layer-kind/seek matrix keeps
backend parity, and a graded native-video composition exports with the effect
versions in its scene manifest. The CE6 cell `catalogue-float-grade` has its
own baseline file (`darwin-arm64-float-grade-1.json`).

### Curves and tonal ranges (CG4)

`grade.curves`, `grade.hue-curves` and `grade.tonal` join the float grade
stage ([plan, CG4](./color-grading-engine-plan.md#cg4--curves-and-tonal-range-tools)).
Curves use the ordinary `curve` parameter (2–16 points, endpoints at x = 0 and
x = 1, animatable points with a fixed count, x strictly increasing after
drivers and expressions). They are monotone cubic (PCHIP) splines: between two
control points a curve never leaves their range, and it matches SciPy's
`PchipInterpolator` within 1e-12. Each curve is baked on the CPU into a
1024-entry float32 table that both backends sample the same way (linear
interpolation, linear extrapolation beyond 0–1). Identity and flat curves
leave pixels unchanged.

- `grade.curves`: `red`, `green` and `blue` curves, then `master`; `lumaMix`
  moves the master curve from every channel (0) to luma only (1, chroma
  differences kept).
- `grade.hue-curves`: six curves in BT.709 Y′CbCr. The x axes are hue (the
  vectorscope angle, periodic: a hue curve's two ends must share y), luma Y′
  and saturation (chroma radius / 0.5). y = 0.5 is neutral: `hueVsHue` rotates
  by (y − 0.5) turns, `hueVsSat`, `lumVsSat` and `satVsSat` multiply the chroma
  radius by 2y, `hueVsLum` and `satVsLum` add (y − 0.5)·0.5 to Y′. Every curve
  reads the input, so each changes only its own dimension; hue-indexed curves
  fade in over a chroma radius of 0.02 (hue is undefined for greys).
- `grade.tonal`: shadow, midtone and highlight color offsets (`shadowR` …
  `highlightB`) and exposure in stops, weighted by Y′ with movable boundaries
  (`shadowEnd`, `highlightStart`, no higher than it) and a smooth `falloff`;
  then high and low soft clip with a C¹ knee (`softClipHigh` 1 and
  `softClipLow` 0 are off).

`pnpm test:browser:color-grading-cg4` checks the operators, a chain with CG2
operators and neutral settings on the CG0 stills (Canvas equals the float64
reference, WebGL2 within one code value, repeats byte-identical), measures
each hue/saturation curve's effect on the rendered sweeps with the CG3 scope
functions (only its own dimension moves, beyond 8-bit rounding), checks the
hue wrap on both backends and the layer-kind/animation/seek matrix. The CE6 cell
`catalogue-curve-grade` has its own baseline file
(`darwin-arm64-curve-grade-1.json`).

### LUTs and CDL interchange (CG5)

`grade.lut` applies a pinned `.cube` LUT inside the float grade stage
([plan, CG5](./color-grading-engine-plan.md#cg5--lut-and-cdl-interchange)).
The LUT is a composition asset; the effect binds it through its `lut` asset
slot:

```json
{
  "id": "look",
  "type": "lut",
  "path": "looks/warm.cube",
  "sha256": "sha256:…",
  "format": "cube",
  "inputSpace": "legacy-srgb",
  "outputSpace": "legacy-srgb"
}
```

```json
{
  "id": "warm",
  "effect": "grade.lut",
  "assets": { "lut": "look" },
  "params": { "intensity": 0.8 }
}
```

- Formats: `.cube` 1D (up to 65,536 entries), 3D (sizes 2–129, so 65³ and
  larger) with `DOMAIN_MIN`/`DOMAIN_MAX`, and Resolve's 3D-behind-a-1D-shaper
  form (`LUT_1D_INPUT_RANGE`, `LUT_3D_INPUT_RANGE`). Numbers are decimal. A
  range keyword for a table the file does not hold, or `DOMAIN_MIN`/`DOMAIN_MAX`
  together with an input range, is an error. Files are at most 128 MiB.
- Spaces: `inputSpace` and `outputSpace` must be declared. `legacy-srgb` (the
  display-referred working space, BT.709 footage display-equivalent) is the
  only value until CG7 adds working spaces; a LUT made for camera log or ACES
  input cannot be applied correctly before then.
- Before rendering, every LUT asset is read, size-checked, SHA-256-checked and
  parsed when the composition is loaded (`comp-lut-unreadable`,
  `comp-lut-checksum`, `comp-lut-invalid` with the `.cube` line). The page
  re-verifies the bytes it fetches.
- Evaluation: inputs are clamped to the table's domain (and the shaper's);
  3D tables interpolate tetrahedrally (`interpolation` 0, default) or
  trilinearly (1); `intensity` mixes the result with the input, and 0 drops
  the operator. Canvas samples the float64 table; WebGL2 reads the same table
  as float32 bit-exactly from a texture, in the same fused shader as the
  other `grade.*` operators. Preview and export use the same kernel.

`comp grade bake` writes a layer's grade stack as a `.cube` for other tools,
and `comp grade cdl-export` / `cdl-import` exchange `grade.cdl` values as ASC
CDL (`.cc`, `.ccc`, `.cdl`); see the
[CLI reference](../tools/still-shift-cli/README.md#grade-interchange-luts-and-asc-cdl).
A bake holds only pointwise `grade.*` operators; `grade.key`,
`grade.midtone-detail` and every other effect refuse to bake. Tolerance: a 33³
bake reproduces the stack within 2 code values (65³ within 1) on the CG0 stills; a channel that crosses zero into a CDL power
puts a kink in one grid cell (up to 4.2·10⁻³ at 33³, still one code value).

`pnpm test:browser:color-grading-cg5` checks identity LUTs (pixels unchanged
on both backends), nine LUT cases on random, edge and graded stills (Canvas
equals the float64 reference, WebGL2 within one code value, repeats
byte-identical), animated intensity and 33³/65³ bakes. The CE6 cell
`catalogue-lut-grade` (a generated 17³ LUT, `lut-grade.cube`) has its own
baseline file (`darwin-arm64-lut-grade-1.json`).

### Keys: qualifiers, windows and matte finesse (CG6)

`grade.key` limits a grade to selected colors or regions
([plan, CG6](./color-grading-engine-plan.md#cg6--keys-qualifiers-windows-and-matte-finesse);
[contract decision](./color-grading-cg6-decisions.md)). It keys the `grade.*`
operations after it in its grade run, up to the next `grade.key` or the end
of the run. The key is computed from the value entering it, which is the
input of the operations it scopes, never their output.

```json
[
  {
    "id": "sky",
    "effect": "grade.key",
    "params": {
      "qualifier": 1,
      "hueCenter": 210,
      "hueWidth": 40,
      "hueSoftness": 15,
      "saturationMin": 0.2,
      "saturationSoftness": 0.1,
      "denoise": 1,
      "blur": 2,
      "window": 1,
      "windowCenter": [640, 200],
      "windowSize": [1100, 420],
      "windowFeather": 40
    }
  },
  { "id": "deepen", "effect": "grade.primary", "params": { "saturation": 1.3 } }
]
```

- Key = clamp(`gain` · Q · W · G · M + `offset`, 0, 1). Each pixel mixes the
  operations' input and output by the key (0 keeps the input, 1 takes the
  result). A pixel no operation touched leaves the run as its source bytes.
- `offsetMode` (version 1.1.0) sets where `offset` applies
  (`KEY_OFFSET_MODES` in `@still-shift/color-science`: `frame` 0, `limits`
  1). 0, the default and the 1.0.0 behavior, adds it to every pixel, so a key with an offset
  still grades pixels outside its window, gradient and matte by `offset`.
  1 scales it by the spatial limits: Key = clamp(`gain` · Q · W · G · M +
  `offset` · W · G · M, 0, 1). A pixel outside them keeps key 0 and leaves
  the run unchanged, so a matte holds a region (a product, a face) fully.
  Where W · G · M is 1 the float64 reference gives both modes the same key
  bit for bit, and WebGL2 is checked to give the same 8-bit output. For
  example, a skin-protecting key (inverted skin qualifier, `gain` 0.6,
  `offset` 0.4) with a product matte and `offsetMode` 1 lowers the grade on
  skin to 40% and leaves the product untouched.
- Q, the qualifier (`qualifier` 0 none, 1 HSL, 2 RGB, 3 luma, 4 sampled), on
  the input clamped to 0–1: HSL uses `hueCenter`/`hueWidth`/`hueSoftness`
  (degrees), `saturation*` (HSL saturation) and `luminance*` (BT.709 luma);
  RGB uses `red*`, `green*`, `blue*` and `rgbSoftness`; luma uses
  `luminance*`; sampled uses `sampleCount` colors `sample1`…`sample8` and
  `sampleRadius`/`sampleSoftness` as OKLab distances. Softness extends each
  range outward (Hermite). A neutral pixel has no hue: a hue range selects it
  only at full width (360).
- Matte finesse refines Q, in order: `clipBlack`/`clipWhite` (levels),
  `denoise` (passes of a 3×3 median), `cleanBlack` (opening),
  `cleanWhite` (closing), `shrinkGrow` (erosion below 0, dilation above),
  `blur` (σ in surface pixels, `blur.gaussian`'s three-box kernel) with
  `inOutRatio` (−1 keeps the softness inside the edge, +1 outside), then
  `invert`. Morphology radii are whole pixels with a square element; edges
  clamp. Finesse and `invert` need a qualifier: with `qualifier` 0, setting
  any of them away from its default is a parameter error.
- W, the shape window: `window` 1 ellipse or 2 rectangle (`windowRoundness`
  corner radius), `windowCenter`, `windowSize`, `windowRotation` (degrees),
  `windowFeather` and `windowExpansion` as layer masks, `windowInvert`; in the
  key's layer space (its layer, or the layer named by the instance's `space`).
  The renderer draws it as a layer mask, so its edges are the mask
  rasterizer's.
- G, the linear gradient: `gradient` 1 runs from 0 at `gradientStart` to 1
  at `gradientEnd` (layer space).
- M, the external matte: bind a layer with `inputs: {"matte": "<layer>"}`
  (an optional slot). `matteMode` 0 reads its alpha (a layer's own masks and
  shape paths become a window this way), 1 its luma over black (a depth
  image, luma matte or matte sequence); then levels `matteLow`→`matteHigh`
  (reversed when low > high) and `matteInvert`. A hidden (`enabled: false`)
  layer works as a source.
- `view` shows the key instead of the grade: 1 gray key, 2 highlight (the
  result where keyed over mid gray), 3 high contrast (white wherever the key
  is above 0). A view ends the run's processing. Views are for preview and
  `comp grade key`: export (`comp render`) refuses an enabled `grade.key`
  whose `view` is not 0 in any frame, so a matte never reaches delivered
  frames. An authored view is refused at once; a keyframed view, or any in a
  composition with drivers, periodic motion, expressions or behaviours, is
  evaluated frame by frame and the first offending frame is named.
- Precision: the float64 reference in `@still-shift/color-science` is
  authoritative; Canvas runs it, WebGL2 is within one code value. Finesse
  runs as GPU passes on float32 bits in RGBA8 textures. One grade run reads
  at most 12 key textures (`comp-grade-key-budget`).
- `comp grade bake` refuses `grade.key`. `comp probe` reports its qualifier
  suggestion as `gradeKey` (HSL) and `gradeKeySampled` (sampled OKLab)
  parameters, sampled from the stack's output (for a key added at its end)
  or, with `--for-key <id>`, from that key's input; `suggestionStage` names
  the stage. Like a key, the suggestion reads the layer's straight value
  (the layer and its parents at full opacity with the normal blend, no
  background) and only the pixels the layer covers; a region the layer does
  not cover reports `qualifier`, `gradeKey` and `gradeKeySampled` as null.
  `comp grade key --layer <id> --effect <key>` reports the key per
  frame (mean, keyed fraction, frame-to-frame flicker) over the pixels the
  layer covers, measured on the matte itself (effects after the key dropped,
  the layer and its parents at full opacity with the normal blend, no
  background), and writes a view with
  `--view key|highlight|contrast --still <new.png>`.

`pnpm test:browser:color-grading-cg6` checks qualifier keys against analytic
masks on the CG0 sweeps, the key taken from the input, window edges against
the mask rasterizer, byte-identical pixels outside keys, float64 parity on
both backends and the matte-stability metric on the moving CG0 clip.

### Perceptual chroma (CGT T3)

`grade.chroma` changes how colorful a pixel is and keeps its lightness and hue
([plan, T3](./color-grading-engine-plan.md#t3--perceptual-chroma-operator)).
It multiplies OKLCh chroma C by
`gain · (1 + boost · (1 − smoothstep(0, 0.32, C)))` at constant OKLab L and h.

```json
{
  "id": "rich",
  "effect": "grade.chroma",
  "params": { "gain": 1.15, "boost": 0.2 }
}
```

- `gain` (0–4, neutral 1) scales every color; 0 gives grey at the same OKLab
  lightness. `boost` (−1 to 1, neutral 0) adds most to pale colors and nothing
  from C = 0.32, about the most colorful BT.709 value. It is the counterpart
  of `grade.primary`'s `saturation` and `colorBoost`, which mix encoded values
  around luma and so also move hue and lightness.
- It decodes the composition's working space (encoded sRGB, ACEScct, ACEScg or
  linear BT.709), so the same light gives the same result in each.
- **Gamut:** a pixel never gets more chroma than the working gamut holds:
  linear 0–1 on a display, no negative channel in a scene-referred space. A
  color held back this way keeps its lightness and hue and never ends below
  its own chroma. A value that an earlier operator pushed outside goes no
  further out than the margin below, so a later one can recover it. `comp probe` counts held-back pixels per
  `grade.chroma` stage (`gamutReduced`).
- The limit has a small margin so that neighbouring colors stay close: a
  near-black channel may pass zero by 0.002 of the brightest one (6.6 codes on
  a display) and a bright one may pass 1 by 0.01 (1.1 codes) before chroma is
  held. Strong boosts pass it by more (17 codes at `gain` 1.6, `boost` 0.5).
  The quantizer clips the excess.
- At the gamut edge one code of input can still matter: in saturated blues and
  bright yellows, neighbours may end about 0.02–0.04 apart in OKLab at gains
  of 1.2–1.6, and up to 0.05 when an earlier operator has already pushed the
  color outside (saturated blues in `linear-bt709` at 1.4). Raising `gain` past what fits can lower a held-back color's
  chroma again (by up to 0.12 of its input chroma over 20,000 sampled colors,
  between gains 1 and 3).
- **Creases on saturated gradients:** where a smooth gradient meets the gamut
  edge, a visible line can appear in deep blue and in yellow, from a `gain` of
  about 1.2 (`grade.primary` stays smooth there). On a yellow gradient the
  blue channel moved 20.6 codes in one pixel at `gain` 1.2 and 7.1 at 1.1,
  against 1.4 and 1.3 with `grade.primary`. Skin gradients stayed smooth at
  1.2. Look at skies, neon and yellow products before using more than a small
  boost.
- It does not hold a product's color. A pale product still gains chroma; use a
  matte for that.
- It is pointwise: it stays in the source stage, keeps the direct high-bit
  path and bakes. A baked `.cube` is within 1 code when chroma falls. When it
  rises, a 33³ bake was within 3 codes and a 65³ bake within 1 on the chart
  and skin patches, but up to 14 (33³) and 9 (65³) on the saturated sweeps,
  where grid cells straddle the gamut edge. Raised chroma therefore misses
  CG5's bake tolerance (2 codes at 33³, 1 at 65³): bake at 65³, and keep the
  effect itself where saturated colors matter.

`pnpm test:browser:color-grading-cgt-t3` checks parity on the CG0 stills and
65,536 seeded colors in all four working spaces, alone, in a run and keyed, and
the lightness and hue of the rendered sweeps. The CE6 cell
`catalogue-chroma-grade` has its own baseline file
(`darwin-arm64-chroma-grade-1.json`). Measurements:
[CGT T3 results](./color-grading-cgt-t3-results.json).

### Midtone detail (CG13a)

`grade.midtone-detail` lifts or softens cloth texture, pleats and other
mid-scale luma detail, with small halos in place of a plain blur's wide glow
([plan, CG13a](./color-grading-engine-plan.md#cg13a--midtone-detail)). It is
the first `grade.*` operator that reads neighbouring pixels, and it runs
inside the float grade stage like the others.

```json
[
  {
    "id": "not-skin",
    "effect": "grade.key",
    "params": {
      "qualifier": 1,
      "hueCenter": 25,
      "hueWidth": 10,
      "hueSoftness": 12,
      "saturationMin": 0.18,
      "saturationSoftness": 0.08,
      "blur": 3,
      "invert": 1
    }
  },
  {
    "id": "cloth",
    "effect": "grade.midtone-detail",
    "params": { "amount": 0.5 }
  }
]
```

- `amount` −1 to 2 (0 is neutral): −1 removes the detail, 1 doubles it.
  `size` 1–32 is the Gaussian σ of the neighbourhood in composition pixels
  (default 6). `edge` 0.01–0.5 is the local contrast, as a standard deviation
  of luma, above which a change counts as an edge and is left alone (default
  0.06; raise it to include bolder ribbing, at the cost of stronger halos).
- **Halos** are largest on medium edges, not strong ones: at the default `edge`,
  up to about 10 codes at `amount` 1 and 5 at 0.5, on steps of about 45 codes. A
  127-code step gets 7 at `amount` 1, against 61 for a plain blur.
- The effect fades in from black to `shadowEnd` (0.15) and out from
  `highlightStart` (0.8) to white, by the local base luma.
- Output = v + `amount` · w(B) · (Y − B) on R, G and B alike, so Cb and Cr do
  not change. B is a self-guided filter of BT.709 luma Y (clamped to 0–1).
- **It lifts everything mid-scale**, including skin texture, compression
  blocks and frame-to-frame noise. Scope it with `grade.key` (as above) or a
  matte and start near `amount` 0.5.
- Under a key, the neighbourhood is read from the whole input frame, so the
  key's edge does not change the detail inside it. Alpha and bounds never
  change, and transparent pixels do not contribute.
- It measures the working space's own codes, as `grade.primary` does. ACEScct
  suits it; in linear spaces such as ACEScg, `edge` means linear light.
- **Not pointwise:** `comp grade bake` refuses it
  (`comp-grade-not-pointwise`), looks cannot contain it and the auto-color
  prediction refuses it. A clip that uses it leaves the CG8 direct high-bit
  path, and in a color-managed composition it ends the CG7 source stage.
- **Cost:** ten extra GPU passes. At the default `size` a 1080×1920 frame takes
  about 0.4 s more on WebGL2 (the pinned software renderer) and about 3 s more
  on Canvas, the default backend of `comp render`, so render with
  `--backend webgl2`. Time grows with `size`. Each one adds two planes to the run's budget of 12 key textures.
  A run with this operator may own eight full-size scratch frames (253 MiB at
  3840×2160) instead of four. That holds one operator under a key with a
  window, a matte and matte finesse, or two operators under a key with matte
  finesse, beside curves and LUTs; more in the same run may fail at 4K with
  `comp-effect-surface`.

`pnpm test:browser:color-grading-cg13` checks parity with the float64
reference (alone, under soft keys and in two working spaces), neutral settings,
halos and transparent areas. `pnpm color:cg13-vectors --check` regenerates the NumPy vectors.

## Native transitions

`transition.linear-wipe`, `transition.radial-wipe`,
`transition.venetian-blinds` and `transition.block-dissolve` remove source coverage
with animated `progress`: zero preserves the input, one clears it. `softness`
sets the transition band in normalized rank space; zero gives a hard boundary.
The remaining fraction is rounded to an 8-bit coverage value before multiplying
premultiplied channels. Canvas reconstructs stored premultiplied bytes before
applying coverage, then converts the rounded result back to straight image data.
The four transition kernels are version 1.0.1. Masks and mattes follow the effect stack.

Linear wipe projects pixel centers along the angle, normalized to the surface
rectangle. Venetian blinds repeat that projection at the authored pixel width.
Both use direction coefficients rounded to multiples of 1/256. Radial wipe
starts on the positive x ray, advances clockwise in image coordinates and
subtracts `angle`; `center` is normalized to surface dimensions. Angular rank
uses 65,536 bins with a one-millionth-turn positive tie offset; the center point
has angle zero. Full-turn angles are reduced before shader evaluation.
Block dissolve assigns a fixed rank to each authored pixel-size block using an
unsigned integer hash of block coordinates and seed. Sixteen-bit seed parts
preserve all supported integer seed bits in shader uniforms.

All four kernels run as actual GPU passes, with pure Canvas coverage references.
They apply to isolated drawable layers, groups, precomps and captured adjustment
backdrops. `transition.gradient-wipe` is also available with a scoped map-layer
input; see [displacement maps and gradient wipes](#displacement-maps-and-gradient-wipes).

## Native sampled blur

`blur.radial` averages centered angular samples about normalized `center`.
`blur.zoom` averages centered scale samples; `amount` ranges from −1 to 1.
`blur.lens` averages circular aperture samples using a fixed golden-angle disk
sequence and authored pixel `radius`. This aperture kernel is reusable by CE8
focus integration. All three accept 2–64 samples and preserve exact neutral
controls. Image edges have transparent padding.

Sample transforms are prepared once from controls: affine coefficients use
1/256 steps and translation/lens offsets use 1/16 pixel steps. Both adapters
interpolate stored premultiplied bytes with 1/16 bilinear weights, round each
sample to bytes, sum in ascending sample order, then round the average. GPU
shaders sample actual image textures; control preparation does not read image
pixels. Canvas reconstructs premultiplied input bytes for the same reference.
Lens bounds expand by radius plus one interpolation pixel when radius is
nonzero. Radial/zoom bounds conservatively cover the full target.

## Native geometric warps

`distort.transform` applies pixel `offset`, normalized `anchor`, nonuniform
`scale` and degree `rotation` to the captured surface. Negative scale mirrors
artwork; each scale magnitude must remain at least 1/256. Inverse coefficients
use 1/65,536 steps and translations use 1/131,072 pixel steps. GPU base-1024
arithmetic retains cancellation before flooring the source sampling grid to
1/16 pixel. Canvas evaluates the same control transform and byte sampler.

`distort.corner-pin` maps the surface rectangle to normalized `topLeft`,
`topRight`, `bottomRight` and `bottomLeft` points using an inverse projective
homography. The ordered quadrilateral must stay convex and noncollapsed; either
orientation is supported. Adjacent edge cross products must have magnitude
at least 0.000001. Host-prepared coefficients and intermediate mapping steps use
float32 on both adapters. Near-zero projective denominators give transparent
padding; out-of-image samples also have transparent padding.

Both effects use the premultiplied bilinear byte sampler, run before masks/mattes
and conservatively mark output bounds as unconstrained by source bounds.
Invalid enabled controls fail after final expressions with `comp-effect-params`,
including their owning layer, property path and root frame. Disabled effects
do not execute their cross-parameter validator.

## Seeded native fields

`stylize.fractal-noise` blends a colored fractal fill with the captured input
while preserving its coverage. `dark`/`light` color alpha and `amount` control
the blend; `contrast` and `brightness` adjust the normalized field.
`distort.turbulent` offsets source samples using two decorrelated fields, pixel
`amount` and transparent-padded premultiplied sampling. Zero amount preserves
the captured input exactly.

Both effects share a 32-bit coordinate/seed hash, 1–8 octaves and animated
`evolution`. Cell scale uses a reciprocal rounded to 1/1,048,576; pixel positions
and fractional evolution use 1/256 lattice steps. Each trilinear interpolation
rounds to an unsigned 16-bit field, and octaves sum in ascending order with
powers-of-two weights before an exact rounded normalization. Seed and signed
evolution epochs are uploaded as 16-bit parts, preserving their complete bits.

Turbulent amplitudes use 1/16 pixel steps. Signed offsets floor the field product
quotient to that sampling grid. The GPU corrects a floating quotient estimate
with unsigned integer product comparisons and handles signs explicitly. This
avoids relying on negative remainder or unspecified integer division rounding
in [GLSL ES 3.00](https://registry.khronos.org/OpenGL/specs/es/3.0/GLSL_ES_Specification_3.00.pdf).
GPU kernels compute the field and sample image textures without image readback;
Canvas uses the independent integer reference. The permanent regression also
compares packed 16-bit field values and every possible field value at positive,
negative and neutral displacement amplitudes.

### Vignette and chromatic aberration

`stylize.vignette` uses a normalized center, elliptical radii in pixels and a
bounded soft shoulder. Its color/amount changes straight sRGB while retaining
source coverage. Geometry uses Float32 controls in the Canvas reference.
`stylize.chromatic-aberration` samples red at the signed offset and blue at its
negative, retaining the original green and coverage. Offsets use the common
1/16-pixel premultiplied sampling grid with transparent padding. Zero amount,
and a neutral chromatic offset, preserve the input exactly.

### Bulge and ripple

`distort.bulge` uses an elliptical polynomial falloff; `distort.ripple` uses a
radial sinusoidal displacement with optional exponential decay. Centers and
radii use 1/16 pixels; bulge normalized coordinates use 1/256; radial factors
use 1/4096. A bounded one-dimensional control table contains geometry factors,
never image pixels. Both adapters select identical control entries, multiply
signed coordinates in a fixed order, and sample the shared 1/16-pixel grid.
The GPU computes exact two-word squared distances and corrects its root estimate,
including full 8192-pixel diagonals. Neutral controls preserve the input exactly.

### Drop and inner shadows

`light.drop-shadow` and `light.inner-shadow` share a separable Gaussian with
three-sigma support, symmetric weights quantized to a mass near 4096, fixed
ascending sums and exact rounded normalization after each axis. Blur is bounded
to 128 pixels. Signed offsets use the common 1/16-pixel sampling grid. Drop
shadows composite behind the source; inner shadows blur complementary coverage
with opaque exterior padding and retain source alpha. Color alpha and opacity
control shadow strength. Zero opacity or color alpha preserves the input.

### Scoped layer inputs

`requiresLayers: ["map"]` declares named input slots. An instance binds them with
`inputs: {map: "source-layer"}` using static IDs in its composition scope. Both
plugin contexts expose `layers`, a read-only map of owned source snapshots with
the target’s dimensions. References retain source transforms, opacity, masks,
matte and effects at the matching scope/exposure clock. Hidden groups/precomps
can supply content without changing ordinary composition visibility.
Captured echo history uses the same visibility override as the current source;
source in/out points and descendant visibility still apply to each historical sample.

`optionalLayers: ["matte"]` (CG6) declares slots an instance may leave
unbound. A bound optional slot is copied and validated like a required one; an
unbound one is simply absent from `layers`, so the callback checks
`layers.get(slot)`. Required and optional slots share the eight-slot bound and
must not repeat a name.

Missing required slots, undeclared slots and cycles through inputs/mattes/groups fail with
`comp-effect-layer` or `comp-effect-cycle`. Null and adjustment layers are not
isolated source images. Graph construction permits at most 10,000 source visits
and 64 dependency levels, with `comp-effect-budget` on overflow. Staged source
surfaces and callback snapshots are released on success or failure. Scratch
ownership and size budgets still apply to input copies.

### Displacement maps and gradient wipes

`distort.displacement-map` and `transition.gradient-wipe` require the `map`
input slot. Channel selectors 0–3 choose straight RGBA; 4 chooses encoded-sRGB
luma with byte weights 54/183/19. Half-up unpremultiplication is explicit.
Displacement uses signed amounts on the 1/16-pixel grid, a byte midpoint and
map alpha as strength. Its signed quotient is corrected using exact integer
products on the GPU. Transparent maps and neutral amounts preserve the source.
Gradient wipe interpolates uncovered map pixels toward rank 1, supports inversion
and a soft band, and multiplies all premultiplied channels by quantized coverage.
Progress zero preserves the source and one clears it.

Gradient-ramp 1.1.0 projects pixels to canonical 16-bit ranks. Power-of-two
coefficient precision adapts to long gradients; gradients shorter than 1/256
pixel use an oriented midpoint step, and coincident endpoints use the start
color. Both backends use the same bounded straight-color control table. GPU
projection and image processing remain on the GPU; uploaded tables contain
controls, not image pixels. This policy prevents tiny projection differences
from being amplified by a downstream displacement map.

### Adjustment history and paint blur

Adjustment `time.echo` captures the upstream paint prefix at oldest-first
historical scope clocks, then paints the current backdrop over those samples.
Upstream effects, mattes, masks and echoes participate. Composition or isolated
surface backgrounds belong to those captures; opaque current input naturally
covers older samples. Declared source revisions can skip unchanged history.
At most 256 captures and 16 replay levels are allowed per graph, with
`comp-effect-budget` on overflow. Historical animated glyphs are prepared too.

On adjustments, `blur.primitive` filters the backdrop as a Gaussian at its stack
position. Drawable-layer primitive blur retains its per-draw semantics. GPU
precomp filtering captures offscreen input within the finite kernel support
before clipping output to the viewport. Padded targets must fit the GPU texture
limit and a bounded surface-memory budget; overflow has an explicit diagnostic.

### Gaussian and feather GPU completion

Gaussian image filters and transformed mask feathers use a mapped-sigma limit
of 532, matching [Skia's image-filter domain](https://skia.googlesource.com/skia/+/be1c1d62482d/src/effects/imagefilters/SkBlurImageFilter.cpp).
Above sigma 135, bounded centered downscales precede the existing integer blur
and a bilinear upscale; the policy follows the raster engine's
[progressive rescaling](https://skia.googlesource.com/skia/+/a471394b42dc43fe316364a94bc1312b9c82bf2d/src/core/SkImageFilterTypes.cpp).
Filtering remains on GPU-owned textures. Canvas rasterizes vector mask coverage
and its prefilter opacity; it never filters or reads back the GPU image. Lower
sigmas retain the existing image arithmetic. The earlier oversized-feather CPU
image-filter fallback has been removed.

### Recorded 1080p effect costs

The serial pinned Chromium 151 / SwiftShader run uses 1920×1080 native colored
stripes, complete synchronous readback, two warmups and five advancing frames.
Cold time includes first-frame shader and preparation work. Warm entries are
medians; cached staged map inputs are permitted. These are measured costs for the
[representative controls](../benchmarks/fixtures/composition/ce6/catalogue.ts),
not maximum-cost limits or CE6-P speed acceptance. The raw samples and environment
are in `benchmarks/results/composition-ce6-completion/effect-cost.json`. The
`stylize.grain` row was measured on version 1.0.0. Version 2.0.0 is slower: at its
defaults a 1080p frame takes about 34 ms on Canvas and 32 ms on SwiftShader, and
large `size` values with `bandpass`, `chroma` and a fractional `evolution` take
seconds. Those figures come from a
[separate benchmark](./film-grain-g6-timing-results.json) of one full-frame effect,
so do not compare them with this table.

| Effect                         | Canvas warm ms | SwiftShader cold ms | SwiftShader warm ms |
| ------------------------------ | -------------: | ------------------: | ------------------: |
| `blur.directional`             |           87.5 |               416.2 |               180.6 |
| `blur.gaussian`                |           10.2 |               233.7 |                56.3 |
| `blur.lens`                    |          687.6 |               365.5 |                60.1 |
| `blur.primitive`               |           24.3 |                44.2 |                24.0 |
| `blur.radial`                  |          518.9 |               243.7 |                44.8 |
| `blur.zoom`                    |          485.8 |               236.6 |                43.5 |
| `color.brightness-contrast`    |          208.3 |                80.1 |                16.4 |
| `color.curves`                 |          180.4 |                98.5 |                18.7 |
| `color.exposure`               |          310.6 |                87.2 |                17.6 |
| `color.fill`                   |          239.9 |                85.8 |                16.6 |
| `color.gradient-ramp`          |          175.3 |                96.6 |                18.1 |
| `color.hue-saturation`         |          264.2 |                87.6 |                17.7 |
| `color.invert`                 |          196.6 |                79.6 |                16.5 |
| `color.levels`                 |          305.6 |                91.1 |                18.2 |
| `color.posterize`              |          215.8 |                82.6 |                16.7 |
| `color.tint`                   |          215.2 |                87.0 |                17.3 |
| `distort.bulge`                |          112.4 |               116.5 |                22.7 |
| `distort.corner-pin`           |           97.6 |                97.3 |                18.7 |
| `distort.displacement-map`     |          318.1 |               172.9 |                26.5 |
| `distort.ripple`               |          113.0 |               117.2 |                23.4 |
| `distort.sine`                 |            6.4 |                68.4 |                14.0 |
| `distort.transform`            |           62.9 |                99.7 |                19.6 |
| `distort.turbulent`            |          600.1 |               127.9 |                26.9 |
| `light.drop-shadow`            |          498.1 |               188.1 |                75.9 |
| `light.glow`                   |           18.5 |               241.2 |                55.9 |
| `light.inner-shadow`           |          414.7 |               186.6 |                75.8 |
| `light.radial`                 |            5.5 |                78.7 |                14.4 |
| `light.sweep`                  |            9.9 |                74.0 |                21.4 |
| `particles.rise`               |            1.6 |                69.6 |                16.0 |
| `stylize.chromatic-aberration` |          201.1 |               110.3 |                23.4 |
| `stylize.fractal-noise`        |          424.3 |               103.0 |                20.2 |
| `stylize.grain`                |            2.8 |                79.5 |                12.5 |
| `stylize.vignette`             |          115.2 |                89.6 |                17.0 |
| `time.echo`                    |            2.5 |                49.9 |                13.0 |
| `transition.block-dissolve`    |           57.3 |                86.1 |                16.1 |
| `transition.gradient-wipe`     |          257.3 |               162.2 |                23.3 |
| `transition.linear-wipe`       |           68.3 |                89.8 |                16.8 |
| `transition.radial-wipe`       |           67.0 |                88.7 |                17.2 |
| `transition.venetian-blinds`   |          119.0 |                84.8 |                16.8 |
