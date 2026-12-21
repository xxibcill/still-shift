# P2 · Comparing two quantities

The viewer should be able to say that output increased by **6 pieces per
day**, from 12 to 18. These are two synthetic observations. This pilot
does not infer daily measurements, an elapsed time or a trend between them.

## Watch and compare

Open `dist/creative/p2-01/review.html` in the pilot worktree. Keep
`comparison.mp4` and `control.png` next to it. Both presentations are silent
to isolate the visual treatment. The page randomizes which comes first,
shows each for 5.5 seconds and asks for the direction, amount, unit and
anything missed before offering replay and preference. The optional JSON
download stays local. Skipping the questions is marked incomplete.

The second exposure can benefit from the first. For a first-look comparison
use only the first answer from each new viewer. Someone who knows the answer
can judge readability and design, but cannot supply a blind comprehension
result. No viewer responses or approval are inferred from technical checks.

## Design and scope

- MG-LIBRARY-READ-v001, no house card. Consulted the library, anti-defaults,
  ledger and draft ho-layered-chronicle v1. Inspected both boards
  `ex:ho-comparison-bread-p05-p07` and `ex:ho-p07-v005-single-hold-counter`.
  Borrowed the sequence of introducing a comparison before explaining its
  difference. Avoided a static field accumulating unrelated labels.
- MG-003 supplies a shared zero. KT06 keeps number and unit in one Thai
  text layer. MG-010 attaches the bracket to the two bar ends. A moving
  indicator hands off attention. The bar lengths never animate through
  invented values. The alternative is the complete static composition.
- [Model](model.mjs) supports two nonnegative integer counts in matching
  units. It rejects missing or invalid values, missing or unequal units and
  an all-zero scale. [Layout](layout.mjs) is specific to this increasing
  example. Keep original layouts available for decreases, ties or other
  domains. No new public preset, dependency or core runtime change.
- Native Canvas2D, 1920 × 1080, 30 fps, runtime 258c64ae. IBM Plex Sans Thai
  Bold is hash-bound with strict coverage. The 6 px axis ends at x=360.
  Bar widths are 864 and 1,296 px. The second appears at frame 36. The guide
  and bracket start at 72. The difference appears at 90 and settles at 105.
  The final 60 native PNGs match the independent control byte for byte.

## Reproduce

Use the [pilot setup](../README.md) with the absolute vault path exported
as `V`. Use a fresh ignored output folder. The first step measures fonts
through the runtime's loopback server. The second takes the shared lease.
On exit 75 the wrapper has registered or identified a pending job. Stop. Run the
last step after the guarded job succeeds. It needs the original KB fixtures.

```sh
T=tools/creative-authoring/comparison
O=dist/creative/p2-new
node --test tools/creative-authoring/*.test.mjs
node "$T/prepare.mjs" "$V" "$O"
bash "$T/render.sh" "$O"
node "$T/evidence.mjs" "$V" "$O"
```

## Evidence and failure cases

[Results](results.json) cover this fixture and the referenced local studies.

- **Meaning** Tests reject a removed ไม่, partial กินเหล้า, a repeated
  word without an ID, unit loss, early quantity text, shifted anchors,
  dishonest length and a wrong zero. Selective emphasis protects designated
  tokens. Quote and caption tests retain every token in order.
- **Pixels** Inspect full-size control and the 360 px frames at 0, 36, 48,
  72, 84, 90, 105 and 164. Both values, Thai marks and the unit remain
  together. Initial axis, bracket and bar probes also picked up the dotted
  guide, zero label and moving indicator. The corrected scan isolates each
  region and allows one pixel of codec variation. It checks each frame.
- **Typography** KT02 v001 and v002 show 17 vs 30 clear columns between
  “the” and “change” at 1280 px, and 5 vs 8 at 360 px. The English threshold
  is specific to that pair. A separate projection of ชิ้น in the P2 still
  retains two gaps at both sizes. Simulating a thick outline by expanding
  that mask closes both. This is a synthetic mask test, not a general Thai
  shaping assessment.
- **Time** Decoded the archived cue-sheet-sync PCM fixtures at 24, 30 and
  60 fps. All 48 clicks matched the picture sample after half-up rounding.
  Raw seconds drifted on 35, up to 800 samples. An independent AAC check
  also matched all 48 targets. Listening to P1's two sweep excerpts at 1×
  cannot locate a soft attack to a sample. Speech stays on its own clock.
- **Seeking** Forward, reverse and seeded evaluation agree on every active
  layer's position, scale and color. Ten decoded seeks, including cuts,
  match continuous decoding at 192 × 108. The largest mean absolute gray
  difference against native PNGs was 2.01/255, below the fixture limit of 4.
  Repeating frame 35 at 36 changes the fingerprint. No 29.97 or VFR claim.
- **Flashes** The advisory whole-frame and 8 × 6 tile check flagged the
  injected frame 56 inversion. The clean clip produced no candidates.
  The test distinguishes a local spike from a sustained change. Inspect
  flagged frames before deciding whether an impact is intentional.
