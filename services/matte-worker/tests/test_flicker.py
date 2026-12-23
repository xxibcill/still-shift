"""Behavioral checks for the matte edge-flicker review."""

from __future__ import annotations

import contextlib
import dataclasses
import io
import json
import os
import pickle
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np
import torch
from PIL import Image
from still_shift_depth.support import PreparationError, sha256_file
from still_shift_matte import cli, flicker
from still_shift_matte.flicker import FLAG_ABOVE, chroma, review
from torchvision.models.optical_flow import raft_large

SIZE = 96
SKIN = np.array([200, 150, 130], np.uint8)
CORRECTED = np.array([200, 160, 120], np.uint8)


class FlickerReviewTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.root = Path(temporary_directory.name).resolve()

    def write(self, name: str, frames: list[np.ndarray]) -> Path:
        folder = self.root / name
        folder.mkdir()
        for index, frame in enumerate(frames):
            Image.fromarray(frame).save(folder / f"f.{index:06d}.png")
        return folder / "f.%06d.png"

    def review(self, edges: list[int], shots: list[tuple[int, int]]) -> dict:
        """Correct the left part of a flat picture, up to column edges[frame]."""
        plain = np.full((SIZE, SIZE, 3), SKIN, np.uint8)
        mattes = [np.where(np.arange(SIZE) < edge, 255, 0).astype(np.uint8) for edge in edges]
        mattes = [np.repeat(row[None], SIZE, axis=0) for row in mattes]
        after = [np.where(matte[..., None] > 0, CORRECTED, plain) for matte in mattes]
        output = self.root / "review"
        output.mkdir()
        return review(
            before=self.write("before", [plain] * len(edges)),
            after=self.write("after", after),
            matte=self.write("matte", mattes),
            shots=shots,
            frame_rate="24/1",
            output=output,
            flow_name="still",
        )

    def test_only_the_shot_with_a_moving_edge_is_flagged_and_shown(self) -> None:
        # Shot 1's edge is still. Shot 2's edge jumps 5 px on frame 9 only.
        steady, jumping = self.review([48] * 9 + [53] + [48] * 3, [(0, 6), (6, 13)])["shots"]
        self.assertEqual((steady["frames"], steady["addedFlicker"]), (4, 0))
        self.assertFalse(steady["flagged"])
        self.assertIsNone(steady["closeUp"])

        self.assertEqual(jumping["worstFrame"], 9)
        self.assertGreater(jumping["addedFlicker"], FLAG_ABOVE)
        self.assertTrue(jumping["flagged"])
        region = jumping["region"]
        self.assertLessEqual(region["x"], 48)
        self.assertGreaterEqual(region["x"] + region["width"], 53)
        probe = subprocess.run(
            ["ffprobe", "-v", "error", "-count_frames", "-show_entries"]
            + ["stream=nb_read_frames,width,height", "-of", "csv=p=0", jumping["closeUp"]],
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertEqual(probe.stdout.strip(), "1440,720,7")

    def test_flicker_is_the_corrections_own_size(self) -> None:
        shot = self.review([48, 48, 53, 48, 48], [(0, 5)])["shots"][0]
        move = float(np.hypot(*(chroma(CORRECTED) - chroma(SKIN))))
        self.assertAlmostEqual(shot["appliedCorrection"], move, places=2)
        self.assertAlmostEqual(shot["addedFlicker"], move, places=2)

    def test_a_cut_is_not_flicker(self) -> None:
        shots = self.review([30] * 4 + [60] * 4, [(0, 4), (4, 8)])["shots"]
        self.assertEqual([shot["addedFlicker"] for shot in shots], [0, 0])

    def test_a_shot_without_a_matte_has_nothing_to_measure(self) -> None:
        shot = self.review([0] * 4, [(0, 4)])["shots"][0]
        self.assertEqual((shot["frames"], shot["addedFlicker"], shot["flagged"]), (0, None, False))

    def test_inputs_of_different_length_are_refused(self) -> None:
        with self.assertRaises(PreparationError) as caught:
            self.review([48] * 4, [(0, 5)])
        self.assertEqual(caught.exception.code, "INPUT_MISMATCH")


class FlowWeightsTests(unittest.TestCase):
    """RAFT's download, with untrained weights served from a local file."""

    def setUp(self) -> None:
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.root = Path(temporary_directory.name).resolve()
        self.served = self.root / "raft.pth"
        torch.manual_seed(1)
        torch.save(raft_large().state_dict(), self.served)
        self.cached = self.root / "cache" / "models" / "matte" / "raft.pth"
        identity = dataclasses.replace(flicker.FLOW_MODEL, weights_sha256=sha256_file(self.served))
        for patch in (
            mock.patch.dict(
                os.environ,
                STILL_SHIFT_CACHE_DIR=str(self.root / "cache"),
                TORCH_HOME=str(self.root / "torch"),
            ),
            mock.patch.object(flicker, "FLOW_URL", self.served.as_uri()),
            mock.patch.object(flicker, "FLOW_MODEL", identity),
            mock.patch.object(flicker, "FLOW_SHORT_SIDE", 128),
        ):
            patch.start()
            self.addCleanup(patch.stop)

    def test_the_run_that_downloads_the_weights_still_prints_only_json(self) -> None:
        matte = np.zeros((SIZE, SIZE), np.uint8)
        matte[:, :48] = 255
        for name, picture in (("frame", np.full((SIZE, SIZE, 3), SKIN)), ("matte", matte)):
            for index in range(3):
                Image.fromarray(picture).save(self.root / f"{name}.{index}.png")
        frames = str(self.root / "frame.%01d.png")
        command = ["still-shift-matte", "flicker", "--before", frames, "--after", frames]
        command += ["--matte", str(self.root / "matte.%01d.png"), "--shots", "0:3"]
        command += ["--output", str(self.root), "--device", "cpu"]
        self.assertFalse(self.cached.exists())
        for _ in ("downloads", "reads the cache"):
            output = io.StringIO()
            with mock.patch.object(sys, "argv", command), contextlib.redirect_stdout(output):
                self.assertEqual(cli.main(), 0, output.getvalue())
            self.assertEqual(json.loads(output.getvalue())["shots"][0]["frames"], 1)
            self.assertTrue(self.cached.is_file())
            self.served.unlink(missing_ok=True)

    def test_a_tampered_weight_file_never_runs_code(self) -> None:
        marker = self.root / "ran"
        torch.save({"weight": RunsCode(marker)}, self.root / "tampered.pth")
        self.cached.parent.mkdir(parents=True)
        # In the cache: its hash differs, so it is replaced before it is read.
        self.cached.write_bytes((self.root / "tampered.pth").read_bytes())
        flicker.raft_flow("cpu")
        self.assertEqual(sha256_file(self.cached), flicker.FLOW_MODEL.weights_sha256)
        # Even with the pinned hash, only tensors load.
        self.cached.write_bytes((self.root / "tampered.pth").read_bytes())
        pinned = dataclasses.replace(flicker.FLOW_MODEL, weights_sha256=sha256_file(self.cached))
        with (
            mock.patch.object(flicker, "FLOW_MODEL", pinned),
            self.assertRaises(pickle.UnpicklingError),
        ):
            flicker.raft_flow("cpu")
        self.assertFalse(marker.exists())

    def test_a_download_with_another_hash_is_refused(self) -> None:
        self.served.write_bytes(b"something else")
        with self.assertRaisesRegex(RuntimeError, "SHA-256"):
            flicker.raft_flow("cpu")
        self.assertEqual(list(self.cached.parent.iterdir()), [])


class RunsCode:
    """Creates `marker` when it is unpickled without restrictions."""

    def __init__(self, marker: Path) -> None:
        self.marker = marker

    def __reduce__(self) -> tuple:
        return Path.touch, (self.marker,)


if __name__ == "__main__":
    unittest.main()
