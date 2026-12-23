"""The skin adapter's decisions, with both models replaced; two opt-in tests run the real ones."""

from __future__ import annotations

import os
import subprocess
import tempfile
import unittest
from collections.abc import Callable, Iterator
from pathlib import Path

import numpy as np
from still_shift_matte.models import ShotVerdict
from still_shift_matte.preparation import MattePreparationService
from still_shift_matte.skin_sam2 import SkinFinder, SkinSam2Adapter

HEIGHT, WIDTH = 48, 64
SKIN = 200


def moving_square(count: int) -> np.ndarray:
    """A bright 20 px square that moves 3 px per frame."""
    frames = np.full((count, HEIGHT, WIDTH, 3), 40, np.uint8)
    for index in range(count):
        frames[index, 14:34, index * 3 : index * 3 + 20] = SKIN
    return frames


def square_of(frame: np.ndarray, confidence: float = 0.9) -> np.ndarray:
    return np.where(frame[..., 0] == SKIN, np.float32(confidence), np.float32(0))


class StubbedAdapter(SkinSam2Adapter):
    """Tracks by looking at each frame, or repeats the seed when `frozen`.

    Frames in `lost` get an empty matte.
    """

    def __init__(
        self,
        finder: Callable[[np.ndarray], np.ndarray],
        frozen: bool = False,
        lost: range = range(0),
    ) -> None:
        super().__init__()
        self._finder = finder  # type: ignore[assignment]
        self.frozen = frozen
        self.lost = lost
        self.paths: list[list[int]] = []

    def _load(self, device: str) -> None:
        pass

    def _track(
        self, frames: np.ndarray, path: list[int], seed: np.ndarray, device: str
    ) -> Iterator[tuple[int, np.ndarray]]:
        self.paths.append(path)
        for index in path:
            inside = seed if self.frozen else square_of(frames[index]) > 0
            yield index, np.where(inside & (index not in self.lost), 255, 0).astype(np.uint8)


class SkinSam2AdapterTests(unittest.TestCase):
    def segment(
        self, adapter: SkinSam2Adapter, frames: np.ndarray
    ) -> tuple[ShotVerdict, np.ndarray]:
        matte = np.full(frames.shape[:3], 77, np.uint8)
        return adapter.segment(frames, matte, "cpu"), matte

    def test_follows_the_skin_through_every_frame(self) -> None:
        for count in (1, 2, 3, 12):
            with self.subTest(count=count):
                frames = moving_square(count)
                verdict, matte = self.segment(StubbedAdapter(square_of), frames)
                self.assertIsNone(verdict.rejection)
                self.assertEqual(verdict.seed_frame, count // 2)
                self.assertEqual(verdict.seed_pixels, 400)
                self.assertAlmostEqual(verdict.agreement or 0, 1)
                np.testing.assert_array_equal(matte, np.where(frames[..., 0] == SKIN, 255, 0))

    def test_reseeds_from_sams_own_mask_and_tracks_that_frame_again(self) -> None:
        adapter = StubbedAdapter(square_of)
        self.segment(adapter, moving_square(12))
        self.assertEqual(
            adapter.paths,
            [[6, 7, 8, 9, 10], [10, 11, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0], [11, 10]],
        )

    def test_rejects_a_shot_without_enough_skin(self) -> None:
        adapter = StubbedAdapter(lambda frame: np.zeros(frame.shape[:2], np.float32))
        verdict, _ = self.segment(adapter, moving_square(6))
        self.assertEqual(verdict.rejection, "seed-too-small")
        self.assertEqual(adapter.paths, [])

    def test_rejects_an_uncertain_seed(self) -> None:
        adapter = StubbedAdapter(lambda frame: square_of(frame, 0.6))
        verdict, _ = self.segment(adapter, moving_square(6))
        self.assertEqual(verdict.rejection, "low-confidence")
        self.assertAlmostEqual(verdict.seed_confidence or 0, 0.6, places=5)
        self.assertEqual(adapter.paths, [])

    def test_rejects_a_matte_that_stops_following(self) -> None:
        verdict, _ = self.segment(StubbedAdapter(square_of, frozen=True), moving_square(12))
        self.assertEqual(verdict.rejection, "disagreement")
        self.assertLess(verdict.agreement or 1, 0.8)

    def test_rejects_a_matte_lost_for_part_of_the_shot(self) -> None:
        frames = np.repeat(moving_square(12), 3, axis=0)
        for lost in (range(20, 36), range(0, 8), range(25, 29)):
            with self.subTest(lost=lost):
                verdict, _ = self.segment(StubbedAdapter(square_of, lost=lost), frames)
                self.assertEqual(verdict.agreement, 1)
                self.assertEqual(verdict.lowest_agreement, 0)
                self.assertEqual(verdict.rejection, "disagreement")

    def test_skin_that_leaves_the_picture_is_not_a_lost_matte(self) -> None:
        frames = moving_square(12)
        frames[9:] = 40
        frames[9:, 0, 0] = SKIN
        verdict, _ = self.segment(StubbedAdapter(square_of, lost=range(9, 12)), frames)
        self.assertIsNone(verdict.rejection)
        self.assertEqual(verdict.lowest_agreement, 1)


class CloserLookTests(unittest.TestCase):
    def finder(self, looks: list[tuple[int, ...]], face: bool = True) -> SkinFinder:
        """Takes the whole face for skin; close up, only its left half."""
        finder = SkinFinder.__new__(SkinFinder)

        def look(picture: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
            looks.append(picture.shape[:2])
            marked = (picture[..., 0] == SKIN).astype(np.float32)
            skin = marked * (picture[..., 1] == SKIN) if len(looks) > 1 else marked
            return skin, marked * face

        finder._look = look  # type: ignore[method-assign]
        return finder

    def picture(self) -> np.ndarray:
        picture = np.zeros((200, 100, 3), np.uint8)
        picture[20:40, 30:50] = SKIN
        picture[20:40, 40:50, 1] = 0
        return picture

    def test_a_closer_look_replaces_the_face_region(self) -> None:
        looks: list[tuple[int, ...]] = []
        skin = self.finder(looks)(self.picture())
        self.assertEqual(looks, [(200, 100), (50, 50)])
        self.assertEqual(float(skin.sum()), 200)
        self.assertEqual(float(skin[20:40, 30:40].sum()), 200)

    def test_skin_without_a_face_keeps_the_whole_frame_result(self) -> None:
        looks: list[tuple[int, ...]] = []
        skin = self.finder(looks, face=False)(self.picture())
        self.assertEqual(looks, [(200, 100)])
        self.assertEqual(float(skin.sum()), 400)


@unittest.skipUnless(
    os.environ.get("STILL_SHIFT_MATTE_MODELS") == "1",
    "set STILL_SHIFT_MATTE_MODELS=1 to run the real models (340 MB of weights)",
)
class RealModelTests(unittest.TestCase):
    """Each model on its own: MediaPipe finds no skin in a synthetic picture."""

    frames = np.repeat(np.repeat(moving_square(6), 4, axis=1), 4, axis=2)

    def test_sam_writes_the_same_png_bytes_twice(self) -> None:
        count, height, width = self.frames.shape[:3]
        with tempfile.TemporaryDirectory() as directory:
            clip = Path(directory) / "clip.mkv"
            command = ["ffmpeg", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24"]
            command += ["-s", f"{width}x{height}", "-r", "24", "-i", "-", "-c:v", "ffv1"]
            command += ["-pix_fmt", "bgr0", str(clip)]
            subprocess.run(command, input=self.frames.tobytes(), check=True)
            runs = []
            for name in ("first", "second"):
                adapter = SkinSam2Adapter()
                adapter._load("cpu")
                adapter._finder = square_of  # type: ignore[assignment]
                service = MattePreparationService(adapter, Path(directory) / name)
                result = service.prepare(clip, "skin", [(0, count)])
                self.assertEqual(result["cacheStatus"], "miss")
                self.assertEqual(result["shots"][0]["status"], "written")
                pattern = result["sequence"]["path"]
                runs.append([Path(pattern % index).read_bytes() for index in range(count)])
        self.assertEqual(runs[0], runs[1])

    def test_mediapipe_finds_the_same_probabilities_twice(self) -> None:
        noise = np.random.default_rng(1).integers(0, 256, (320, 180, 3), np.uint8)
        for frame in (self.frames[0], noise):
            first, second = (SkinFinder()(frame) for _ in range(2))
            self.assertGreater(float(first.max()), 0)
            self.assertEqual(first.tobytes(), second.tobytes())
