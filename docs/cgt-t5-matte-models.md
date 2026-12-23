# CGT T5 matte models

The models behind the [matte worker](../services/matte-worker/README.md). The owner
approved the skin finder and the tracker on 2026-12-12
and the flicker measurement's RAFT on 2026-12-24
([decision 17](./color-grading-engine-plan.md#owner-decisions)).
None is in the npm package. Each downloads on first use, and the worker refuses a file
whose SHA-256 differs.

| Field           | Skin finder                                                        | Tracker                                                            | Flicker measurement                                                |
| --------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Model           | MediaPipe selfie multiclass segmenter, 256 × 256                   | `facebook/sam2.1-hiera-base-plus`                                  | torchvision `raft_large`                                           |
| Pinned revision | `float32/1`                                                        | `b7320756a13354e7530a63935656d35b2f91a290`                         | `C_T_SKHT_V2`                                                      |
| File            | `selfie_multiclass_256x256.tflite`                                 | `model.safetensors`                                                | `raft_large_C_T_SKHT_V2-ff5fadd5.pth`                              |
| Size            | 16,371,837 bytes                                                   | 323,476,296 bytes                                                  | about 20 MB                                                        |
| SHA-256         | `c6748b1253a99067ef71f7e26ca71096cd449baefa8f101900ea23016507e0e0` | `2012733a0de5d03efd1bba550a2847c4551be9ef2e0d497c83074df66189f780` | `ff5fadd56d26b40647388883af1547351ea17868b765c05b27231e72dd16a322` |
| License         | Apache-2.0                                                         | Apache-2.0 (code and weights)                                      | BSD-3-Clause (code); see below                                     |
| Runs with       | `ai-edge-litert==2.5.0`                                            | `transformers==5.17.0`, `torch==2.14.0`                            | `torchvision==0.29.0`                                              |
| Used by         | `prepare`                                                          | `prepare`                                                          | `flicker` only                                                     |

Sources:

- [MediaPipe image segmenter models](https://ai.google.dev/edge/mediapipe/solutions/vision/image_segmenter)
- [Model card of the multiclass segmenter](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20Multiclass%20Segmentation.pdf)
- [SAM 2.1 model card at the pinned revision](https://huggingface.co/facebook/sam2.1-hiera-base-plus/tree/b7320756a13354e7530a63935656d35b2f91a290)
- [torchvision RAFT](https://docs.pytorch.org/vision/stable/models/raft.html)

RAFT's weights were trained partly on datasets published for research (KITTI, for
example). It only measures: nothing it makes reaches a picture the engine renders,
apart from which shots are flagged. SAM 2.1's repository also holds the original
checkpoint T2 used (`a2345aed…`), so both tests ran the same model.

## How a shot's matte is made

1. MediaPipe reads the shot's middle frame. Its body-skin and face-skin classes at a
   combined probability of 0.5 or more form the seed. If it finds a face, it looks
   again at a square 2.5 times the face's size, and that result replaces the face area.
2. SAM 2.1 follows the seed for four frames. Its own mask there seeds a full pass,
   forward and backward, and that frame is then tracked again from its neighbour.
   MediaPipe's mask is too coarse to keep, and SAM returns a seed frame unchanged.
3. The matte is SAM's soft mask, one gray PNG per frame.

The closer look exists because of LST121's S01: at 256 px MediaPipe took a peach phone
case held before the face for skin, and SAM then followed it. With the closer look the
matte covers the face, neck and hand and leaves the case out. The other five shots keep
their seeds (the area changes by at most 3 % of the seed).

## Limits, and what they were set on

Set on LST121's six shots on 2026-12-23, before use on other footage.

| Limit                               | Value | LST121's shots | Wrong or failed cases                                        |
| ----------------------------------- | ----- | -------------- | ------------------------------------------------------------ |
| Seed's share of the frame, at least | 0.002 | 0.020–0.122    | 0 on walls, floors, trousers, noise and a flat skin colour   |
| Seed's mean probability, at least   | 0.7   | 0.838–0.894    | 0.51–0.68 on most weak finds in illustrations                |
| Agreement (median IoU, five frames) | 0.8   | 0.852–0.958    | at most 0.79 for a matte frozen in place, 0.73 for half lost |
| Lowest agreement (worst frame)      | 0.5   | 0.728–0.940    | 0 where the matte is lost for part of a shot                 |

The failed cases for agreement are simulations made from the finished mattes, not real
failures of SAM. LST121's lowest values are over all 422 frames; the worker checks every
fourth one, so a matte lost for three frames or fewer can pass.

**What the limits do not catch:**

- MediaPipe is weaker on the darkest skin. Its model card gives the 256 px model a mean
  IoU of 68.25 % on Monk tones 9–10 (31 pictures), against 73.46–79.18 % on the other
  tones. It both finds the skin and judges the finished matte, so on such skin a good
  matte can be rejected, and a matte that misses skin can pass. LST121 does not test this.
- One illustration (a wheat field on empty black) gave a confident wrong find in the
  black area: 7.6 % of the frame at 0.86. The seed limits accept it.
- Thin hair over skin can be included. In S03 the matte takes in part of the fringe over
  the forehead, 7–8 % of the matte early in the shot and less later.
- Objects with skin's colour that touch skin can still be included. The closer look
  fixes the one known case; it is not a general cure.
- Six shots of one presenter, generated by one tool, are all the footage these limits
  have seen. Look at the matte on anything else.

## Same input, same matte

On the CPU with five threads and deterministic kernels, two separate runs of the whole
LST121 cut into separate caches gave 422
byte-identical frames (one manifest hash). Two opt-in tests repeat this on synthetic
input, one model each: SAM 2.1 writes the same PNG bytes for a small clip whose seed is
given, and MediaPipe finds the same probabilities. Both models together have only the
LST121 run, since MediaPipe finds no skin in a synthetic picture. The promise is for one
machine and one
locked environment; the cache key includes the platform and package versions. MPS makes
no such promise, and its result says so (`reproducible: false`).

## Speed

On an M-series laptop, a 1080×1920 shot takes about 1.5 seconds per SAM frame on the CPU
with five threads (10 threads: 1.4) and about 0.6 on the GPU when nothing else uses it.
RAFT takes about 0.3 seconds a frame pair on the GPU and 4 on the CPU.
