"""Matte adapters used by the preparation pipeline."""

from __future__ import annotations

import hashlib
import os
import tempfile
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Literal, Protocol

import numpy as np
from still_shift_depth.support import sha256_file, worker_cache_directory

Rejection = Literal["seed-too-small", "low-confidence", "disagreement"]


@dataclass(frozen=True)
class ModelIdentity:
    id: str
    revision: str
    license: str
    weights_sha256: str

    def as_dict(self) -> dict[str, str]:
        return {
            "id": self.id,
            "revision": self.revision,
            "license": self.license,
            "weightsChecksum": f"sha256:{self.weights_sha256}",
        }


@dataclass(frozen=True)
class ShotVerdict:
    """What an adapter decided about one shot, and the values it decided from."""

    seed_frame: int
    """The seeded frame, counted from the shot's first frame."""
    seed_pixels: int
    seed_confidence: float | None = None
    agreement: float | None = None
    """How well the matte follows the seeding model on a typical frame…"""
    lowest_agreement: float | None = None
    """…and on the worst checked frame."""
    rejection: Rejection | None = None
    """Set when the matte must not be used; the worker then writes black frames."""


def fetch_weights(url: str, sha256: str) -> Path:
    """A pinned weight file, downloaded once and checked on every use.

    It prints nothing: stdout carries the worker's JSON response.
    """
    path = worker_cache_directory("models") / "matte" / url.rsplit("/", 1)[-1]
    if path.is_file() and sha256_file(path) == sha256:
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor, name = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.")
    try:
        with (
            os.fdopen(descriptor, "wb") as file,
            urllib.request.urlopen(url, timeout=60) as response,
        ):
            while chunk := response.read(1 << 20):
                file.write(chunk)
        if sha256_file(Path(name)) != sha256:
            raise RuntimeError(f"{path.name} failed its SHA-256 check")
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)
    return path


class MatteAdapter(Protocol):
    name: str
    models: tuple[ModelIdentity, ...]
    devices: tuple[str, ...]

    def segment(self, frames: np.ndarray, matte: np.ndarray, device: str) -> ShotVerdict:
        """Fill `matte` (uint8, frames x height x width, black on entry) for one shot.

        `frames` is the shot as read-only uint8 RGB (frames x height x width x 3).
        Both arrays are file-backed, so an adapter should work frame by frame.
        """
        ...


class FakeMatteAdapter:
    """Deterministic colour-derived mattes for fixtures and pipeline development.

    It marks pixels that are redder than they are blue. It does not find skin.
    """

    name = "fake"
    models = (
        ModelIdentity(
            id="still-shift/fake-matte",
            revision="1",
            license="internal-test-fixture",
            weights_sha256=hashlib.sha256(b"still-shift-fake-matte-1").hexdigest(),
        ),
    )
    devices = ("cpu",)
    min_seed_pixels = 64

    def segment(self, frames: np.ndarray, matte: np.ndarray, device: str) -> ShotVerdict:
        for index, frame in enumerate(frames):
            warmth = frame[..., 0].astype(np.int16) - frame[..., 2]
            matte[index] = np.clip((warmth - 24) * 8, 0, 255)
        seed_frame = len(frames) // 2
        seed = matte[seed_frame][matte[seed_frame] >= 128]
        return ShotVerdict(
            seed_frame=seed_frame,
            seed_pixels=int(seed.size),
            seed_confidence=float(seed.mean() / 255) if seed.size else None,
            rejection="seed-too-small" if seed.size < self.min_seed_pixels else None,
        )


def create_adapter(name: str) -> MatteAdapter:
    if name == "fake":
        return FakeMatteAdapter()
    if name == "skin-sam2.1":
        from .skin_sam2 import SkinSam2Adapter

        return SkinSam2Adapter()
    raise ValueError(f"Unknown matte adapter: {name}")
