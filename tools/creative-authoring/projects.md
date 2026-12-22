# Running a prepared composition project

Use the [pilot environment](README.md#p0-discovery). New jobs share the
guard, pending queue, source map, diagnostics, native frames and resume
checks. The earlier passage and comparison adapters still run their own
cross-shot checks. The project format has no dependency on those layouts,
their media or the discovery ledger.

## Inputs

Start with an empty local folder. Place a compiled Still Shift
`composition-1` document at `<id>/composition.json` for each job.
Use lowercase letters, numbers, underscores and dashes in IDs. The first
character must be alphanumeric. Use local absolute paths and SHA-256 for
font assets. Other asset types are outside version 1. A job with a `media`
object, keyed by asset ID, becomes version 2, which adds images, PNG sequences, video, text and gap
rules and per-stage reuse. See the [authoring guide](authoring.md). Put any
external voice or mix WAVs at the folder root.

A minimal `jobs.json` is a list of objects with an `id` each. This example
also checks a spoken phrase and a moving graphic.

```json
[
  {
    "id": "radio",
    "first": 72,
    "audio": { "file": "voices.wav", "firstSample": 12000 },
    "cues": [
      { "id": "ask", "layers": ["ask"], "local": [3, 48], "text": "Ready?" }
    ]
  },
  {
    "id": "solar",
    "bounds": [{ "layer": "morning", "rect": [48, 24, 912, 516] }]
  },
  { "id": "poster" }
]
```

```sh
T=tools/creative-authoring
O=dist/creative/my-project
node "$T/bind.mjs" "$V" "$O"
node "$T/runner.mjs" check "$V" "$O"
```

Binding writes a new `project.json` with the runtime pin, composition and
WAV hashes. It refuses to replace an existing project. The runner consumes
the bound file only. Keep `jobs.json` as the authoring draft. Use a fresh
folder for revisions. A generator can emit `project.json` directly, as in
[the runnable example](example.mjs). Run check before submission.

- A job is one pre-cut composition. `first` defaults to zero and gives
  the full timeline origin for the source map. It never trims picture or
  implicitly moves speech. `frames` and `fps` default to the document's
  frame count and rate and must match it. Rates are 24, 30 or 60 fps.
- The default output is `mp4` for moving picture and `png` for one frame.
  H.264 uses even dimensions. A PNG must be a single silent frame.
  Missing or null audio means silent. Explicit audio requires a 48 kHz
  mono or stereo PCM16 WAV and a zero-based `firstSample`. Include the
  entire picture duration after that sample. Audio is trimmed without
  stretching and encoded to AAC. This route uses the supplied WAV only.
- Cues are optional. All referenced layers in a cue must match its
  half-open local frame range. Use separate cues for different spans.
  An optional exact text check requires one layer. Decorative layers
  remain in the map even when no cue names them.
- Bounds are opt-in composition-space rectangles [left, top, right, bottom]
  for flat unparented solids. Every active frame is checked at all four
  transformed corners, including translation, rotation, anchor, scale and skew.
  Choose a larger rectangle to allow intentional overscan. This check
  covers geometry only. Inspect masks, other effects and text separately.

## Render and resume

For short jobs run `bash "$T/render.sh" "$O"`. Use the shared queue for
long jobs per the [dispatch instructions](README.md#p3-shared-runner).
On BUSY the dispatcher registers or identifies a pending job and stops.
A yield leaves an incomplete project. A successful job puts a preview
and verified receipt in each job's `proof/` directory and writes
`complete.json` at the root. Re-entry checks bound inputs, frame hashes and
proof receipts, including already completed stages in a partial run.

The normal check rejects a changed runner fingerprint. To inspect a
historical completed folder without dispatching or updating it, use
`node "$T/runner.mjs" audit "$V" "$O" "$ORIGINAL_FINGERPRINT"` with the
key from a trusted run record. Audit uses the recorded toolchain metadata
and checks the original inputs and output receipts. It does not certify
that the old runner is still installed or allow stale stages to resume.

## Example and verification

Supply a short question and response as local audio. Use a question
shorter than 875 ms and a reply shorter than one second. The example
generates its own 48 kHz mix, a 24 fps dialogue, a 30 fps silent chart
and a one-frame control. No provider or paid generation is involved.

```sh
O=dist/creative/example-new
node "$T/example.mjs" "$V" "$O" "$QUESTION" "$REPLY"
node "$T/runner.mjs" check "$V" "$O"
bash "$T/render.sh" "$O"
```

The [verification record](general-results.json) covers a clean run and a
staged interruption. In a fresh copy retain the inputs, source map, entire
radio proof and frames, and only the solar frames. Leave a partial poster
take outside the completed frame folder. Resume via the same guarded
command and compare all native frames and previews to the clean run.
Only the poster should need native rendering. The separate isolated Python
recovery test exercises actual interruption, yield and BUSY with a dummy
worker. Never interrupt another queue job to test recovery.
