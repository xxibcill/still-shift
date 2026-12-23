"""Behavioral checks for reusable matte preparation."""

from __future__ import annotations

import json
import subprocess
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image
from still_shift_depth.support import PreparationError
from still_shift_matte.models import FakeMatteAdapter, ShotVerdict
from still_shift_matte.preparation import MattePreparationService, parse_shots

WIDTH, HEIGHT = 48, 32
ROOM = (70, 80, 95)
SKIN = (214, 160, 150)


def warm_square(index: int) -> tuple[slice, slice]:
    """A 12 x 12 square that moves 3 px per frame, so every frame is distinct."""
    return slice(8, 20), slice(index * 3, index * 3 + 12)


def write_clip(path: Path, frames: np.ndarray) -> Path:
    command = ["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24"]
    command += ["-s", f"{frames.shape[2]}x{frames.shape[1]}", "-r", "24", "-i", "-"]
    command += ["-c:v", "ffv1", "-pix_fmt", "bgr0", str(path)]
    subprocess.run(command, input=frames.tobytes(), check=True)
    return path


class CountingAdapter(FakeMatteAdapter):
    def __init__(self) -> None:
        self.calls = 0

    def segment(self, frames: np.ndarray, matte: np.ndarray, device: str) -> ShotVerdict:
        self.calls += 1
        return super().segment(frames, matte, device)


class MattePreparationTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.root = Path(temporary_directory.name).resolve()
        self.adapter = CountingAdapter()

    def clip(self, count: int = 8, cold: range = range(0), name: str = "clip.mkv") -> Path:
        frames = np.full((count, HEIGHT, WIDTH, 3), ROOM, np.uint8)
        for index in range(count):
            if index not in cold:
                frames[index][warm_square(index)] = SKIN
        return write_clip(self.root / name, frames)

    def service(self, cache: str = "cache") -> MattePreparationService:
        return MattePreparationService(self.adapter, self.root / cache)

    def matte(self, result: dict, index: int) -> np.ndarray:
        with Image.open(result["sequence"]["path"] % index) as image:
            self.assertEqual(image.mode, "L")
            return np.asarray(image)

    def assert_fails(self, code: str, call) -> PreparationError:
        with self.assertRaises(PreparationError) as caught:
            call()
        self.assertEqual(caught.exception.code, code)
        return caught.exception

    def assert_nothing_published(self) -> None:
        self.assertEqual([p for p in (self.root / "cache").iterdir() if p.is_dir()], [])

    def test_each_source_frame_gets_its_own_matte_across_shots(self) -> None:
        result = self.service().prepare(self.clip(), "skin", [(0, 5), (5, 8)])
        for index in range(8):
            expected = np.zeros((HEIGHT, WIDTH), np.uint8)
            expected[warm_square(index)] = 255
            np.testing.assert_array_equal(self.matte(result, index), expected)
        self.assertEqual([s["seedFrame"] for s in result["shots"]], [2, 6])
        self.assertEqual([s["seedPixels"] for s in result["shots"]], [144, 144])
        self.assertEqual(len(list(Path(result["cacheDirectory"], "frames").iterdir())), 8)

    def test_second_request_reads_the_cache(self) -> None:
        clip = self.clip()
        first = self.service().prepare(clip, "skin", [(0, 8)])
        second = self.service().prepare(clip, "skin", [(0, 8)])
        self.assertEqual((first["cacheStatus"], second["cacheStatus"]), ("miss", "hit"))
        self.assertEqual(self.adapter.calls, 1)
        for field in ("sequence", "shots", "cacheKey", "models"):
            self.assertEqual(first[field], second[field])

    def test_same_input_gives_the_same_bytes_in_another_cache(self) -> None:
        clip = self.clip()
        first = self.service("one").prepare(clip, "skin", [(0, 8)])
        second = self.service("two").prepare(clip, "skin", [(0, 8)])
        self.assertEqual(second["cacheStatus"], "miss")
        self.assertEqual(first["sequence"]["sha256"], second["sequence"]["sha256"])

    def test_clip_and_shots_are_part_of_the_cache_key(self) -> None:
        clip = self.clip()
        keys = {
            self.service().prepare(source, "skin", shots)["cacheKey"]
            for source, shots in [
                (clip, [(0, 8)]),
                (clip, [(0, 4), (4, 8)]),
                (self.clip(cold=range(0, 1), name="other.mkv"), [(0, 8)]),
            ]
        }
        self.assertEqual(len(keys), 3)

    def test_damaged_entries_are_rebuilt(self) -> None:
        clip = self.clip()
        original = self.service().prepare(clip, "skin", [(0, 8)])
        entry = Path(original["cacheDirectory"])

        def edit_manifest() -> None:
            manifest = json.loads((entry / "manifest.json").read_text())
            manifest["shots"][0]["seedPixels"] = 1
            (entry / "manifest.json").write_text(json.dumps(manifest))

        damages = {
            "frame": lambda: (entry / "frames/m.000003.png").write_bytes(b"corrupt"),
            "missing frame": lambda: (entry / "frames/m.000007.png").unlink(),
            "sequence": lambda: (entry / "sequence.json").write_text('{"frames": []}'),
            "manifest": edit_manifest,
            "manifest type": lambda: (entry / "manifest.json").write_text("[]"),
        }
        for name, damage in damages.items():
            with self.subTest(name):
                damage()
                rebuilt = self.service().prepare(clip, "skin", [(0, 8)])
                self.assertEqual(
                    (rebuilt["cacheStatus"], rebuilt["cacheInvalidated"]), ("miss", True)
                )
                self.assertEqual(rebuilt["sequence"], original["sequence"])
                self.assertEqual(rebuilt["shots"], original["shots"])

    def test_rejected_shot_is_reported_and_black_and_leaves_others_alone(self) -> None:
        # Shot 2 has skin on its first frame only, so its seed frame has none.
        clip = self.clip(cold=range(5, 8))
        result = self.service().prepare(clip, "skin", [(0, 4), (4, 8)])
        written, rejected = result["shots"]
        self.assertEqual(written["status"], "written")
        self.assertNotIn("reason", written)
        self.assertEqual((rejected["status"], rejected["reason"]), ("rejected", "seed-too-small"))
        self.assertEqual(self.matte(result, 3).max(), 255)
        for index in range(4, 8):
            self.assertEqual(self.matte(result, index).max(), 0)

    def test_shots_must_cover_the_clip(self) -> None:
        self.assertEqual(parse_shots("0:72, 72:144"), [(0, 72), (72, 144)])
        for value in ("", "0", "1:8", "0:4,5:8", "0:4,3:8", "0:0", "4:0", "0:-8", "0:9999999"):
            with self.subTest(value):
                self.assert_fails("SHOTS_INVALID", lambda value=value: parse_shots(value))
        clip = self.clip()
        for end in (7, 9):
            error = self.assert_fails(
                "SHOTS_INVALID", lambda end=end: self.service().prepare(clip, "skin", [(0, end)])
            )
            self.assertEqual(error.context, {"frameCount": 8})
        self.assertEqual(self.adapter.calls, 0)

    def test_bad_inputs_have_stable_failure_codes(self) -> None:
        text = self.root / "clip.mp4"
        text.write_text("not a video")
        for code, source in [
            ("INPUT_UNREADABLE", self.root / "missing.mp4"),
            ("INPUT_UNREADABLE", self.root),
            ("INPUT_DECODE_FAILED", text),
        ]:
            with self.subTest(source.name):
                self.assert_fails(
                    code, lambda source=source: self.service().prepare(source, "skin", [(0, 8)])
                )

    def test_rotated_clip_is_refused(self) -> None:
        rotated = self.root / "rotated.mp4"
        plain = self.root / "plain.mp4"
        encode = ["ffmpeg", "-v", "error", "-i", str(self.clip()), "-c:v", "libx264", str(plain)]
        subprocess.run(encode, check=True)
        turn = ["ffmpeg", "-v", "error", "-display_rotation", "90", "-i", str(plain)]
        subprocess.run([*turn, "-c", "copy", str(rotated)], check=True)
        self.assert_fails(
            "INPUT_UNSUPPORTED", lambda: self.service().prepare(rotated, "skin", [(0, 8)])
        )

    def test_failed_inference_publishes_nothing(self) -> None:
        class BrokenAdapter(FakeMatteAdapter):
            def segment(self, frames, matte, device):
                raise RuntimeError("out of memory")

        self.adapter = BrokenAdapter()
        error = self.assert_fails(
            "MATTE_INFERENCE_FAILED",
            lambda: self.service().prepare(self.clip(), "skin", [(0, 8)]),
        )
        self.assertEqual(error.context["reason"], "out of memory")
        self.assert_nothing_published()

    def test_clip_edited_during_the_run_publishes_nothing(self) -> None:
        clip = self.clip()

        class EditingAdapter(FakeMatteAdapter):
            def segment(self, frames, matte, device):
                with clip.open("ab") as file:
                    file.write(b"edited")
                return super().segment(frames, matte, device)

        self.adapter = EditingAdapter()
        self.assert_fails("INPUT_CHANGED", lambda: self.service().prepare(clip, "skin", [(0, 8)]))
        self.assert_nothing_published()

    def test_unusable_configuration_is_refused(self) -> None:
        self.assert_fails(
            "DEVICE_UNSUPPORTED",
            lambda: MattePreparationService(self.adapter, self.root, device="mps"),
        )
        self.assert_fails("CONFIGURATION_INVALID", lambda: self.service("50%"))


if __name__ == "__main__":
    unittest.main()
