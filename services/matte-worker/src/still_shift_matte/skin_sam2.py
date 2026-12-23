"""Skin mattes: MediaPipe finds the skin on one frame, SAM 2.1 follows it."""

from __future__ import annotations

import os
import tempfile
import urllib.request
from collections.abc import Iterator, Mapping
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image
from still_shift_depth.support import PreparationError, sha256_file, worker_cache_directory

from .models import ModelIdentity, ShotVerdict

SAM_ID = "facebook/sam2.1-hiera-base-plus"
SAM_REVISION = "b7320756a13354e7530a63935656d35b2f91a290"
SAM_SHA256 = "2012733a0de5d03efd1bba550a2847c4551be9ef2e0d497c83074df66189f780"
SAM_SIZE = 1024

SEED_FILE = "selfie_multiclass_256x256.tflite"
SEED_REVISION = "float32/1"
SEED_SHA256 = "c6748b1253a99067ef71f7e26ca71096cd449baefa8f101900ea23016507e0e0"
SEED_URL = (
    "https://storage.googleapis.com/mediapipe-models/image_segmenter/"
    f"selfie_multiclass_256x256/{SEED_REVISION}/{SEED_FILE}"
)
SEED_SIZE = 256
BODY_SKIN, FACE_SKIN = 2, 3
FACE_CROP = 2.5
"""Side of the closer look, in face sizes."""

CPU_THREADS = 5

REFINE_FRAMES = 4
"""How far SAM tracks from MediaPipe's coarse mask before its own mask reseeds it."""

# Rejection limits, set on LST121 (2026-12-23; docs/cgt-t5-matte-models.md).
MIN_SEED_SHARE = 0.002
"""Of the frame. LST121's shots have 0.020-0.122; pictures without skin have 0."""
MIN_SEED_CONFIDENCE = 0.7
"""LST121's shots have 0.84-0.89; most weak finds on illustrations have
0.51-0.68."""
MIN_AGREEMENT = 0.8
"""LST121's shots have 0.85-0.96; a matte that stops following has at most 0.79."""

MIN_LOWEST_AGREEMENT = 0.5
"""On the worst checked frame, so a matte lost for part of a shot is not hidden by
the median. LST121's 422 frames have at least 0.728; a lost matte has about 0."""
CHECK_EVERY = 4
"""Frames between two checks. MediaPipe costs about a tenth of a SAM frame."""


def fetch_seed_model() -> Path:
    """The pinned MediaPipe model, downloaded once and checked on every use."""
    path = worker_cache_directory("models") / "matte" / SEED_FILE
    if path.is_file() and sha256_file(path) == SEED_SHA256:
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor, name = tempfile.mkstemp(dir=path.parent, prefix=f".{SEED_FILE}.")
    try:
        with (
            os.fdopen(descriptor, "wb") as file,
            urllib.request.urlopen(SEED_URL, timeout=60) as response,
        ):
            while chunk := response.read(1 << 20):
                file.write(chunk)
        if sha256_file(Path(name)) != SEED_SHA256:
            raise RuntimeError(f"{SEED_FILE} failed its SHA-256 check")
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)
    return path


def fetch_sam_model() -> Path:
    from huggingface_hub import snapshot_download

    def snapshot_path(local_files_only: bool) -> Path:
        return Path(
            snapshot_download(
                repo_id=SAM_ID,
                revision=SAM_REVISION,
                allow_patterns=["README.md", "config.json", "model.safetensors"],
                local_files_only=local_files_only,
            )
        )

    # A pinned revision cannot change, so a local copy needs no network.
    try:
        snapshot = snapshot_path(True)
    except OSError:
        snapshot = snapshot_path(False)
    if not (snapshot / "model.safetensors").is_file():
        snapshot = snapshot_path(False)
    if sha256_file(snapshot / "model.safetensors") != SAM_SHA256:
        raise RuntimeError("SAM 2.1 weights failed their SHA-256 check")
    return snapshot


class SkinFinder:
    """MediaPipe's multiclass selfie segmenter: the probability of skin per pixel."""

    def __init__(self) -> None:
        from ai_edge_litert.interpreter import Interpreter

        # One thread: the same bytes on every run.
        self._interpreter = Interpreter(model_path=str(fetch_seed_model()), num_threads=1)
        self._interpreter.allocate_tensors()
        self._input = self._interpreter.get_input_details()[0]["index"]
        self._output = self._interpreter.get_output_details()[0]["index"]

    def __call__(self, frame: np.ndarray) -> np.ndarray:
        """The whole frame, then a closer look at the face.

        At 256 px a whole portrait frame leaves a face about 50 px wide, and
        LST121's S01 then takes a peach phone held before the face for skin.
        Limbs need the whole frame: a closer crop loses their context.
        """
        skin, face = self._look(frame)
        rows, columns = np.nonzero(face >= 0.5)
        if not rows.size:
            return skin
        top, bottom = int(rows.min()), int(rows.max()) + 1
        left, right = int(columns.min()), int(columns.max()) + 1
        extent = max(bottom - top, right - left)
        height, width = face.shape
        side = min(round(extent * FACE_CROP), height, width)
        if side < extent:
            return skin
        y = min(max(0, (top + bottom - side) // 2), height - side)
        x = min(max(0, (left + right - side) // 2), width - side)
        closer, _ = self._look(frame[y : y + side, x : x + side])
        skin[top:bottom, left:right] = closer[top - y : bottom - y, left - x : right - x]
        return skin

    def _look(self, picture: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        """The probability of any skin, and of face skin, at the picture's size."""
        height, width = picture.shape[:2]
        small = Image.fromarray(picture).resize((SEED_SIZE, SEED_SIZE), Image.Resampling.BILINEAR)
        self._interpreter.set_tensor(self._input, np.asarray(small, dtype=np.float32)[None] / 255)
        self._interpreter.invoke()
        scores = self._interpreter.get_tensor(self._output)[0]
        scores = np.exp(scores - scores.max(axis=-1, keepdims=True))
        scores /= scores.sum(axis=-1, keepdims=True)

        def full_size(share: np.ndarray) -> np.ndarray:
            image = Image.fromarray(share.astype(np.float32))
            return np.array(image.resize((width, height), Image.Resampling.BILINEAR))

        return full_size(scores[..., BODY_SKIN] + scores[..., FACE_SKIN]), full_size(
            scores[..., FACE_SKIN]
        )


class _LazyFrames(Mapping[int, Any]):
    """SAM's input tensors, made when read, so a long shot does not fill memory."""

    mean = (0.485, 0.456, 0.406)
    std = (0.229, 0.224, 0.225)

    def __init__(self, frames: np.ndarray) -> None:
        self._frames = frames

    def __len__(self) -> int:
        return len(self._frames)

    def __iter__(self) -> Iterator[int]:
        return iter(range(len(self._frames)))

    def __getitem__(self, index: int) -> Any:
        import torch

        image = Image.fromarray(np.asarray(self._frames[index]))
        image = image.resize((SAM_SIZE, SAM_SIZE), Image.Resampling.BICUBIC)
        pixels = np.asarray(image, dtype=np.float32) / 255
        pixels = (pixels - np.float32(self.mean)) / np.float32(self.std)
        return torch.from_numpy(pixels).permute(2, 0, 1)


class SkinSam2Adapter:
    name = "skin-sam2.1"
    models = (
        ModelIdentity(
            id="mediapipe/selfie_multiclass_256x256",
            revision=SEED_REVISION,
            license="Apache-2.0",
            weights_sha256=SEED_SHA256,
        ),
        ModelIdentity(
            id=SAM_ID,
            revision=SAM_REVISION,
            license="Apache-2.0",
            weights_sha256=SAM_SHA256,
        ),
    )
    devices = ("cpu", "mps")

    def __init__(self) -> None:
        self._finder: SkinFinder | None = None
        self._sam: Any = None

    def _load(self, device: str) -> None:
        if self._sam is not None:
            return
        import torch
        from transformers import Sam2VideoModel

        if device == "mps" and not torch.backends.mps.is_available():
            raise PreparationError("DEVICE_UNSUPPORTED", "MPS is not available on this machine.")
        # A fixed count, so the result does not depend on the machine's cores.
        # More threads gain little: 1.5 s a frame with 5, 1.4 s with 10.
        torch.set_num_threads(CPU_THREADS)
        self._finder = SkinFinder()
        self._sam = (
            Sam2VideoModel.from_pretrained(
                fetch_sam_model(), local_files_only=True, use_safetensors=True, dtype=torch.float32
            )
            .to(device)
            .eval()
        )

    def segment(self, frames: np.ndarray, matte: np.ndarray, device: str) -> ShotVerdict:
        import torch

        # Deterministic kernels only; the setting is process-wide, so restore it.
        previous = torch.are_deterministic_algorithms_enabled()
        torch.use_deterministic_algorithms(True)
        try:
            with torch.inference_mode():
                self._load(device)
                return self._segment(frames, matte, device)
        finally:
            torch.use_deterministic_algorithms(previous)

    def _segment(self, frames: np.ndarray, matte: np.ndarray, device: str) -> ShotVerdict:
        assert self._finder is not None
        middle = len(frames) // 2
        skin = self._finder(frames[middle])
        seed = skin >= 0.5
        seed_pixels = int(seed.sum())
        if seed_pixels < MIN_SEED_SHARE * seed.size:
            return ShotVerdict(middle, seed_pixels, rejection="seed-too-small")
        confidence = float(skin[seed].mean())
        if confidence < MIN_SEED_CONFIDENCE:
            return ShotVerdict(middle, seed_pixels, confidence, rejection="low-confidence")

        self._follow(frames, matte, middle, seed, device)

        last = len(frames) - 1
        typical = {round(i * last / 4) for i in range(5)}
        agreements = {
            index: self._agreement(frames[index], matte[index])
            for index in sorted(typical | {*range(0, last, CHECK_EVERY)})
        }
        agreement = float(np.median([agreements[index] for index in typical]))
        lowest = min(agreements.values())
        unstable = agreement < MIN_AGREEMENT or lowest < MIN_LOWEST_AGREEMENT
        return ShotVerdict(
            middle,
            seed_pixels,
            confidence,
            agreement,
            lowest,
            rejection="disagreement" if unstable else None,
        )

    def _agreement(self, frame: np.ndarray, matte: np.ndarray) -> float:
        """IoU of SAM's and MediaPipe's areas; 1 when neither has enough skin to compare."""
        assert self._finder is not None
        found = self._finder(frame) >= 0.5
        followed = matte >= 128
        if max(found.sum(), followed.sum()) < MIN_SEED_SHARE * found.size:
            return 1.0
        return int((found & followed).sum()) / int((found | followed).sum())

    def _follow(
        self, frames: np.ndarray, matte: np.ndarray, middle: int, seed: np.ndarray, device: str
    ) -> None:
        """Fill `matte` for the whole shot from MediaPipe's coarse seed.

        MediaPipe works at 256 px, and SAM returns its seed frame unchanged, so
        seeding once would leave one blocky frame. SAM therefore tracks a few
        frames first and its own mask there seeds the full pass. That reseeded
        frame is then tracked again from its finished neighbour: the first
        pass still leans on the coarse seed and leaves its edge softer.
        """
        if len(frames) == 1:
            pair = np.repeat(np.asarray(frames), 2, axis=0)
            for index, soft in self._track(pair, [0, 1], seed, device):
                if index == 1:
                    matte[0] = soft
            return
        step = 1 if middle + 1 < len(frames) else -1
        steps = min(REFINE_FRAMES, len(frames) - 1 - middle if step > 0 else middle)
        refined, soft = middle, None
        path = [middle + step * i for i in range(steps + 1)]
        for refined, soft in self._track(frames, path, seed, device):
            pass
        assert soft is not None
        path = [*range(refined, len(frames)), *range(refined - 1, -1, -1)]
        for index, tracked in self._track(frames, path, soft >= 128, device):
            matte[index] = tracked
        neighbour = refined + 1 if refined + 1 < len(frames) else refined - 1
        for index, tracked in self._track(
            frames, [neighbour, refined], matte[neighbour] >= 128, device
        ):
            if index == refined:
                matte[refined] = tracked

    def _track(
        self, frames: np.ndarray, path: list[int], seed: np.ndarray, device: str
    ) -> Iterator[tuple[int, np.ndarray]]:
        """Soft mattes along `path`, which starts at the frame `seed` belongs to.

        SAM gives the seed itself, as a hard mask, for that first frame.
        """
        import torch
        from transformers import Sam2VideoInferenceSession

        interpolate = torch.nn.functional.interpolate
        height, width = frames.shape[1:3]
        session = Sam2VideoInferenceSession(
            video_height=height,
            video_width=width,
            inference_device=device,
            dtype=torch.float32,
        )
        session.processed_frames = _LazyFrames(frames)
        mask = interpolate(
            torch.from_numpy(seed.astype(np.float32))[None, None],
            size=(SAM_SIZE, SAM_SIZE),
            mode="bilinear",
            align_corners=False,
            antialias=True,
        )
        session.add_mask_inputs(session.obj_id_to_idx(1), path[0], (mask >= 0.5).float())
        session.obj_with_new_inputs = [1]
        for index in path:
            output = self._sam(session, frame_idx=index, reverse=index < path[0])
            logits = interpolate(
                output.pred_masks.float().cpu(),
                size=(height, width),
                mode="bilinear",
                align_corners=False,
            )
            soft = torch.sigmoid(logits[0, 0]).numpy()
            yield index, np.rint(soft * 255).astype(np.uint8)
