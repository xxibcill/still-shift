"""Probe a clip and read its frames in presentation order with the pinned FFmpeg."""

from __future__ import annotations

import json
import subprocess
import tempfile
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from still_shift_depth.support import PreparationError


@dataclass(frozen=True)
class ClipInfo:
    width: int
    height: int
    frame_count: int


def _run(command: list[str]) -> subprocess.CompletedProcess[bytes]:
    try:
        return subprocess.run(command, capture_output=True, stdin=subprocess.DEVNULL, check=False)
    except FileNotFoundError as cause:
        raise PreparationError(
            "DECODER_UNAVAILABLE", f"{command[0]} was not found on PATH."
        ) from cause


def ffmpeg_version() -> str:
    """FFmpeg's own version line, which is part of the cache identity."""
    lines = _run(["ffmpeg", "-version"]).stdout.decode(errors="replace").splitlines()
    if not lines:
        raise PreparationError("DECODER_UNAVAILABLE", "ffmpeg did not report its version.")
    return lines[0]


def probe_clip(path: Path) -> ClipInfo:
    result = _run(
        ["ffprobe", "-v", "error", "-select_streams", "v", "-count_frames"]
        + ["-show_streams", "-of", "json", str(path)]
    )
    if result.returncode != 0:
        raise PreparationError(
            "INPUT_DECODE_FAILED",
            "Input clip could not be decoded.",
            {"reason": result.stderr.decode(errors="replace")[-2000:]},
        )
    streams = json.loads(result.stdout).get("streams", [])
    if len(streams) != 1:
        raise PreparationError(
            "INPUT_UNSUPPORTED",
            "Input must have exactly one video stream.",
            {"videoStreams": len(streams)},
        )
    stream = streams[0]
    # The engine refuses rotated sources too, so a matte for one has no use.
    if any(data.get("rotation", 0) % 360 for data in stream.get("side_data_list", [])):
        raise PreparationError("INPUT_UNSUPPORTED", "Rotated clips are not supported.")
    try:
        info = ClipInfo(int(stream["width"]), int(stream["height"]), int(stream["nb_read_frames"]))
    except (KeyError, ValueError) as cause:
        raise PreparationError(
            "INPUT_DECODE_FAILED", "Input clip has no readable frames."
        ) from cause
    return info


class FrameReader:
    """Reads consecutive RGB frames from one FFmpeg process."""

    def __init__(self, process: subprocess.Popen[bytes], info: ClipInfo) -> None:
        self._process = process
        self._info = info

    def read_into(self, frames: np.ndarray) -> None:
        """Fill `frames` (count x height x width x 3) with the next frames."""
        assert self._process.stdout is not None
        size = self._info.width * self._info.height * 3
        for index in range(len(frames)):
            data = self._process.stdout.read(size)
            if len(data) != size:
                raise PreparationError(
                    "INPUT_DECODE_FAILED", "The clip ended before its last probed frame."
                )
            frames[index] = np.frombuffer(data, np.uint8).reshape(frames.shape[1:])


@contextmanager
def open_frames(path: Path, info: ClipInfo) -> Iterator[FrameReader]:
    """Decode without autorotation or frame-rate changes, one output per source frame."""
    command = ["ffmpeg", "-v", "error", "-nostdin", "-noautorotate", "-i", str(path)]
    command += ["-map", "0:v:0", "-vf", "scale=flags=accurate_rnd+bitexact,format=rgb24"]
    command += ["-fps_mode", "passthrough", "-f", "rawvideo", "-"]
    # stderr goes to a file: an unread pipe would block FFmpeg on a noisy clip.
    with tempfile.TemporaryFile() as errors:
        process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=errors)
        assert process.stdout is not None
        try:
            yield FrameReader(process, info)
            extra = process.stdout.read(1)
            if process.wait() != 0 or extra:
                errors.seek(0)
                raise PreparationError(
                    "INPUT_DECODE_FAILED",
                    "The decoder and the probe disagree about the clip.",
                    {"reason": errors.read().decode(errors="replace")[-2000:]},
                )
        finally:
            process.kill()
            process.stdout.close()
            process.wait()
