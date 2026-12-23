"""Behavioral checks for the matte edge-flicker review."""

from __future__ import annotations

import subprocess
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image
from still_shift_depth.support import PreparationError
from still_shift_matte.flicker import FLAG_ABOVE, chroma, review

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


if __name__ == "__main__":
    unittest.main()
