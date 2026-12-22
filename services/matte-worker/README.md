# Matte worker

The matte worker turns a video clip into a matte: one opaque gray PNG per source
frame, pinned by a `composition-sequence-1` manifest and stored in a
content-addressed cache. It is the engine plan's
[CGT T5](../../docs/color-grading-engine-plan.md#t5--segmentation-worker-conditional).

**Status: W1.** The protocol, command, cache and checks are built. The only
adapter is `fake`, which marks pixels that are redder than they are blue and does
not find skin. The real adapter (MediaPipe seeds, SAM 2.1 propagation) is W2, and
`comp auto-color` does not call this worker until W3.

It shares the depth worker's pinned Python environment. Install it from the
repository root with `uv sync --frozen`, then:

```bash
uv run still-shift-matte prepare \
  --input path/to/clip.mp4 \
  --kind skin \
  --shots 0:72,72:144 \
  --adapter fake
```

- `--shots` lists every shot as `start:end` source frames, with `end` excluded.
  The shots must cover the clip from frame 0 to its last frame, without gaps.
- `--device` is `cpu` (default) or `mps`, when the adapter supports it. Only
  `cpu` promises the same bytes for the same input; the response's
  `reproducible` field says which applies.
- `--cache-dir` defaults to `~/.cache/still-shift/matte`, or to `matte` inside
  `STILL_SHIFT_CACHE_DIR`. Its path must not contain `%`.

## Response contract

The command prints one JSON object with `protocolVersion: "matte-worker-1"`. The
[shared schema](../../packages/scene-contract/src/matte-worker.ts) validates it. A
failure has a stable `error.code` and exits with code 2; a missing or misspelled
option prints usage text instead, as the depth worker does.

Each shot is `written` or `rejected`. A rejected shot has a `reason`
(`seed-too-small`, `low-confidence` or `disagreement`) and its frames are black, so
a reader treats it as a shot without skin. The command still succeeds.

| Code                     | Meaning                                           |
| ------------------------ | ------------------------------------------------- |
| `INPUT_UNREADABLE`       | The path is not a readable file                   |
| `INPUT_DECODE_FAILED`    | FFmpeg cannot decode it                           |
| `INPUT_UNSUPPORTED`      | Rotated, or not exactly one video stream          |
| `INPUT_CHANGED`          | The clip was edited while the matte was prepared  |
| `SHOTS_INVALID`          | The shots do not cover the clip's frames in order |
| `CONFIGURATION_INVALID`  | The cache path cannot be used                     |
| `DEVICE_UNSUPPORTED`     | The adapter does not run on that device           |
| `DECODER_UNAVAILABLE`    | `ffmpeg` or `ffprobe` is missing                  |
| `MATTE_INFERENCE_FAILED` | The model failed                                  |
| `OUTPUT_WRITE_FAILED`    | The cache could not be written                    |
| `PREPARATION_FAILED`     | Anything unexpected                               |

## Cache

The key covers the clip's SHA-256, the kind, the shots, the adapter, every model's
revision and weight checksum, the device, the pipeline version and the FFmpeg,
NumPy, Pillow and platform versions. Entries publish atomically. A read checks the
manifest's own checksum, the sequence manifest and every frame, and rebuilds an
entry that fails.

Decoding goes one shot at a time through temporary files, so disk and memory
follow the longest shot, not the clip. A 72-frame 1080×1920 shot needs about
600 MB of temporary disk space.

## Tests

`pnpm test:matte` runs the Python tests.
`tests/integration/matte-worker-protocol.test.ts` runs the real command against the
shared schema and reads the matte back through the engine's media path. Neither
downloads weights.
