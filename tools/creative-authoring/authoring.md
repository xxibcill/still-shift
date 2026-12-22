# Authoring speech, media and checked layouts

These are local development tools. They use the pinned Still Shift runtime and
do not change it. Run the commands from the checkout root with the
[pilot environment](README.md#p0-discovery).

| Need                                             | File                                     |
| ------------------------------------------------ | ---------------------------------------- |
| Find a treatment for a brief                     | [discovery.mjs](discovery.mjs)           |
| Turn speech and cuts into frames and samples     | [speech.mjs](speech.mjs)                 |
| Build a runner project from speech               | [speech-project.mjs](speech-project.mjs) |
| Describe and check pictures, sequences and video | [media.mjs](media.mjs)                   |
| Check positions on every frame                   | [bounds.mjs](bounds.mjs)                 |
| Reuse finished stages after an edit              | [reuse.mjs](reuse.mjs)                   |
| Pick frames to look at                           | [diagnose.mjs](diagnose.mjs)             |
| Hand the clock to the Motion Graphics Director   | [director.mjs](director.mjs)             |
| Meter token usage                                | [benchmark/v2](benchmark/v2/README.md)   |

## Discovery

```bash
node tools/creative-authoring/discovery.mjs "$V" '{"brief":"Two voices disagree, then one word repeats"}'
```

- The answer lists up to three options and the viewer task each one solves. All
  are suggestions. No option says that a treatment was accepted.
- `--tasks` lists the viewer tasks. `--full` returns everything known about the
  options. The default answer is about 1 KB or less for the tested briefs.
- A miss returns the task list instead of a weak guess.
- "No photographs" or "ห้ามใช้ตัวอักษร" limits the treatments that need that
  thing. It does not count as a request for it.
- A ban is read from words, so check `constraints.forbid` in the answer. Pass
  `forbid` yourself when a limit must hold.

Run the frozen checks with `evaluate.mjs "$V"`. To test briefs from someone
else, pass their file and `--sealed`. It reports the score without the misses,
so the set stays usable.

## Speech clock

A version 2 spec declares every clock. The compiler has no built-in project,
cut or language.

```json
{
  "version": 2,
  "ticksPerSecond": 1000,
  "fps": 30,
  "sampleRate": 48000,
  "locale": "en",
  "visualEvent": "first-readable",
  "duration": 2000,
  "sources": [
    {
      "id": "take-1",
      "sha256": "0000000000000000000000000000000000000000000000000000000000000000",
      "duration": 1200
    }
  ],
  "editMap": [
    { "id": "lead", "silence": true, "edit": [0, 300] },
    {
      "id": "cut-1",
      "sourceId": "take-1",
      "edit": [300, 1500],
      "source": [0, 1200]
    },
    { "id": "tail", "silence": true, "edit": [1500, 2000] }
  ],
  "passages": { "main": [0, 2000] },
  "cues": [{ "id": "hello", "text": "Hello there", "edit": [300, 1500] }]
}
```

- Ranges are half-open. `ticksPerSecond` must divide 48,000, so each tick is a
  whole sample. Frame rates are 24, 30 and 60.
- The edit map covers the timeline once per `track`, with declared silence.
  Speech plays at its recorded speed. A gap, overlap or speed change is an error.
- `visualEvent` is a choice. `first-readable` uses the first frame at or after
  the voice, so text never appears early. `peak` uses the nearest frame and
  allows `pre` frames before it. A cue can override the event.
- Text splits only between whole letters with their marks, so Thai vowels and
  tone marks stay attached. `words` need measured times. Without them use
  `parts`, which make no timing claim.
- A sound binds to `speech` or `visual`. A picture edit moves only sounds bound
  to `visual`. Only a bus declared as `music` can drop.
- A cue that starts before a passage is carried in with `carryIn`. Its settle
  and end are clipped to the passage.
- `patchSpeech` edits `color`, `art` and `visual`. Words, sources and speech
  times cannot be patched.

`prepareSpeech` joins speech only. When the spec has `sfx` or `music`, make the
finished mix from the compiled `sounds` and `music`, and pass its path as `mix`.
Without one the project is refused.

`prepareSpeech` checks source hashes, joins the audio and requires one layer per
cue on its exact frames. [speech-example.mjs](speech-example.mjs) builds a Thai
30 fps piece and an English 24 fps piece with macOS voices.

```bash
node tools/creative-authoring/speech-example.mjs "$V" dist/creative/my-speech
```

## Pictures, sequences and video

Add `media` to a job in `jobs.json`. `bind.mjs` then writes project version 2.

```json
[
  {
    "id": "mixed",
    "media": {
      "logo": { "alpha": "straight" },
      "footage": { "alpha": "opaque", "embeddedAudio": "ignored" }
    },
    "audio": { "file": "mix.wav", "firstSample": 0 }
  }
]
```

- `describeImage`, `describeSequence` and `describeVideo` fill in sizes, rates,
  colour and hashes from the files.
- Images and sequences are 8-bit RGB or RGBA PNG with straight alpha. Video is
  opaque with a constant frame rate. Use a sequence for transparent motion.
- A clip must last as long as its layer at any frame rate or `stretch`. Only
  `holdFrame` and `timeRemap` may stop the picture on purpose.
- Missing, changed, swapped or resized sequence frames are named by number.
- The job WAV owns all sound. Video with its own sound needs
  `"embeddedAudio": "ignored"`.
- `maybePremultiplied` is a hint, not proof. Look at the edges.

[media-example.mjs](media-example.mjs) builds a project whose pixels are known
and checks them after rendering. The first layer you add is on top, so add a
backdrop last.

## Layout rules

Version 2 jobs accept these in `bounds`:

```json
[
  { "layer": "title", "rect": [60, 60, 1020, 1860] },
  { "layers": ["title", "chart"], "gap": 24 },
  { "layer": "sky", "bleed": "background covers the whole frame" }
]
```

A null layer stands for its children. Text uses measured ink. Each rule ends as
`pass`, `fail`, `unsupported` or `exempt`. A failure names the frame, side and
pixels, and stops the job. `unsupported` means that geometry cannot settle it,
such as masks, 3D, motion blur or some effects. `runner.mjs check` lists those
frames under `review`. Rules check only what they name.

## Edits and reuse

Version 2 keys picture and delivery separately. New sound keeps the picture
valid. A changed picture or asset invalidates both.

```bash
node tools/creative-authoring/reuse.mjs OLD_FOLDER NEW_FOLDER
```

Run it after `runner.mjs check` on the new folder. The old folder is only read.

## Looking at the result

```bash
node tools/creative-authoring/diagnose.mjs preview.mp4 suspicious.png
```

It ranks frames that differ from both neighbours, such as a flash or a one-frame
jump. A fast intended move can also rank. It finds places to look and does not
pass or fail anything. `wordGaps` compares gaps inside one line of text.

## Director and production work

`directorPlan(spec, notes)` writes a Director plan from the compiled clock. The
visual and sound descriptions come from the author. `roundTrip` lets the
Director compile it and compares every frame and sample.

The two tools round differently. The Director shows an event on the first frame
at or after its time. A `peak` cue uses the nearest frame. The adapter records
that as an authored offset with a reason and never moves speech. The Director
works in whole milliseconds, so a finer sample is listed under `limits`.

An optional `purpose.json` beside `jobs.json` states what a project is for. A
stated purpose always binds as version 2, with or without media. `experiment`, `fixture` and `preview` run as before. `production` needs the
Director's stage 5 gate:

```json
{
  "kind": "production",
  "id": "PIECE-001",
  "plan": "director/plan.json",
  "stages": "director/stages.json"
}
```

The plan must describe the same video: the same `id`, size and frame rate, and
jobs that together cover its whole timeline. Render a single passage of a
production piece as `preview`.

The gate runs before the queue, in the worker and before completion. Passing it
allows a render. It does not mean that anyone accepted the export.

## Compatibility and migration

| Existing work                        | What happens                                                                   |
| ------------------------------------ | ------------------------------------------------------------------------------ |
| Project version 1 (fonts only)       | Same contract. Media in it is still refused                                    |
| Pilot `cues` specs without a version | Compile through the same `compiler.mjs` entry with the same frames and samples |
| Finished folders                     | Stay valid under `runner.mjs audit` with their original fingerprint            |
| Unfinished folders                   | The toolchain hash changed. Prepare a fresh folder                             |

Behaviour that changed on purpose:

- An offset that puts the peak outside its cue or passage is now refused in the
  direct path as well as in patches.
- Fractional frame offsets, empty source spans and duplicate IDs are refused.
- A cue carried in from the previous shot keeps `sourcePeak` and has no local
  peak. Among the pilot maps only `reply-1` changes.
- Discovery returns the short answer by default. Use `--full` for the old detail.

To move a pilot spec to version 2, use `pilotSpeech` in
[passages.mjs](passages.mjs). It adds the clocks and edit maps that the pilot
compiler assumed.
