"""Prepare, validate and cache one matte sequence per clip."""

from __future__ import annotations

import importlib.metadata
import json
import os
import platform
import re
import shutil
import tempfile
import time
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image
from still_shift_depth.support import (
    PreparationError,
    cache_lock,
    canonical_json,
    hardware_description,
    peak_cpu_memory_bytes,
    sha256_bytes,
    sha256_file,
)

from .frames import ClipInfo, ffmpeg_version, open_frames, probe_clip
from .models import MatteAdapter, ShotVerdict
from .protocol import MATTE_WORKER_PROTOCOL_VERSION

PIPELINE_VERSION = "matte-prep-2"
"""Raise this when the same input and models would give other matte bytes."""

RUNTIME_PACKAGES = ("ai-edge-litert", "numpy", "pillow", "torch", "transformers")
"""Packages whose version can change the matte's bytes."""

FRAME_PATTERN = "frames/m.%06d.png"
SEQUENCE_MANIFEST = "sequence.json"
ENTRY_MANIFEST = "manifest.json"
MAX_FRAMES = 864_000

Shot = tuple[int, int]


def parse_shots(value: str) -> list[Shot]:
    """Read `start:end,start:end,...`, which must run from frame 0 without gaps."""
    shots: list[Shot] = []
    for part in value.split(","):
        match = re.fullmatch(r"(\d{1,6}):(\d{1,6})", part.strip(), re.ASCII)
        if not match:
            raise PreparationError(
                "SHOTS_INVALID", "Each shot must be start:end in source frames.", {"shot": part}
            )
        start, end = int(match[1]), int(match[2])
        if start != (shots[-1][1] if shots else 0) or not start < end <= MAX_FRAMES:
            raise PreparationError(
                "SHOTS_INVALID",
                "Shots must cover the clip from frame 0, in order and without gaps.",
                {"shot": part},
            )
        shots.append((start, end))
    return shots


class MattePreparationService:
    """Write one opaque gray PNG per source frame, with content-addressed caching."""

    def __init__(self, adapter: MatteAdapter, cache_dir: Path | str, device: str = "cpu") -> None:
        if device not in adapter.devices:
            raise PreparationError(
                "DEVICE_UNSUPPORTED",
                f"The {adapter.name} adapter does not run on {device}.",
                {"devices": list(adapter.devices)},
            )
        self.adapter = adapter
        self.cache_dir = Path(cache_dir).expanduser().resolve()
        self.device = device
        # The sequence path is a numbered pattern, which allows one % only.
        if "%" in str(self.cache_dir):
            raise PreparationError(
                "CONFIGURATION_INVALID",
                "The cache directory's path must not contain %.",
                {"cacheDirectory": str(self.cache_dir)},
            )

    def prepare(self, source: Path | str, kind: str, shots: list[Shot]) -> dict[str, Any]:
        started = time.perf_counter()
        source = Path(source).expanduser()
        source_hash = self._hash_source(source)
        identity = {
            "sourceHash": f"sha256:{source_hash}",
            "kind": kind,
            "shots": [list(shot) for shot in shots],
            "adapter": self.adapter.name,
            "models": [model.as_dict() for model in self.adapter.models],
            "device": self.device,
            "pipelineVersion": PIPELINE_VERSION,
            "runtime": {
                "ffmpeg": ffmpeg_version(),
                **{name: importlib.metadata.version(name) for name in RUNTIME_PACKAGES},
                "platform": platform.platform(),
            },
        }
        cache_key = sha256_bytes(canonical_json(identity))
        entry = self.cache_dir / cache_key
        try:
            with cache_lock(self.cache_dir / f".{cache_key}.lock"):
                manifest = _read_valid_entry(entry, identity)
                hit = manifest is not None
                invalidated = not hit and entry.exists()
                if manifest is None:
                    shutil.rmtree(entry, ignore_errors=True)
                    manifest = self._publish(source, shots, identity, entry, started)
        except OSError as cause:
            raise PreparationError(
                "OUTPUT_WRITE_FAILED",
                "Unable to publish the matte sequence.",
                {"cacheDirectory": str(self.cache_dir), "reason": str(cause)},
            ) from cause
        return {
            "protocolVersion": MATTE_WORKER_PROTOCOL_VERSION,
            "status": "prepared",
            "kind": kind,
            "sourceHash": identity["sourceHash"],
            "pipelineVersion": PIPELINE_VERSION,
            "cacheKey": cache_key,
            "cacheStatus": "hit" if hit else "miss",
            "cacheInvalidated": invalidated,
            "cacheDirectory": str(entry),
            "adapter": self.adapter.name,
            "models": identity["models"],
            "device": self.device,
            "reproducible": self.device == "cpu",
            "sequence": {
                "path": str(entry / FRAME_PATTERN),
                "manifestPath": str(entry / SEQUENCE_MANIFEST),
                "firstFrame": 0,
                **manifest["sequence"],
            },
            "shots": manifest["shots"],
            "metrics": {
                **manifest["metrics"],
                "requestMs": (time.perf_counter() - started) * 1000,
            },
        }

    @staticmethod
    def _hash_source(source: Path) -> str:
        try:
            if source.is_file():
                return sha256_file(source)
        except OSError:
            pass
        raise PreparationError(
            "INPUT_UNREADABLE",
            "Input clip path does not identify a readable file.",
            {"inputPath": str(source)},
        )

    def _publish(
        self,
        source: Path,
        shots: list[Shot],
        identity: dict[str, Any],
        entry: Path,
        started: float,
    ) -> dict[str, Any]:
        info = probe_clip(source)
        if info.frame_count != shots[-1][1]:
            raise PreparationError(
                "SHOTS_INVALID",
                f"The shots cover {shots[-1][1]} frames; the clip has {info.frame_count}.",
                {"frameCount": info.frame_count},
            )
        # The caller holds this entry's lock, so an older stage is from a run
        # that was killed.
        for stale in self.cache_dir.glob(f".{entry.name}.*/"):
            shutil.rmtree(stale, ignore_errors=True)
        stage = Path(tempfile.mkdtemp(prefix=f".{entry.name}.", dir=self.cache_dir))
        try:
            (stage / "frames").mkdir()
            shot_reports, checksums, inference_ms = self._write_shots(source, info, shots, stage)
            # A run takes minutes: a clip edited meanwhile must not enter the
            # cache under the hash of its old bytes.
            if f"sha256:{self._hash_source(source)}" != identity["sourceHash"]:
                raise PreparationError(
                    "INPUT_CHANGED", "The input clip changed while its matte was prepared."
                )
            sequence = canonical_json(
                {"schemaVersion": "composition-sequence-1", "frames": checksums}
            )
            (stage / SEQUENCE_MANIFEST).write_bytes(sequence + b"\n")
            manifest = {
                "identity": identity,
                "sequence": {
                    "sha256": f"sha256:{sha256_file(stage / SEQUENCE_MANIFEST)}",
                    "width": info.width,
                    "height": info.height,
                    "frameCount": info.frame_count,
                },
                "shots": shot_reports,
                "metrics": {
                    "inferenceMs": inference_ms,
                    "totalPreparationMs": (time.perf_counter() - started) * 1000,
                    "peakCpuMemoryBytes": peak_cpu_memory_bytes(),
                    "peakGpuMemoryBytes": None,
                    "hardwareDescription": hardware_description(self.device),
                },
            }
            manifest["checksum"] = sha256_bytes(canonical_json(manifest))
            with (stage / ENTRY_MANIFEST).open("wb") as file:
                file.write(canonical_json(manifest) + b"\n")
                file.flush()
                os.fsync(file.fileno())
            os.replace(stage, entry)
            return manifest
        finally:
            shutil.rmtree(stage, ignore_errors=True)

    def _write_shots(
        self, source: Path, info: ClipInfo, shots: list[Shot], stage: Path
    ) -> tuple[list[dict[str, Any]], list[str], float]:
        """Segment shot by shot, so disk and memory follow the longest shot."""
        reports: list[dict[str, Any]] = []
        checksums: list[str] = []
        inference_ms = 0.0
        with open_frames(source, info) as reader:
            for start, end in shots:
                shape = (end - start, info.height, info.width)
                with (
                    tempfile.TemporaryFile(dir=stage) as rgb,
                    tempfile.TemporaryFile(dir=stage) as gray,
                ):
                    frames = np.memmap(rgb, np.uint8, "w+", shape=(*shape, 3))
                    matte = np.memmap(gray, np.uint8, "w+", shape=shape)
                    reader.read_into(frames)
                    frames.flags.writeable = False
                    segment_started = time.perf_counter()
                    verdict = self._segment(frames, matte)
                    inference_ms += (time.perf_counter() - segment_started) * 1000
                    if verdict.rejection:
                        matte[:] = 0
                    for offset, frame in enumerate(matte):
                        path = stage / (FRAME_PATTERN % (start + offset))
                        Image.fromarray(np.asarray(frame)).save(path, compress_level=6)
                        checksums.append(f"sha256:{sha256_file(path)}")
                reports.append(_shot_report(start, end, verdict))
        return reports, checksums, inference_ms

    def _segment(self, frames: np.ndarray, matte: np.ndarray) -> ShotVerdict:
        try:
            return self.adapter.segment(frames, matte, self.device)
        except PreparationError:
            raise
        except Exception as cause:
            raise PreparationError(
                "MATTE_INFERENCE_FAILED",
                "Matte inference failed.",
                {"adapter": self.adapter.name, "reason": str(cause)},
            ) from cause


def _shot_report(start: int, end: int, verdict: ShotVerdict) -> dict[str, Any]:
    return {
        "start": start,
        "endExclusive": end,
        "status": "rejected" if verdict.rejection else "written",
        **({"reason": verdict.rejection} if verdict.rejection else {}),
        "seedFrame": start + verdict.seed_frame,
        "seedPixels": verdict.seed_pixels,
        "seedConfidence": verdict.seed_confidence,
        "agreement": verdict.agreement,
        "lowestAgreement": verdict.lowest_agreement,
    }


def _read_valid_entry(entry: Path, identity: dict[str, Any]) -> dict[str, Any] | None:
    """The entry's manifest, or None when any part is missing or altered.

    The manifest carries its own checksum and pins the sequence manifest, which
    pins every frame, so intact bytes are the bytes that were published.
    """
    try:
        manifest = json.loads((entry / ENTRY_MANIFEST).read_bytes())
        checksum = manifest.pop("checksum")
        if checksum != sha256_bytes(canonical_json(manifest)) or manifest["identity"] != identity:
            return None
        sequence_path = entry / SEQUENCE_MANIFEST
        if f"sha256:{sha256_file(sequence_path)}" != manifest["sequence"]["sha256"]:
            return None
        for index, expected in enumerate(json.loads(sequence_path.read_bytes())["frames"]):
            if f"sha256:{sha256_file(entry / (FRAME_PATTERN % index))}" != expected:
                return None
        return manifest
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return None
