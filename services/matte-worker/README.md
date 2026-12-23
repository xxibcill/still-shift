# Matte worker

The matte worker turns a video clip into a matte: one opaque gray PNG per source
frame, pinned by a `composition-sequence-1` manifest and stored in a
content-addressed cache. It is the engine plan's
[CGT T5](../../docs/color-grading-engine-plan.md#t5--segmentation-worker-conditional).

MediaPipe finds the skin on each shot's middle frame, and SAM 2.1 follows it
through the shot. Both run on this computer. The
[model record](../../docs/cgt-t5-matte-models.md) pins the models and holds the
evidence for the limits below. `comp auto-color --skin-matte auto` and
`comp matte-flicker` call this worker; see the
[CLI reference](../../tools/still-shift-cli/README.md#automatic-color-for-flat-clips).

It shares the depth worker's pinned Python environment. Install it from the
repository root with `uv sync --frozen`, then:

```bash
uv run still-shift-matte prepare \
  --input path/to/clip.mp4 \
  --kind skin \
  --shots 0:72,72:144
```

The first run downloads about 340 MB of weights and checks their SHA-256: SAM 2.1
through the Hugging Face cache, MediaPipe's model into `models/matte` inside the
Still Shift cache.

- `--shots` lists every shot as `start:end` source frames, with `end` excluded.
  The shots must cover the clip from frame 0 to its last frame, without gaps.
- `--adapter` is `skin-sam2.1` (default) or `fake`, which marks pixels that are
  redder than they are blue and exists for tests.
- `--device` is `cpu` (default) or `mps`. Only
  `cpu` promises the same bytes for the same input; the response's
  `reproducible` field says which applies.
- `--cache-dir` defaults to `~/.cache/still-shift/matte`, or to `matte` inside
  `STILL_SHIFT_CACHE_DIR`. Its path must not contain `%`.

**Look at the matte before you rely on it.** Objects with skin's colour that touch
skin can be included, so can other people in the frame, and a frame that is mostly
black can give a confident wrong find.

## Edge flicker

```bash
uv run still-shift-matte flicker \
  --before before/frame.%06d.png --after after/frame.%06d.png \
  --matte matte/m.%06d.png --shots 0:72,72:144 \
  --frame-rate 24 --output review
```

This measures how much flicker a matted correction adds along the matte's edge
(the engine plan's [decision 18](../../docs/color-grading-engine-plan.md#owner-decisions)).
`--before` and `--after` are renders without and with the correction. A shot
above 0.5 Δab is flagged, and a before | after close-up of its worst area is
written to `--output`. A flag asks for a person's eye; it is not a failure.
RAFT optical flow removes the picture's own movement. Its 20 MB of weights download
on first use, beside MediaPipe's model. `--device auto` uses an Apple GPU when there
is one. `--flow still` assumes no movement and is
for tests.

## Response contract

The command prints one JSON object with `protocolVersion: "matte-worker-1"`. The
[shared schema](../../packages/scene-contract/src/matte-worker.ts) validates it. A
failure has a stable `error.code` and exits with code 2; a missing or misspelled
option prints usage text instead, as the depth worker does.

Each shot is `written` or `rejected`. A rejected shot has a `reason` and its
frames are black, so a reader treats it as a shot without skin:

| Reason           | Limit                                                                                                                                      |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `seed-too-small` | MediaPipe finds skin on less than 0.2 % of the frame                                                                                       |
| `low-confidence` | The found pixels' mean probability is below 0.7                                                                                            |
| `disagreement`   | SAM's and MediaPipe's areas overlap (IoU) less than 0.8 at the median of five frames, or less than 0.5 on any checked frame (every fourth) |

The command still succeeds.

| Code                     | Meaning                                                                         |
| ------------------------ | ------------------------------------------------------------------------------- |
| `INPUT_UNREADABLE`       | The path is not a readable file                                                 |
| `INPUT_DECODE_FAILED`    | FFmpeg cannot decode it                                                         |
| `INPUT_UNSUPPORTED`      | Rotated, or not exactly one video stream                                        |
| `INPUT_CHANGED`          | The clip was edited while the matte was prepared                                |
| `SHOTS_INVALID`          | The shots do not cover the clip's frames in order                               |
| `INPUT_MISMATCH`         | `flicker`: before, after, the matte and the shots differ in size or frame count |
| `CONFIGURATION_INVALID`  | The cache path cannot be used                                                   |
| `DEVICE_UNSUPPORTED`     | The adapter does not run on that device                                         |
| `DECODER_UNAVAILABLE`    | `ffmpeg` or `ffprobe` is missing                                                |
| `MATTE_INFERENCE_FAILED` | The model failed                                                                |
| `OUTPUT_WRITE_FAILED`    | The cache could not be written                                                  |
| `PREPARATION_FAILED`     | Anything unexpected                                                             |

## Cache

The key covers the clip's SHA-256, the kind, the shots, the adapter, every model's
revision and weight checksum, the device, the pipeline version and the FFmpeg,
LiteRT, NumPy, Pillow, PyTorch, Transformers and platform versions. Entries publish
atomically. A read checks the manifest's own checksum, the sequence manifest and
every frame, and rebuilds an entry that fails.

Decoding goes one shot at a time through temporary files, so disk and memory
follow the longest shot, not the clip. A 72-frame 1080×1920 shot needs about
600 MB of temporary disk space.

## Tests

`pnpm test:matte` runs the Python tests.
`tests/integration/matte-worker-protocol.test.ts` runs the real command against the
shared schema and reads the matte back through the engine's media path. Neither
downloads weights. `STILL_SHIFT_MATTE_MODELS=1 pnpm test:matte` also runs each
real model twice on the CPU and compares the bytes; it needs the weights.
