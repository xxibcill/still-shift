# Skin tone grading research

Date: 2026-12-09. This note is research only. It changes no code and makes no
implementation decision. Code was read on `origin/main` at `22fbc2f4` with
`git show`, because the local branch is behind `main`; the source files named
below exist on `main` only. Licenses were read on this date from the
projects' own LICENSE files and model cards. Unless a claim is marked
**inferred**, it comes from the cited source. Items marked **not verified**
could not be checked against a primary source. Numbers marked **computed**
were worked out for this note with a throwaway script from published values
(the formulas are standard; the script is not in the repository).

## 1. Summary

- **The 123° line is real, but it is a composite-video convention.** The NTSC
  I axis sits 33° from R−Y, which is 123° counter-clockwise from +U (the
  scaled B−Y axis) on a composite vectorscope (SMPTE 170M equations, as
  given by the BBC; §3.1). On a component BT.709 Cb/Cr plot, which is what
  still-shift draws, the same I direction is about 130.5° (**computed**). The
  name "NTSC I axis" in `scopes.ts` is therefore not exact for its plane.
- **Measured skin sits near the line anyway.** Spectrophotometer studies put
  mean skin hue at CIELAB h_ab 53–62° for every group measured, with
  individual body sites from about 45° to 69° (Xiao et al. 2017; Wang et al.
  2015). On a BT.709 Cb/Cr plot that is about 119°–137°, and group means are
  128°–131° (**computed**). Faces sit lower than arms, at about 124°. The
  ColorChecker skin patches sit at 118°–121°. A 123° line is a fair guide.
  Real faces will usually read a few degrees counter-clockwise of it.
- **Skin varies in lightness and chroma far more than in hue.** Lightness
  spans about 29–73 L\* within one group. Group mean hues differ by about 8°
  (Xiao 2017; Wang 2015). Darker skin has _lower_ chroma, so its hue is
  noisier to measure (Wang 2015). The DaVinci Resolve Colorist Guide makes
  the same point for grading: the line "is not meant as a strict determiner"
  of skin hue, and undertones lean red or yellow (§3.5).
- **Preferred skin is not measured skin.** Observers prefer skin that is more
  chromatic than real skin, at about h_ab 49° (D50) for African, Caucasian
  and Oriental images and observer groups alike (Zeng & Luo 2011). So a
  grade that lifts skin chroma can be right, but rotating its hue is risky.
- **still-shift's skin tools have seven gaps (§2).** The main ones are: three
  different hue definitions for one concept; an HSV 0–50° skin box that is
  about 3.5 times wider in hue than measured skin and drops the lightest and
  darkest Monk swatches; skin protection that covers only vibrance, not
  uniform saturation or white balance; and deviation measured against a
  fixed line rather than a declared target.
- **The owner's look moves skin hue mostly through white balance, not
  saturation.** In this note's model (§3.11, **inferred**), saturation ×1.48
  about BT.709 luma keeps the vectorscope angle exactly and h_ab within
  about 1°. The cooler channel gains then rotate skin toward pink, by about
  4–8° on mid skin and about 19° on pale, low-chroma skin like the high-key
  Flow footage. Pale skin is the most sensitive case.
- **Learned skin mattes exist under usable licenses, with known bias.**
  MediaPipe's multiclass selfie segmenter has face-skin and body-skin classes
  and is Apache-2.0. Its own model card reports a mean IoU of 71.9 for Monk
  tones 9–10, against about 80–82 for the others, on only 31 subjects. SAM
  2.1 (Apache-2.0) is already the tested T2 tool. BiSeNet face parsing has MIT
  code, but its usual weights come from CelebAMask-HQ, which is
  non-commercial only. Any model must stay out of the render path: an
  offline, pinned matte source, as T5 already plans.
- **Recommendation (§5):** measure first. Add a skin report in a perceptual
  space with a declared target (the presenter's reference, not a population
  line), separate source and grade as `comp product-color` does, and keep
  tolerances as inputs. Then add a skin hold that limits hue rotation and
  chroma gain under saturation and white balance, as a skin-weighted mode of
  CGT T3. Add the CG10 skin lint rules on top. Mattes come through the
  existing slot (T2/T5). Software checks cannot say whether skin looks
  right; every step needs an owner review sheet.

## 2. Current still-shift implementation and its gaps

Files read on `origin/main` (`22fbc2f4`):
`packages/color-science/src/scopes.ts` (`SKIN_LINE_DEGREES`, `chroma709`,
`vectorscopeAngle`, `hsv`),
`packages/animation-engine/src/composition-color-scopes.ts`
(`SKIN_SELECTION`, the `skin` block of `ColorScopesMeasurementSchema`,
`measurementAccumulator`, `skinLine`),
`packages/color-science/src/keys.ts` (qualifiers, OKLab, finesse,
`matteFlicker`),
`packages/animation-engine/src/composition-color-engine.ts`
(`skinProtectionKey`, the `color.vibrance` translation),
`packages/renderer-core/src/composition/render/grade-effects.ts`
(`vibranceSkinWeight`, `vibranceFactors`),
`packages/scene-contract/src/composition/float-grade-effects.ts`
(`grade.key`, `grade.hue-curves`),
`packages/animation-engine/src/composition-auto-color.ts`
(`absoluteSkinDeviation`),
`benchmarks/fixtures/color/cga-synthetic.ts`, the CG0 manifest, and the plan
sections CGA, CGT, CG6, CG10 and CG12 of
[`color-grading-engine-plan.md`](color-grading-engine-plan.md)
(as on `main`; the local copy is stale).

**How it works.**

- **Skin line.** `SKIN_LINE_DEGREES = 123`, documented as "123°
  counter-clockwise from +Cb (the NTSC I axis)". The angle is measured on
  BT.709 Cb/Cr of the _encoded_ sRGB bytes, each normalised to ±0.5
  (`chroma709`: Cb = (B′ − Y′)/1.8556, Cr = (R′ − Y′)/1.5748, which are the
  BT.709-6 item 3.3 factors). The vectorscope image draws the line at that
  angle in dim orange.
- **Skin selection in `comp scopes`.** A chromatic pixel counts as skin when
  HSV hue ≤ 50°, HSV saturation 0.15–0.75 and encoded BT.709 luma 0.15–0.95.
  The report gives the pixel count and fraction, the circular mean of the
  vectorscope angles of those pixels, its signed deviation from 123°, and a
  circular standard deviation as "spread". The schema fixes both
  `lineDegrees` (a literal 123) and the `selection` string.
- **Auto-color.** `absoluteSkinDeviation` is |after| − |before| deviation
  from the same line.
- **Skin protection.** `color.vibrance` (8-bit) weights its boost by
  `1 − protectSkin·skin(hue)`, where `skin` is a smoothstep that is 1 at HSV
  hue 25° and 0 at 0° and 50°, applied in the r ≥ g ≥ b sector only;
  `protectSkin` defaults to 0.7. Under the grade engine this becomes a
  pointwise `grade.key` (HSL qualifier, centre 25°, width 0, softness 25°,
  inverted, gain = protect, offset = 1 − protect) ahead of `grade.primary`
  `colorBoost`. The uniform `saturation` term is outside the protection: the
  vibrance factor is `(1 + saturation)·(1 + vibrance·(1 − s)·(1 − p·skin))`,
  and the grade-engine path refuses a vibrance with uniform saturation.
- **Keys.** `grade.key` offers none, HSL, RGB, luma and a sampled OKLab key
  (picked samples, radius, softness), windows through a matte layer, an
  external matte slot (alpha or luma), finesse and views. In 1.0.0 the key
  is `clamp(gain·Q·W·G·M + offset)`, so the offset is added after the matte.
  `grade.key` 1.1.0 (PR #101, after this note's code reading) adds
  `offsetMode`; mode 1 scales the offset by W·G·M (gap 7).
- **Hue curves.** `grade.hue-curves` index hue by BT.709 vectorscope angle,
  not by HSV hue.
- **Fixtures.** CG0 has a 12-patch skin still: HSV hue 14–32°, saturation
  0.2–0.58, value 0.22–0.95 (manifest). The CGA synthetic clip has three
  skin patches at HSV hue 18–25°.

**Gaps.**

1. **The line's label does not match its plane.** 123° is the I axis on a
   composite U/V plot. On BT.709 Cb/Cr the I direction is about 130.5°
   (§3.1, **computed**). The value still works as a guide, because measured
   faces and the ColorChecker skin patches fall at 118°–131° on this plot
   (§3.2). The code comment and docs should say "a conventional skin line at
   123° on BT.709 Cb/Cr", not "the NTSC I axis".
2. **Three hue definitions for one concept.** Selection and protection use
   HSV/HSL hexcone hue on encoded values. The line, deviation and spread use
   the BT.709 vectorscope angle. Hue curves use the vectorscope angle too.
   HSV hue 0–50° maps to vectorscope angles from about 103° to 164° at
   moderate saturation (**computed**, §3.2). A person cannot read one in terms
   of the other without a conversion.
3. **The selection box is wide in hue and clips both ends of lightness.**
   Measured skin spans about HSV 15–29° (CIELAB h_ab 45–69°), so the 0–50°
   box is about 3.5 times wider. It admits reds below 15° and yellows and
   beiges up to 50°. The production records already saw the effect: on LST066
   the skin key also selected a beret and the floor, and beige and cream are
   protected with skin (plan, reconciliation 2026-12-02). At the other
   limits, the Monk swatches MST 1–2 fail the saturation floor (HSV
   saturation 0.07–0.10), and MST 10 fails the luma floor (Y′ 0.144)
   (**computed**, §3.3). Very light skin in high-key footage is the owner's
   case.
4. **The protection weight peaks on the yellow side of skin.** Weight 1 is
   at HSV 25°, which is about h_ab 62–64° (inner arm, not face). A face at
   HSV 18–20° gets a weight of about 0.8–0.9, and a reddish face at HSV 15°
   about 0.65 (**computed** from `vibranceSkinWeight`).
5. **Only vibrance is protected.** Uniform saturation, white balance, the
   look matrix and LUTs reach skin unprotected. The owner's fixed look is
   saturation ×1.48 plus cooler channel gains (plan, "Evidence from the
   owner's clips"), and §3.11 shows the gains, not the saturation, move
   skin hue.
6. **Deviation is against a fixed line, and spread ignores chroma.** Every
   skin pixel counts equally in the circular mean, however close to neutral.
   Near neutral, small Cb/Cr noise swings the angle, which inflates spread
   and biases the mean. T1's product report already refuses hue verdicts
   below a chroma floor; the skin block does not. The deviation also treats
   the generic line as the target, although the CGA2 work found the restoration
   target is the owner's matched edit, not the line (CGA2 plan, A4 notes).
   The 13.0° offset of the synthetic reference is consistent with non-skin
   patches inside the box (HSV 30°, 45° and 15° colours) being counted
   (**inferred**, not checked).
7. **A matte cannot fully hold skin through the key's offset (known from
   T2).** A matte bound to a key with a non-zero offset leaves `offset` of the
   grade on the held area. That is why T2 held the product with a track
   matte instead (plan, T2 "As run"). **Resolved:** `grade.key` 1.1.0
   `offsetMode` 1 scales the offset by the window, gradient and matte, so a
   matte holds fully; mode 0 stays the default (engine plan decision 16,
   PR #101).

## 3. Survey

### 3.1 Where the skin line comes from, and its angle per plane

- **Origin.** NTSC chroma is `E′Q sin(ωt + 33°) + E′I cos(ωt + 33°)` with
  `E′I = 0.74(E′R − E′Y) − 0.27(E′B − E′Y)` and
  `E′Q = 0.48(E′R − E′Y) + 0.41(E′B − E′Y)`
  ([BBC Engineering summary of BT.470 / SMPTE 170M](https://www.bbceng.info/Technical%20Reviews/World-tv-standards/World%20Analogue%20Television%20Standards%20and%20Waveforms.html);
  its NTSC section swaps the I and Q labels, and its own "Summary of
  equations" gives them as above, which is the conventional form). The I
  axis is 33° from R−Y, so 123° from +(B−Y) on a composite U/V plot. SMPTE
  170M itself was not read (**not verified**).
- **It was not designed as a skin line.** Keith Jack's _Video Demystified_,
  as quoted by [Bram Stout](https://bramstout.nl/en/webbooks/vectorscopes/),
  says skin-tone correction circuits used phase angles from 116° to 126°,
  and that 123° (the +I axis) "simplifies the processing". Stout found no
  early source calling the I line a skin line (the book itself was not read;
  **not verified**).
- **Angle by plane (computed).** The I direction is the R′G′B′ change
  (0.956, −0.272, −1.106) per unit I (inverse YIQ). Its angle from +Cb is:

  | Plane                                                           | Angle of +I |
  | --------------------------------------------------------------- | ----------- |
  | Composite U/V (U = 0.492(B′−Y′), V = 0.877(R′−Y′), BT.601 luma) | 123.0°      |
  | BT.601 component Cb/Cr                                          | 132.5°      |
  | BT.709 component Cb/Cr (still-shift's plot)                     | 130.5°      |
  | BT.2020 non-constant-luminance Cb/Cr                            | 132.3°      |

  The component factors are from
  [BT.709-6](https://www.itu.int/rec/R-REC-BT.709) item 3.3 (1.8556, 1.5748)
  and [BT.2020-2](https://www.itu.int/rec/R-REC-BT.2020) Table 4 (1.8814,
  1.4746). The angle moves because component scaling stretches B−Y and R−Y
  differently from U/V.

- **What tools draw.** Final Cut Pro's indicator is "the human skin tone
  chroma phase … between the yellow and red color bar targets"
  ([Apple](https://support.apple.com/guide/final-cut-pro/vectorscope-display-options-ver761c9f95/mac)).
  The Resolve 18 Colorist Guide describes "a line that indicates the angle
  for skin tone hues" (p. 117). Neither states a number or a plane
  (**not verified** what angle they draw). VEGAS documentation says skin
  falls "slightly to the right" of its I line (search summary; **not
  verified**).
- **In BT.2020 the same skin is elsewhere.** A skin colour carried in a
  BT.2020 signal has different R′G′B′ values and luma weights. The ColorChecker
  light-skin patch moves from 118° (BT.709) to 129° (BT.2020)
  (**computed**). A skin line therefore belongs to one encoding. still-shift
  plots encoded sRGB bytes on BT.709 Cb/Cr, so its 123° is only meaningful
  there.

### 3.2 Where measured skin sits

All values **computed** from the cited published CIELAB values, converted to
sRGB (D65; the D50 chart values with Bradford). "709 angle" is
still-shift's `vectorscopeAngle`. The CIELAB column gives each source's
published values, so the two ColorChecker rows are D50. Their h_ab is taken
after Bradford adaptation to D65, like every other row; in D50 it is 46.1°
(dark skin) and 42.2° (light skin).

| Source                                                    | CIELAB              | h_ab   | HSV hue | 709 angle | OKLCh h |
| --------------------------------------------------------- | ------------------- | ------ | ------- | --------- | ------- |
| ColorChecker dark skin, X-Rite 2016, after Nov 2014 (D50) | 37.54, 14.37, 14.92 | 47.5°  | 16.9°   | 121.0°    | 42.3°   |
| ColorChecker light skin, same                             | 64.66, 19.27, 17.50 | 43.4°  | 14.5°   | 118.0°    | 38.4°   |
| Xiao 2017, Caucasian, all sites (D65)                     | 60.5, 9.0, 14.6     | 58.3°  | 22.6°   | 128.3°    | 52.8°   |
| Xiao 2017, Chinese                                        | 58.5, 9.8, 15.4     | 57.5°  | 22.2°   | 127.8°    | 52.0°   |
| Xiao 2017, Kurdish                                        | 58.0, 9.5, 16.2     | 59.6°  | 23.4°   | 129.4°    | 54.2°   |
| Xiao 2017, Thai                                           | 59.3, 9.7, 17.9     | 61.5°  | 24.6°   | 130.9°    | 56.3°   |
| Xiao 2017, Caucasian forehead                             | 59.2, 11.6, 15.1    | 52.5°  | 19.5°   | 124.3°    | 47.0°   |
| Xiao 2017, Caucasian inner arm                            | 63.0, 5.6, 14.0     | 68.2°  | 27.7°   | 135.2°    | 62.7°   |
| Range h_ab 45–69° at L\* 35–75                            | —                   | 45–69° | 15–29°  | 119–137°  | 40–64°  |

- Xiao et al. measured 960 people at four body sites with a spectrophotometer,
  D65 ([Skin Res Technol 23(1) 2017, CC BY](https://doi.org/10.1111/srt.12295),
  Table 2). Facial a\* is the same across groups. Groups differ most in b\*
  (14.6–17.9) and lightness. Body site matters more than ethnicity for
  redness.
- Wang et al. measured 188 people, including 10 African and 13 South Asian
  subjects. Mean hue was 60°, 54°, 60° and 53° (Oriental, Caucasian, South
  Asian, African). The African group had "a fixed hue angle at about 53o but
  differed in chroma", and the others spanned 45° to 69°
  ([CIC 23, 2015, accepted version](https://eprints.whiterose.ac.uk/id/eprint/91398/)).
  This is the only primary source read here with African subjects, and the
  group is small.
- The ColorChecker patches are redder (h_ab 43–48° adapted to D65, 42–46° in
  D50) and more chromatic than
  the measured means. They are good repeatable references for a chart, but
  not a skin target.
- **Inferred:** a fixed 123° line sits between chart skin (118–121°) and
  measured faces (124–131°). Unedited faces will usually read +1° to +8°
  from it. A "deviation" near zero is not the same as "correct".

### 3.3 Hue, chroma and lightness; ITA° and the Monk scale

- **Hue is narrow, lightness and chroma are wide.** Within the Caucasian
  sample L\* runs from about 29 to 73 (Xiao 2017). In lighter groups,
  lighter skin is less chromatic. In the African group, darker skin is less
  chromatic (Wang 2015). The lowest-chroma skins (very light and very dark)
  are where hue is least stable (**inferred**).
- **ITA°** (individual typology angle) is `atan((L* − 50)/b*)·180/π`
  (Chardon, Cretois & Hourseau, Int J Cosmet Sci 13:191–208, 1991). The
  commonly cited bands are very light > 55°, light 41–55°, intermediate
  28–41°, tan 10–28°, brown −30–10° and dark < −30° (Chardon 1991; Del Bino &
  Bernerd 2013, as summarised in the JID "Cutaneous Colorimetry" methods
  paper; the full texts were not read, **not verified**). ITA ignores a\*,
  so it says nothing about redness or hue.
- **Hue as a second axis.** Thong, Joniak & Xiang (Sony AI) argue that
  fairness work should measure hue as well as tone. They use L\* > 60 for
  light and h\* > 55° for yellow, thresholds from Ly et al.
  ([arXiv 2309.05148, ICCV 2023](https://arxiv.org/abs/2309.05148)).
- **Monk Skin Tone (MST) scale.** Ten tones, released by Google under CC BY
  4.0. The swatch values `#f6ede4 … #292420` were taken from Wikidata and
  secondary pages that say they come from skintone.google; Google's own page
  could not be read as text (**not verified**). The MST was designed for
  human annotation. Schumann et al. found annotators in one region share a
  mental model that differs across regions, and recommend diverse annotators
  and replication
  ([NeurIPS 2023](https://arxiv.org/abs/2305.09073)).
- **What the swatches look like as colour (computed).** MST 1–6 are
  yellower than measured skin (h_ab 74–89°, HSV 30–40°). MST 7–10 fall at
  h_ab 49–67°. MST 1–2 have HSV saturation 0.07–0.10 and MST 10 has luma
  0.144, so still-shift's selection excludes them. The swatches are
  annotation aids, not skin measurements (**inferred**), but they are a
  useful coverage fixture across lightness.
- **Fitzpatrick** (Arch Dermatol 124:869–871, 1988) is a sun-reaction
  phototype, not a colour measure; Thong et al. review its limits for colour.

### 3.4 Memory colour and preferred skin

- Bartleson's memory-colour study (JOSA 50:73–77, 1960) found memory colours
  shift toward the object's dominant attribute. Later papers report that
  remembered and preferred Caucasian skin was more saturated and yellower
  than measured skin (abstract and secondary summaries only; **not
  verified**). Bartleson & Bray (1962) and Sanders (1959) studied preferred
  flesh reproduction (cited by Zeng & Luo; not read).
- Zeng & Luo had African, Caucasian and Oriental observers judge nine
  renditions of an African, a Caucasian and an Oriental portrait. "The
  preferred hue angle in CIELAB adapted to the D50 white point is about 49o
  in all three groups"; preferred chroma was 30.3–32.6. Oriental observers
  preferred slightly less chroma
  ([CIC 19, 2011](https://library.imaging.org/admin/apis/public/api/ist/website/downloadArticle/cic/19/1/art00043)).
  The preferred chroma is well above measured skin (C\* 17–21 in Xiao 2017).
- Yendrikhovskij, Blommaert & de Ridder (1999) built a model of memory
  prototypes, but its experiment used a banana, not skin
  ([Color Res Appl 24(6)](<https://doi.org/10.1002/(SICI)1520-6378(199912)24:6%3C393::AID-COL3%3E3.0.CO;2-Z>)).
- **Inferred for grading:** lifting skin chroma toward preference is
  normal, but pushing its hue is not supported by these studies, and the
  preferred hue does not differ by ethnicity in Zeng & Luo. One study with
  three images is thin evidence. It needs a human check on the owner's
  footage.

### 3.5 How colorists handle skin

From the official
[Colorist Guide to DaVinci Resolve 18](https://documents.blackmagicdesign.com/UserManuals/DaVinci-Resolve-18-Colorist-Guide.pdf),
Lesson 3, "Correcting and Enhancing Isolated Areas", pp. 95–121 (printed page numbers):

- **Balance first.** The manual-skin exercise starts from a clip "already
  … normalized with Primaries color wheels" (p. 113).
- **Isolate a clean skin patch.** The guide puts a temporary circle window on
  the face so the scope reads only skin (pp. 115–116).
- **Use the indicator as a warning, not a target.** It is "not meant as a
  strict determiner of all skin hues"; cool undertones lean red, warm ones
  yellow; look for "arcs or distortions in the trace" (p. 117).
- **Tighten hue with Hue vs Hue,** aiming to place the trace "parallel to"
  the indicator rather than on it (pp. 117–118).
- **Then saturation with Hue vs Sat.** "Generally, darker skin tones require
  less saturation, while lighter skin tones require more" (p. 120), and
  "Getting too aggressive … can result in plastic-looking or overly saturated
  skin" (p. 121).
- **Escalate selection only when needed:** HSL curves first, then the
  qualifier or Magic Mask (p. 119). Keying selects by hue, saturation or
  luminance; windows select by shape; Magic Mask "automatically detect[s] and
  track[s] objects and people" (Lesson 1, p. 8).
- **Protect skin from a strong primary.** The guide lists an "Overpowering
  primary grade" (for example a cold look) as a reason to bring skin back,
  which restores "chromatic contrast" (p. 109).
- **Face Refinement** (Studio only) detects and tracks a face and builds a
  travelling matte, with skin Midtone, Color Boost, Tint and smoothing
  controls. Its matte "can be compromised" when skin matches hair, clothes or
  surroundings (pp. 105–111).
- **Color Warper** adjusts hue and saturation (or chroma and luma) on a mesh
  with smooth transitions between hues (pp. 95–101).
- **"There is no single standard."** The guide's sidebar says there are "too
  many skin tones and undertones" to set standards by region or race, and
  ends with the colorist's judgement on a grading monitor (p. 119).

Other tools:

- **Final Cut Pro** has a skin tone indicator on its vectorscope (Apple,
  §3.1). Its Color Board and curves workflow was not read.
- **Adobe Premiere Pro / Lumetri.** Adobe's help pages returned HTTP 403.
  Third-party tutorials describe a skin tone line on "Vectorscope YUV", HSL
  Secondary and a skin-tone selector in the Hue Saturation curves (**not
  verified**).
- **Baselight.** Base Grade works in perceptual brightness zones, with flare,
  exposure and tint (FilmLight v5 datasheet; Lowepost article). Baselight 6.0
  added Face Track, an ML tool that tracks faces and "unwraps" the face skin
  into a constant UV space for grading and beauty work
  ([FilmLight press release](https://www.filmlight.ltd.uk/store/press_releases/filmlight-releases-baselight-6-0/);
  the UV detail is from an interview on digitalmediaworld.tv). No FilmLight
  manual section on skin was found (**not verified**).

**Inferred workflow pattern:** balance → select skin (key ∩ window, or a
tracked face matte) → narrow skin hue spread (hue vs hue) → set skin
saturation (hue vs sat) → apply the look while holding skin back (a
qualifier or layer above the look) → judge on a monitor. still-shift has
the operators for most of this (`grade.key`, `grade.hue-curves`, mattes). It
lacks a skin measurement in the right space, a skin hold on saturation and
white balance, and lint rules.

### 3.6 Diverse skin, mixed light, and fixed hue ranges

- **Very dark skin.** Low chroma makes hue unstable. HSV saturation of dark
  pixels is inflated, because it divides by max (**inferred**). A luma floor
  excludes it outright (MST 10, §3.3). Learned models also do worse there
  (§3.8).
- **Very light skin.** Low chroma again. HSV saturation can fall below 0.15
  (MST 1–2). In high-key footage like the owner's (median luma about 0.72),
  more skin sits in this range (**inferred**). Small white-balance changes
  rotate its hue a lot (§3.11).
- **Coloured and mixed light.** Under one camera white balance, skin
  chromaticity moves along a "skin locus" that follows the Planckian locus as
  the light's colour temperature changes, and the locus depends on the camera
  (Störring; Soriano, Martinkauppi et al.,
  [Pattern Recognition 36(3), 2003](<https://doi.org/10.1016/S0031-3203(02)00089-4>);
  abstracts and summaries only, **not verified** in full). A fixed hue box
  fails when the light is not neutral; the Resolve guide says the same of
  gels and mixed light (p. 119). Kakumanu et al. survey illumination
  adaptation for skin detection
  ([Pattern Recognition 40(3), 2007](https://doi.org/10.1016/j.patcog.2006.06.010);
  not read in full).
- **Distractors.** Wood, sand, beige fabric, cream product and warm walls
  share skin hue. The owner's records already show this (LST066 beret and
  floor; LST121 cream trousers and wall).
- **Inferred conclusion:** a single fixed hue range is a usable first pass on
  neutral light, but not a selection method. Selection needs a region or
  matte, or a sample-based key from the actual subject.

### 3.7 Perceptual spaces for a skin region

- **CIELAB / LCh.** All the skin data above are in CIELAB, so tolerances
  and targets can be stated directly. Hue uniformity is imperfect in blue,
  which skin does not reach (**inferred**).
- **OKLab / OKLCh** ([Ottosson 2020](https://bottosson.github.io/posts/oklab/))
  is already in `@still-shift/color-science` and used by the sampled key and
  `comp probe`. Skin h in OKLCh is about 5° below CIELAB h_ab here (§3.2
  table). It is cheap and invertible, which suits a GPU kernel.
- **CAM16-UCS and Jzazbz** model surround and absolute luminance. For SDR
  display-referred 8-bit footage they add cost without a clear benefit
  (**inferred**).
- **Proposal basis (inferred):** state targets and tolerances in CIELAB
  (to match the data and T1's product report), and compute keys and holds
  in OKLab (to match the existing engine). Convert a declared CIELAB
  target once at parameter time.

### 3.8 Automatic skin detection, segmentation and face tracking

- **Classical colour rules.** Sobottka & Pitas used HSV hue 0–50° and
  saturation 0.23–0.68 (Signal Processing: Image Communication 12(3), 1998;
  as summarised by Kakumanu 2007). still-shift's box is the same hue range
  with a wider saturation range (**inferred** shared origin, via chroma-node
  or not). Such rules were tuned on "yellow and white" skin, per the
  summaries, and fail on distractors and coloured light.
- **Learned, permissive licences:**
  - **MediaPipe Selfie Multiclass** (ViT, 256×256 or 512×512): background,
    hair, body-skin, face-skin, clothes, others. Apache-2.0 per its
    [model card](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20Multiclass%20Segmentation.pdf).
    Not for "applications that require pixel perfect masks". Fairness
    table on 1,902 instances annotated with MST: mean IoU 79.98–82.17 for
    tones 1–8, 71.86 for tones 9+10 (512 model; 68.25 for the 256 model),
    with only 31 instances (1.6 %) in that group. Google judges it fair by
    a one-standard-deviation rule. A community question about the weights'
    commercial terms is open
    ([issue #6425](https://github.com/google-ai-edge/mediapipe/issues/6425)).
  - **MediaPipe Face Mesh V2 / Face Landmarker:** Apache-2.0 per its model
    card, evaluated on Fitzpatrick types 1–6, not MST. Landmarks can drive a
    face window and a tracker without a skin classifier.
  - **SAM 2.1:** Apache-2.0 code and weights (LICENSE). Promptable, not
    skin-specific. T2 used it: skin mattes failed edge jitter
    (motion-compensated p95 up to 5.84 px on S04), and no skin was graded
    through a matte (plan, T2).
- **Learned, restricted:**
  - **BiSeNet face parsing** (zllrunning/face-parsing.PyTorch): code MIT. The
    weights people use are trained on CelebAMask-HQ, which is "available for
    non-commercial research purposes only" (dataset README). **Inferred:**
    the weights cannot be used here.
  - **SAM 3:** a custom "SAM License" from Meta, not Apache. Needs a
    licence review before any use.
- **Copyleft for reference:** darktable is GPL-3.0; its skin-related masks
  were not inspected.
- **Determinism.** Model inference is float arithmetic whose results can
  differ by backend, delegate, thread count and hardware (**inferred**; no
  primary source checked for MediaPipe). still-shift's contract is
  byte-identical repeat renders and Canvas/WebGL parity within one code. So a
  model must never run in the render path. It can only write a matte asset
  offline, pinned by model and runtime hashes, which the render reads as an
  ordinary matte layer. This is the T5 plan and the depth worker's pattern
  ([`services/depth-worker`](../services/depth-worker/README.md)).
  T5 already asks that "the same input and model version give the same
  matte"; that check should compare bytes on one machine and record whether
  it holds across machines.
- **Temporal stability.** Per-frame segmentation chatters at edges. T2's
  measures (edge jitter, area flicker, added edge flicker after motion
  compensation) and CG6's `matteFlicker` already cover this. On skin the
  owner has not yet set a jitter bound (decision 15). Skin edges meet hair,
  clothes and background, so their halo shows more than a cream trousers
  edge on a cream wall (**inferred**).

### 3.9 Measurement and metrics

- **Reference patches.** ColorChecker Classic dark and light skin: CIELAB
  (D50) 37.54/14.37/14.92 and 64.66/19.27/17.50 after November 2014, and
  37.986/13.555/14.059 and 65.711/18.13/17.81 before (X-Rite 2016, as
  transcribed in
  [colour-science](https://github.com/colour-science/colour/blob/develop/colour/characterisation/datasets/colour_checkers/chromaticity_coordinates.py),
  BSD-3-Clause). The X-Rite page itself was not read (**not verified**).
  Chart patches suit chart-match solvers and fixtures. They are not a skin
  target.
- **Distances.** T1 measures a product as a\*/b\* distance with ΔL\* kept
  apart, and calibrated on the owner's calls (decision 11). The same
  structure fits skin: a grade is judged on how far it _moved_ skin (added
  distance), not on distance to a population ideal. CIEDE2000 weights hue
  differences more than chroma differences in this region (CIE 142-2001;
  Sharma, Wu & Dalal, Color Res Appl 30(1), 2005; not re-read, **not
  verified**). That matches the point that hue errors in skin matter more.
  Either can be reported; the verdict should use the one the owner calibrates.
- **Proposed measures (inferred):**
  - skin median L\*, C\*, h_ab (and OKLCh), plus ITA° as a lightness proxy;
  - hue spread: chroma-weighted circular standard deviation, with pixels
    below a chroma floor counted but not used for hue;
  - deviation from a _declared target_ (a reference still of the presenter,
    or a stated h_ab), not from a fixed line;
  - grade shift on the same pixels (source vs graded), as T1;
  - shot-to-shot skin distance (median a\*b\*) between adjacent shots;
  - frame-to-frame noise per shot, so tolerances sit above it (T1 found b\*
    noise up to 2.8 in moving shots).
- **Published tolerances.** None were found for skin in motion pictures. The
  Resolve guide says none exist (p. 119). Preference ellipses exist for
  stills (Zeng & Luo). Tolerances must come from owner calibration.

### 3.10 Skin in AI-generated video

- **Not verified:** no primary source was found that measures skin colour in
  Google Flow / Veo output, or that documents "plastic", "orange" or "flat"
  skin as a model property. The owner's own measurements (flat, neutral,
  high-key; plan, "Evidence from the owner's clips") are the only evidence
  for this footage.
- Thong et al. found StyleGAN3 and a diffusion model trained on FFHQ
  reproduce the dataset's skew toward light and red skin (about 82–83 % red
  hue; Table 2 of arXiv 2309.05148). That is about image models and
  demographic skew, not grading.
- The Resolve guide warns that over-processing gives "plastic-looking or
  overly saturated skin" (p. 121). That applies to any grade, including the
  owner's saturation boost.

### 3.11 What the owner's look does to skin (inferred)

Model: saturation ×1.48 about BT.709 luma on encoded values, then channel
gains R 0.934, G 0.942, B 1.012 applied to encoded values. The plan reports
the fit but not the domain of the gains, so this is an **assumption**.
Values **computed**:

| Skin                                   | Source h_ab / C\* / 709° | Saturation only       | Saturation + gains    |
| -------------------------------------- | ------------------------ | --------------------- | --------------------- |
| Xiao Caucasian mean                    | 58.3° / 17.2 / 128.3°    | 57.4° / 26.0 / 128.3° | 50.4° / 21.4 / 122.9° |
| Xiao Thai mean                         | 61.5° / 20.4 / 130.9°    | 60.3° / 30.9 / 130.9° | 55.8° / 26.1 / 127.2° |
| Pale, high-key (L\* 75, C\* 12, h 55°) | 55.0° / 12.0 / 125.4°    | 54.4° / 18.1 / 125.4° | 36.1° / 13.6 / 113.1° |
| Dark (L\* 35, C\* 15, h 53°)           | 53.0° / 15.0 / 124.8°    | 52.3° / 22.9 / 124.8° | 47.9° / 19.9 / 121.3° |

- Saturation about luma on encoded values scales Cb and Cr together, so the
  vectorscope angle cannot move. CIELAB hue moves by about 1°.
- The gains rotate skin toward red and pink. The pale case moves 19°, which
  is far outside the measured skin range (h_ab 45–69°).
- The look also lowers L\* by about 1.6–3.7 (most on pale skin, least on
  dark), consistent with the plan's "luma
  about −5 %".
- So a skin hold must cover white balance and channel gains, and it matters
  most on pale skin. Whether the owner sees the pale case as wrong is a
  visual question.

## 4. Implementations / tools

Licences were checked on 2026-12-09. **CL** marks copyleft: read only.
still-shift itself is GPL-3.0-only on `main` (`LICENSE`, `package.json`),
so GPL code is licence-compatible. The grain research still treated
copyleft as reference only; see open question 8.

| Project                                                                              | What is relevant                                                                      | License (verified from)                                                                                                       | Flag                                                           | Use in still-shift                                              |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | --------------------------------------------------------------- |
| DaVinci Resolve (Colorist Guide 18)                                                  | Skin tone indicator, HSL curves, qualifier, Color Warper, Face Refinement, Magic Mask | Proprietary manual                                                                                                            | —                                                              | Workflow reference                                              |
| Final Cut Pro                                                                        | Skin tone indicator                                                                   | Proprietary                                                                                                                   | —                                                              | Workflow reference                                              |
| Premiere Pro Lumetri                                                                 | Skin line, HSL Secondary (third-party descriptions)                                   | Proprietary                                                                                                                   | —                                                              | Not verified                                                    |
| Baselight                                                                            | Base Grade, Face Track (ML, UV unwrap)                                                | Proprietary                                                                                                                   | —                                                              | Design reference                                                |
| [MediaPipe](https://github.com/google-ai-edge/mediapipe) Selfie Multiclass           | Face-skin and body-skin classes                                                       | Apache-2.0 (repo LICENSE; model card)                                                                                         | Permissive; bias at MST 9–10; weight terms questioned in #6425 | Candidate offline matte source                                  |
| MediaPipe Face Landmarker / Face Mesh V2                                             | Face landmarks for a tracked face window                                              | Apache-2.0 (model card)                                                                                                       | Permissive                                                     | Candidate tracker input (CG12)                                  |
| [SAM 2.1](https://github.com/facebookresearch/sam2)                                  | Promptable video segmentation                                                         | Apache-2.0 (LICENSE)                                                                                                          | Permissive                                                     | Tested in T2                                                    |
| [SAM 3](https://github.com/facebookresearch/sam3)                                    | Promptable concept segmentation                                                       | SAM License (custom, LICENSE)                                                                                                 | Review needed                                                  | Not without review                                              |
| [face-parsing.PyTorch](https://github.com/zllrunning/face-parsing.PyTorch) (BiSeNet) | Face parsing incl. skin                                                               | Code MIT (LICENSE); usual weights from [CelebAMask-HQ](https://github.com/switchablenorms/CelebAMask-HQ), non-commercial only | **Weights unusable** (inferred)                                | No                                                              |
| [OpenCV](https://github.com/opencv/opencv)                                           | Colour conversions; classical detectors                                               | Apache-2.0 (LICENSE, 4.x)                                                                                                     | Permissive                                                     | Not needed: color-science covers the maths                      |
| [colour-science](https://github.com/colour-science/colour)                           | ColorChecker reference data; CIEDE2000; ITA not included                              | BSD-3-Clause (LICENSE)                                                                                                        | Permissive                                                     | Reference vectors and fixture values (development only, as CG0) |
| [OpenColorIO](https://github.com/AcademySoftwareFoundation/OpenColorIO)              | No skin tooling; transforms already ported                                            | BSD-3-Clause                                                                                                                  | Permissive                                                     | Already a reference                                             |
| darktable                                                                            | Masks and colour tools (not inspected for skin)                                       | GPL-3.0                                                                                                                       | **CL**                                                         | Ideas only                                                      |
| Monk Skin Tone scale                                                                 | Ten swatches; MST-E examples dataset                                                  | CC BY 4.0 (Wikidata, secondary pages; Google page not read as text)                                                           | Attribution required                                           | Coverage fixture, with attribution                              |
| Xiao et al. 2017 skin data                                                           | CIELAB means and ranges                                                               | Article CC BY                                                                                                                 | Attribution                                                    | Fixture targets                                                 |

## 5. Recommendation

**Measure skin in a perceptual space against a declared target, then add a
skin hold that covers saturation and white balance, then lint.** Keep every
model offline. Fit the work into the existing milestones: measurement and
lint in CG3/CG10, the hold beside CGT T3, matching in CGT T4, mattes in
CGT T5/CG12. A small skin slice could be grouped as "CGS" if the owner
prefers, but it does not need a new milestone.

Proposed order:

1. **S1 — Skin measurement (CG3/CG10).** A `skin` report in `comp scopes`
   version 2, or a `comp skin` command shaped like `comp product-color`.
   Selection by region, matte, or sampled key; the HSV box stays only as a
   labelled fallback. Output in CIELAB and OKLCh with a chroma floor,
   chroma-weighted spread, source vs graded on the same pixels, deviation
   from a declared target, and per-shot frame noise. No default pass/fail.
   Fix the line's documentation (gap 1) without changing the stored 123°.
2. **S2 — Fixtures.** Skin sweeps that hold hue and vary L\* and C\* across
   the MST range; the ColorChecker skin patches; Xiao group means; the same
   patches under Planckian casts (2,700–10,000 K) and a green and magenta
   cast; distractors (cream, beige, wood, sand, red fabric). Record
   selection recall per MST level and false selection per distractor.
3. **S3 — Skin hold.** A pointwise mode of the CGT T3 OKLCh operator, or a
   `grade.key` option, that limits how far keyed pixels may rotate in hue
   and grow in chroma under the operations it scopes. Its key uses
   `grade.key` `offsetMode` 1, so the offset does not leak through a matte
   (gap 7, resolved in 1.1.0).
4. **S4 — Lint (CG10).** Rules: skin hue deviation from target, skin hue
   spread growth, skin chroma above a bound, and shot-to-shot skin distance.
   Tolerances are inputs until calibrated.
5. **S5 — Matching (CGT T4).** Align skin a\*/b\* to the presenter's
   reference, through a matte, after decision 15.
6. **S6 — Mattes (CGT T5 / CG12).** Offline worker; MediaPipe multiclass as
   a second candidate beside SAM 2.1 for skin specifically, if the owner
   approves it.

### Parameter sketch (proposal, not decided)

Skin measurement spec (S1):

| Field         | Proposed meaning                                                                                                                         |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `select`      | `region`, `matte` (layer slot), `sampled` (OKLab samples and radius), or `fallback` (today's HSV box, named as such)                     |
| `chromaFloor` | C\* below which a pixel counts for lightness but not for hue (for example 4)                                                             |
| `target`      | `{ lab: [L, a, b] }`, or `{ image, region }` (a reference still of the presenter), or `{ hab, tolerance }`; no default                   |
| `report`      | median L\*, C\*, h_ab, OKLCh h, ITA°; chroma-weighted circular spread; vectorscope angle and its deviation from 123° kept for continuity |
| `grade`       | shift between source and graded on the same pixels (a\*b\* offset, ΔL\*, Δh)                                                             |
| `frames`      | samples per shot, with per-shot noise reported                                                                                           |
| `tolerance`   | optional `addedDistance`, `hueShift`, `chromaRatio`; absent means every verdict is null                                                  |

Skin hold (S3), pointwise in OKLCh, scoped by a key:

| Parameter         | Proposed meaning                                                                                                                     |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `holdHue`         | 0–1. Share of the hue rotation made by the scoped operations that is undone on keyed pixels                                          |
| `chromaGainMax`   | Largest chroma ratio (graded/source) allowed on keyed pixels, for example 1.3; above it chroma is pulled back at constant L and h    |
| `lightnessFollow` | 0–1. How much of the scoped lightness change keyed pixels keep (1 = all)                                                             |
| `keyOffsetMode`   | Superseded: shipped as `grade.key` 1.1.0 `offsetMode` (0 adds the offset to the frame; 1 scales it by W·G·M, so a matte holds fully) |

Lint rules (S4): `skin-hue-deviation` (vs target, degrees), `skin-spread-growth`
(after − before), `skin-chroma` (C\* bound or ratio), `skin-shot-mismatch`
(adjacent shots, a\*b\* distance). Each needs a passing and a failing fixture
(CG10 rule).

### Main risks

- **Fairness.** Correcting every skin toward one hue erases real undertone
  differences (b\* differs by group; Xiao 2017). Targets must be per person
  (a reference still), not a population line. Do not output MST or ITA
  categories as labels of people; report colorimetric values only, if at all
  (open question 6).
- **Low chroma.** Hue on very light, very dark and pale high-key skin is
  noisy. A chroma floor hides some skin from hue measures. Report how many
  pixels were excluded.
- **Model bias and licence.** MediaPipe's own figures show weaker masks for
  MST 9–10, from a small sample. SAM 2.1 skin mattes already failed jitter.
  Any learned matte needs per-tone checks on the owner's material and the
  owner's licence approval.
- **Determinism.** Models only offline, pinned and stored. A hold or key that
  reads a matte leaves the direct pointwise path and renders at 8 bits (plan,
  reconciliation); that was judged acceptable for Flow clips.
- **Compatibility.** `comp scopes` fixes `lineDegrees` and `selection` as
  schema literals, and solver 2 and Look 2 embed the vibrance skin key.
  Changes need a new report or effect version, with old outputs kept.
- **Visual acceptance.** Whether held skin looks natural next to a boosted
  room, and whether pale skin under the cool look reads pink, needs the
  owner's eye on phone-size review sheets. Software agreement is not
  acceptance (AGENTS.md).

## 6. Open questions for the owner

1. What is the skin target: Hana's reference still (per person), the generic
   123° line, or a stated CIELAB hue? Should the line stay only as a scope
   guide?
2. Should `comp scopes` keep today's skin block unchanged and add a new
   report, or move to a versioned skin block (S1)?
3. Should the house look and Look 2 hold skin against saturation _and_
   white balance by default? If so, how much hue rotation and chroma gain may
   skin take?
4. Should `grade.key` gain an offset mode that does not leak through a
   matte (gap 7), or should holds always use a separate held layer as in T2?
5. For skin mattes, should T5 evaluate MediaPipe Selfie Multiclass (Apache-2.0,
   face-skin and body-skin classes, weaker on MST 9–10) beside SAM 2.1? This
   needs your model approval and decision 15's jitter bound.
6. Should skin reports include ITA° or any skin-tone scale at all, given
   fairness concerns, or only L\*, C\* and hue?
7. May S2 commit MST swatch values (CC BY 4.0, with attribution) and Xiao
   2017 means (CC BY) as fixture data?
8. The repository is GPL-3.0-only. Should copyleft code still be treated as
   reference only, as in the grain research, for skin work?
9. Which review sheet calibrates skin tolerances: a blind sheet like
   decision 11, with pale, mid and dark skin crops under the house look?

### Owner answers (2026-12-09)

- **Q1:** the skin target is a reference still of the presenter, per person.
  It is not the generic line or a fixed hue.
- **Q3:** yes. The house look holds skin by default. Skin may gain a little
  chroma, but its hue must not change. The exact limits are not set yet; Q9's
  review sheet calibrates them.
- **Engine plan decision 15(b):** yes. T4 skin matching waits for skin-edge
  evidence: T2's added-edge-flicker measure, run on a skin-matted grade.
  Recorded in the engine plan's owner decisions.
- **Engine plan decision 14:** reviewed. Solver 2 stays the default; see
  [the A6 review results](color-grading-cga2-a6-review-results.json).
- **Q4:** fix it. `grade.key` 1.1.0 adds `offsetMode`; mode 1 lets a matte
  hold fully, and mode 0 stays the default, so existing compositions are
  unchanged ([PR #101](https://github.com/xxibcill/still-shift/pull/101),
  engine plan decision 16).
- **Still open:** Q2 and Q5–Q9, plus decision 15(a).

## 7. Sources

Standards and broadcast references

- ITU-R BT.709-6 (2015), item 3.3: [ITU](https://www.itu.int/rec/R-REC-BT.709)
- ITU-R BT.2020-2 (2015), Table 4: [ITU](https://www.itu.int/rec/R-REC-BT.2020)
- BBC Engineering, _World Analogue Television Standards and Waveforms_ (NTSC equations; based on BT.470, BT.1700, SMPTE 170M): [page](https://www.bbceng.info/Technical%20Reviews/World-tv-standards/World%20Analogue%20Television%20Standards%20and%20Waveforms.html)
- Bram Stout, _Vectorscopes_ (history of the I line; quotes Keith Jack): [page](https://bramstout.nl/en/webbooks/vectorscopes/)

Manuals

- Blackmagic Design, _The Colorist Guide to DaVinci Resolve 18_, Lesson 3, pp. 95–121, and p. 8: [PDF](https://documents.blackmagicdesign.com/UserManuals/DaVinci-Resolve-18-Colorist-Guide.pdf)
- Apple, _Final Cut Pro User Guide_, "Vectorscope display options": [page](https://support.apple.com/guide/final-cut-pro/vectorscope-display-options-ver761c9f95/mac)
- FilmLight, _Baselight 6.0_ press release: [page](https://www.filmlight.ltd.uk/store/press_releases/filmlight-releases-baselight-6-0/); Baselight v5 datasheet: [PDF](https://www.filmlight.ltd.uk/pdf/datasheets/FL-BL-DS-0853-Baselightv5.pdf)

Skin colour measurement and preference

- Xiao K. et al., _Characterising the variations in ethnic skin colours: a new calibrated data base for human skin_, Skin Res Technol 23(1):21–29, 2017 (CC BY): [DOI](https://doi.org/10.1111/srt.12295), [full text](https://eprints.whiterose.ac.uk/id/eprint/100718/)
- Wang M., Xiao K., Wuerger S., Cheung V., Luo M.R., _Measuring human skin colour_, CIC 23, 2015: [accepted version](https://eprints.whiterose.ac.uk/id/eprint/91398/)
- Zeng H., Luo R., _Preferred Skin Colours of Africans, Caucasians, and Orientals_, CIC 19, 2011: [PDF](https://library.imaging.org/admin/apis/public/api/ist/website/downloadArticle/cic/19/1/art00043)
- Cooksey C., Allen D., Tsai B., _Reference Data Set of Human Skin Reflectance_, J Res NIST 122:26, 2017 (100 spectra; not used for numbers here): [DOI](https://doi.org/10.6028/jres.122.026)
- Bartleson C.J., _Memory colors of familiar objects_, JOSA 50:73–77, 1960: [PubMed](https://pubmed.ncbi.nlm.nih.gov/13797246/)
- Yendrikhovskij S.N., Blommaert F.J.J., de Ridder H., _Representation of memory prototype for an object color_, Color Res Appl 24(6):393–410, 1999: [Wiley](<https://doi.org/10.1002/(SICI)1520-6378(199912)24:6%3C393::AID-COL3%3E3.0.CO;2-Z>)
- Chardon A., Cretois I., Hourseau C., _Skin colour typology and suntanning pathways_, Int J Cosmet Sci 13:191–208, 1991 (via secondary summaries)

Skin tone scales and fairness

- Monk Skin Tone scale: [skintone.google](https://skintone.google/get-started); [Wikidata Q111974129](https://www.wikidata.org/wiki/Q111974129)
- Schumann C. et al., _Consensus and Subjectivity of Skin Tone Annotation for ML Fairness_, NeurIPS 2023: [arXiv 2305.09073](https://arxiv.org/abs/2305.09073)
- Thong W., Joniak P., Xiang A., _Beyond Skin Tone: A Multidimensional Measure of Apparent Skin Color_, ICCV 2023: [arXiv 2309.05148](https://arxiv.org/abs/2309.05148)

Skin detection and segmentation

- Kakumanu P., Makrogiannis S., Bourbakis N., _A survey of skin-color modeling and detection methods_, Pattern Recognition 40(3):1106–1122, 2007: [DOI](https://doi.org/10.1016/j.patcog.2006.06.010)
- Soriano M., Martinkauppi B., Huovinen S., Laaksonen M., _Adaptive skin color modeling using the skin locus for selecting training pixels_, Pattern Recognition 36(3), 2003: [DOI](<https://doi.org/10.1016/S0031-3203(02)00089-4>)
- Sobottka K., Pitas I., _A novel method for automatic face segmentation, facial feature extraction and tracking_, Signal Processing: Image Communication 12(3):263–281, 1998 (via Kakumanu 2007)
- Google, _Model Card: Multiclass Segmentation_ (2023): [PDF](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20Multiclass%20Segmentation.pdf); _Model Card: MediaPipe Face Mesh V2_: [PDF](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20MediaPipe%20Face%20Mesh%20V2.pdf); [mediapipe issue #6425](https://github.com/google-ai-edge/mediapipe/issues/6425)
- Ottosson B., _A perceptual color space for image processing_ (OKLab), 2020: [post](https://bottosson.github.io/posts/oklab/)

Code and license files

- MediaPipe: [LICENSE](https://github.com/google-ai-edge/mediapipe/blob/master/LICENSE)
- SAM 2: [LICENSE](https://github.com/facebookresearch/sam2/blob/main/LICENSE); SAM 3: [LICENSE](https://github.com/facebookresearch/sam3/blob/main/LICENSE)
- face-parsing.PyTorch: [LICENSE](https://github.com/zllrunning/face-parsing.PyTorch/blob/master/LICENSE); CelebAMask-HQ: [README](https://github.com/switchablenorms/CelebAMask-HQ)
- OpenCV: [LICENSE](https://github.com/opencv/opencv/blob/4.x/LICENSE)
- colour-science: [chromaticity_coordinates.py](https://github.com/colour-science/colour/blob/develop/colour/characterisation/datasets/colour_checkers/chromaticity_coordinates.py), [LICENSE](https://github.com/colour-science/colour/blob/develop/LICENSE)

### Not verified

- SMPTE 170M and ITU-R BT.1700 primary text (the I and Q equations come from the BBC summary, which mislabels I and Q in one section).
- Keith Jack's _Video Demystified_ quote on 116–126° skin phase (seen only via Bram Stout).
- The angle and plane that Resolve, Final Cut Pro, Premiere Pro and VEGAS use to draw their skin lines.
- Adobe's own Lumetri documentation (HTTP 403); Lumetri claims come from third-party tutorials.
- Any FilmLight manual section on skin; Face Track's UV-unwrap detail comes from an interview.
- The MST swatch hex values and CC BY 4.0 licence on Google's own page (read from Wikidata and secondary pages).
- Full texts of Chardon 1991, Del Bino & Bernerd 2013, the JID colorimetry paper, Bartleson 1960/1962, Sanders 1959, Sobottka & Pitas 1998, Soriano 2003, Kakumanu 2007 and Sharma 2005 (abstracts, summaries or citations only).
- The X-Rite 2016 ColorChecker page (values read from colour-science's transcription).
- Whether MediaPipe inference is byte-reproducible on one machine or across machines.
- Any primary source on skin colour problems specific to Google Flow / Veo or other text-to-video models.
- The domain (encoded or linear) of the owner's fitted channel gains, which §3.11 assumes to be encoded.
