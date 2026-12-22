"""Helpers shared by the preparation workers: failures, hashing and cache locking."""

from __future__ import annotations

import fcntl
import hashlib
import json
import os
import platform
import resource
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any


class PreparationError(Exception):
    """Stable machine-readable failure from the preparation pipeline."""

    def __init__(self, code: str, message: str, context: dict[str, Any] | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.context = context or {}

    def as_dict(self) -> dict[str, Any]:
        return {"code": self.code, "message": self.message, "context": self.context}


def canonical_json(value: Any) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()


def sha256_bytes(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as file:
        for chunk in iter(lambda: file.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def worker_cache_directory(name: str) -> Path:
    configured = os.environ.get("STILL_SHIFT_CACHE_DIR")
    if configured:
        return Path(configured).expanduser() / name
    return Path.home() / ".cache" / "still-shift" / name


def peak_cpu_memory_bytes() -> int | None:
    try:
        value = int(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss)
    except (AttributeError, OSError, ValueError):
        return None
    return value if platform.system() == "Darwin" else value * 1024


def hardware_description(device: str) -> str:
    description = platform.platform()
    if device == "cuda":
        try:
            import torch

            return f"{description}; {torch.cuda.get_device_name(0)}"
        except (ImportError, RuntimeError):
            pass
    if device == "mps":
        return f"{description}; Apple Metal Performance Shaders"
    processor = platform.processor()
    return f"{description}; {processor}" if processor else description


@contextmanager
def cache_lock(lock_path: Path) -> Iterator[None]:
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    descriptor = os.open(lock_path, os.O_CREAT | os.O_RDWR, 0o600)
    try:
        fcntl.flock(descriptor, fcntl.LOCK_EX)
        yield
    finally:
        fcntl.flock(descriptor, fcntl.LOCK_UN)
        os.close(descriptor)
