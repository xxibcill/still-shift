"""Measure the flicker a matte adds at its edge, and show it (plan decision 18).

For a frame and its two neighbours in the same shot, the neighbours are moved
onto it along the optical flow. What still differs, in CIELAB a*b*, is flicker.
It is read within 6 px of the matte's edge, in the picture with the matted
correction and in the picture without it; the difference is what the matte adds.
A shot above the limit is flagged for a person to look at. It has not failed.
"""

from __future__ import annotations

import hashlib
import subprocess
from collections.abc import Callable, Iterator
from contextlib import ExitStack, nullcontext
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from still_shift_depth.support import PreparationError, sha256_file

from .frames import ClipInfo, FrameReader, open_frames, probe_clip
from .models import ModelIdentity
from .protocol import MATTE_WORKER_PROTOCOL_VERSION

FLAG_ABOVE = 0.5
"""Added flicker, in dab, at the 95th percentile of edge pixels on the worst frame."""
BAND = 6
CORE = 10
MIN_BAND_PIXELS = 50
MIN_CORE_PIXELS = 200
FLOW_SHORT_SIDE = 540
CLOSE_UP = 720

FLOW_URL = "https://download.pytorch.org/models/raft_large_C_T_SKHT_V2-ff5fadd5.pth"
FLOW_MODEL = ModelIdentity(
    id="torchvision/raft_large",
    revision="C_T_SKHT_V2",
    license="BSD-3-Clause (code)",
    weights_sha256="ff5fadd56d26b40647388883af1547351ea17868b765c05b27231e72dd16a322",
)

Shot = tuple[int, int]
Triple = tuple[np.ndarray, np.ndarray, np.ndarray]
FlowPair = Callable[[Triple], tuple[np.ndarray, np.ndarray]]
"""Flow from the middle frame to the one before and the one after (2 x h x w)."""

_CODES = np.arange(256) / 255
_LINEAR = np.where(_CODES <= 0.04045, _CODES / 12.92, ((_CODES + 0.055) / 1.055) ** 2.4)
_XYZ = np.array(
    [
        [0.4124564, 0.3575761, 0.1804375],
        [0.2126729, 0.7151522, 0.0721750],
        [0.0193339, 0.1191920, 0.9503041],
    ]
)
_WHITE = np.array([0.95047, 1.0, 1.08883])


def chroma(rgb: np.ndarray) -> np.ndarray:
    """CIELAB a* and b* of 8-bit sRGB, with @still-shift/color-science's constants."""
    xyz = _LINEAR[rgb] @ _XYZ.T / _WHITE
    delta = 6 / 29
    f = np.where(xyz > delta**3, np.cbrt(xyz), xyz / (3 * delta * delta) + 4 / 29)
    return np.stack([500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], axis=-1)


def _grow(mask: np.ndarray, radius: int) -> np.ndarray:
    kernel = np.ones((2 * radius + 1,) * 2, np.uint8)
    return cv2.dilate(mask.astype(np.uint8), kernel) > 0


def _shrink(mask: np.ndarray, radius: int) -> np.ndarray:
    return ~_grow(~mask, radius)


def still_flow() -> tuple[FlowPair, ModelIdentity, str]:
    """No motion at all, for fixtures."""
    identity = ModelIdentity(
        id="still-shift/still-flow",
        revision="1",
        license="internal-test-fixture",
        weights_sha256=hashlib.sha256(b"still-shift-still-flow-1").hexdigest(),
    )
    nothing = np.zeros((2, 8, 8), np.float32)
    return lambda frames: (nothing, nothing), identity, "cpu"


def raft_flow(device: str) -> tuple[FlowPair, ModelIdentity, str]:
    """RAFT on `device`; `auto` takes the Apple GPU when there is one."""
    import torch
    from torchvision.models.optical_flow import raft_large

    if device == "auto":
        device = "mps" if torch.backends.mps.is_available() else "cpu"
    state = torch.hub.load_state_dict_from_url(FLOW_URL, map_location="cpu", check_hash=True)
    weights = Path(torch.hub.get_dir()) / "checkpoints" / FLOW_URL.rsplit("/", 1)[-1]
    if sha256_file(weights) != FLOW_MODEL.weights_sha256:
        raise RuntimeError("RAFT weights failed their SHA-256 check")
    model = raft_large()
    model.load_state_dict(state)
    model.eval().to(device)

    def tensor(frame: np.ndarray) -> Any:
        height, width = frame.shape[:2]
        scale = FLOW_SHORT_SIDE / min(height, width)
        size = [int(np.ceil(round(side * scale) / 8)) * 8 for side in (width, height)]
        small = Image.fromarray(frame).resize(size, Image.Resampling.BILINEAR)
        pixels = torch.from_numpy(np.asarray(small, dtype=np.float32)).permute(2, 0, 1)
        return (pixels / 127.5 - 1)[None].to(device)

    def flow(frames: Triple) -> tuple[np.ndarray, np.ndarray]:
        before, middle, after = map(tensor, frames)
        with torch.inference_mode():
            back, ahead = (
                model(middle, other, num_flow_updates=12)[-1][0].float().cpu().numpy()
                for other in (before, after)
            )
        return back, ahead

    return flow, FLOW_MODEL, device


def _sample(frame: np.ndarray, flow: np.ndarray, ys: np.ndarray, xs: np.ndarray) -> np.ndarray:
    """`frame` at the band's pixels moved along `flow` (given on a smaller grid)."""
    height, width = frame.shape[:2]
    moved = []
    for channel, side, small in ((0, width, flow.shape[2]), (1, height, flow.shape[1])):
        full = cv2.resize(flow[channel], (width, height), interpolation=cv2.INTER_LINEAR)
        moved.append(full[ys, xs] * (side / small))
    # cv2.remap takes at most 32767 rows, so the pixel list is folded.
    count = len(ys)
    columns = 4096
    padded = -(-count // columns) * columns
    maps = [
        np.pad(origin + shift, (0, padded - count)).reshape(-1, columns).astype(np.float32)
        for origin, shift in ((xs, moved[0]), (ys, moved[1]))
    ]
    source = frame.astype(np.float32)
    values = cv2.remap(source, *maps, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    return values.reshape(-1, 3)[:count]


def _residual(
    frames: Triple, flows: tuple[np.ndarray, np.ndarray], ys: np.ndarray, xs: np.ndarray
) -> np.ndarray:
    before, middle, after = frames
    expected = (_sample(before, flows[0], ys, xs) + _sample(after, flows[1], ys, xs)) / 2
    expected = np.clip(np.round(expected), 0, 255).astype(np.uint8)
    return np.hypot(*(chroma(middle[ys, xs]) - chroma(expected)).T)


class ShotMeter:
    """Collects one shot's per-frame values and remembers its worst frame."""

    def __init__(self, shape: tuple[int, int]) -> None:
        self.shape = shape
        self.added: list[float] = []
        self.applied: list[float] = []
        self.worst: tuple[int, dict[str, int]] | None = None

    def add(
        self, index: int, before: Triple, after: Triple, matte: np.ndarray, flow: FlowPair
    ) -> None:
        inside = matte >= 128
        core = _shrink(inside, CORE)
        if core.sum() >= MIN_CORE_PIXELS:
            move = chroma(after[1][core]) - chroma(before[1][core])
            self.applied.append(float(np.median(np.hypot(*move.T))))
        ys, xs = np.nonzero(_grow(inside, BAND) & ~_shrink(inside, BAND))
        if len(ys) < MIN_BAND_PIXELS:
            return
        flows = flow(before)
        without = _residual(before, flows, ys, xs)
        matted = _residual(after, flows, ys, xs)
        value = float(np.percentile(matted, 95) - np.percentile(without, 95))
        if not self.added or value > max(self.added):
            excess = np.zeros(self.shape, np.float32)
            excess[ys, xs] = np.maximum(matted - without, 0)
            self.worst = (index, _busiest_square(excess))
        self.added.append(value)

    def report(self, start: int, end: int) -> dict[str, Any]:
        added = round(max(self.added), 3) if self.added else None
        return {
            "start": start,
            "endExclusive": end,
            "frames": len(self.added),
            "appliedCorrection": round(float(np.median(self.applied)), 3) if self.applied else None,
            "addedFlicker": added,
            "typicalAddedFlicker": round(float(np.median(self.added)), 3) if self.added else None,
            "worstFrame": self.worst[0] if self.worst else None,
            "region": self.worst[1] if self.worst else None,
            "flagged": added is not None and added > FLAG_ABOVE,
        }


def _busiest_square(excess: np.ndarray) -> dict[str, int]:
    """The square, a third of the frame's width, that holds the most added flicker."""
    height, width = excess.shape
    side = min(max(width // 3, 32), width, height)
    total = cv2.integral(excess)
    sums = total[side:, side:] - total[:-side, side:] - total[side:, :-side] + total[:-side, :-side]
    y, x = np.unravel_index(int(np.argmax(sums)), sums.shape)
    return {"x": int(x), "y": int(y), "width": side, "height": side}


def _read(reader: FrameReader, info: ClipInfo) -> np.ndarray:
    frame = np.empty((1, info.height, info.width, 3), np.uint8)
    reader.read_into(frame)
    return frame[0]


def measure(
    before: Path, after: Path, matte: Path, shots: list[Shot], flow: FlowPair, info: ClipInfo
) -> list[dict[str, Any]]:
    reports = []
    with ExitStack() as stack:
        readers = [stack.enter_context(open_frames(path, info)) for path in (before, after, matte)]
        for start, end in shots:
            meter = ShotMeter((info.height, info.width))
            window: list[tuple[np.ndarray, ...]] = []
            for index in range(start, end):
                window.append(tuple(_read(reader, info) for reader in readers))
                if len(window) > 3:
                    window.pop(0)
                if len(window) == 3:
                    plain, matted, mattes = zip(*window, strict=True)
                    meter.add(index - 1, plain, matted, mattes[1][..., 0], flow)
            reports.append(meter.report(start, end))
    return reports


def _panel(frame: np.ndarray, region: dict[str, int], text: str) -> Image.Image:
    left, top = region["x"], region["y"]
    crop = frame[top : top + region["height"], left : left + region["width"]]
    panel = Image.fromarray(crop).resize((CLOSE_UP, CLOSE_UP), Image.Resampling.LANCZOS)
    draw = ImageDraw.Draw(panel)
    font = ImageFont.load_default(28)
    draw.rectangle((0, 0, draw.textlength(text, font=font) + 20, 44), fill=(0, 0, 0))
    draw.text((10, 6), text, font=font, fill=(255, 255, 255))
    return panel


def write_close_ups(
    before: Path,
    after: Path,
    shots: list[dict[str, Any]],
    info: ClipInfo,
    frame_rate: str,
    output: Path,
) -> list[str | None]:
    """One before | after video per flagged shot, around its worst frame's region."""
    paths: list[str | None] = []
    with ExitStack() as stack:
        readers = [stack.enter_context(open_frames(path, info)) for path in (before, after)]
        for number, shot in enumerate(shots, start=1):
            path = output / f"shot-{number:02d}.before-after.mp4" if shot["flagged"] else None
            with _encoder(path, frame_rate) if path else nullcontext() as write:
                for _ in range(shot["start"], shot["endExclusive"]):
                    frames = [_read(reader, info) for reader in readers]
                    if write is None:
                        continue
                    pair = Image.new("RGB", (CLOSE_UP * 2, CLOSE_UP))
                    for column, (frame, text) in enumerate(
                        zip(frames, (f"Shot {number}: before", "after"), strict=True)
                    ):
                        pair.paste(_panel(frame, shot["region"], text), (CLOSE_UP * column, 0))
                    write(pair.tobytes())
            paths.append(str(path) if path else None)
    return paths


class _encoder:
    """An FFmpeg process that takes raw close-up frames and writes one MP4."""

    def __init__(self, path: Path, frame_rate: str) -> None:
        command = ["ffmpeg", "-v", "error", "-nostdin", "-n", "-f", "rawvideo", "-pix_fmt"]
        command += ["rgb24", "-s", f"{CLOSE_UP * 2}x{CLOSE_UP}", "-r", frame_rate, "-i", "-"]
        command += ["-vf", "scale=out_color_matrix=bt709:out_range=tv", "-c:v", "libx264"]
        command += ["-crf", "12", "-pix_fmt", "yuv420p", "-colorspace", "bt709"]
        command += ["-color_primaries", "bt709", "-color_trc", "bt709", str(path)]
        self._command = command

    def __enter__(self) -> Callable[[bytes], Any]:
        self._process = subprocess.Popen(self._command, stdin=subprocess.PIPE)
        assert self._process.stdin is not None
        return self._process.stdin.write

    def __exit__(self, error: object, *_: object) -> None:
        assert self._process.stdin is not None
        self._process.stdin.close()
        if self._process.wait() != 0 and error is None:
            raise PreparationError("OUTPUT_WRITE_FAILED", "A close-up could not be encoded.")


def review(
    before: Path,
    after: Path,
    matte: Path,
    shots: list[Shot],
    frame_rate: str,
    output: Path,
    flow_name: str = "raft",
    device: str = "auto",
) -> dict[str, Any]:
    """Measure every shot and write a close-up of each flagged one into `output`."""
    infos = {name: probe_clip(path) for name, path in _named(before, after, matte)}
    info = infos["before"]
    if any(other != info for other in infos.values()) or info.frame_count != shots[-1][1]:
        raise PreparationError(
            "INPUT_MISMATCH",
            "Before, after, the matte and the shots must have the same size and frame count.",
            {name: vars(value) for name, value in infos.items()} | {"shotsEnd": shots[-1][1]},
        )
    try:
        flow, model, used = still_flow() if flow_name == "still" else raft_flow(device)
    except Exception as cause:
        raise PreparationError(
            "MATTE_INFERENCE_FAILED", "Optical flow could not start.", {"reason": str(cause)}
        ) from cause
    reports = measure(before, after, matte, shots, flow, info)
    close_ups: list[str | None] = [None] * len(reports)
    if any(report["flagged"] for report in reports):
        close_ups = write_close_ups(before, after, reports, info, frame_rate, output)
    return {
        "protocolVersion": MATTE_WORKER_PROTOCOL_VERSION,
        "status": "measured",
        "flagAbove": FLAG_ABOVE,
        "flowModel": model.as_dict(),
        "device": used,
        "shots": [
            {**report, "closeUp": path} for report, path in zip(reports, close_ups, strict=True)
        ],
    }


def _named(before: Path, after: Path, matte: Path) -> Iterator[tuple[str, Path]]:
    yield from (("before", before), ("after", after), ("matte", matte))
