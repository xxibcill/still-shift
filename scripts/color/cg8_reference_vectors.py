# ruff: noqa: E501 -- long strings are builtin names and recorded notes.
"""CG8 reference vectors for the output transforms (development only).

Writes benchmarks/fixtures/color/cg8/vectors/output-transforms.json:

- aces2: the OpenColorIO builtin
  "ACES-OUTPUT - ACES2065-1_to_CIE-XYZ-D65 - SDR-100nit-REC709_2.0" on
  ACES2065-1 inputs (its output is CIE XYZ D65, display-linear, 1.0 = 100
  cd/m2), and the same chain followed by the builtin
  "DISPLAY - CIE-XYZ-D65_to_sRGB" (encoded sRGB, the Still Shift display);
- rgc: the builtin "ACES-LMT - ACES 1.3 Reference Gamut Compression" on
  ACES2065-1 inputs.

OpenColorIO evaluates on the CPU in float32 (optimization off). The inputs
cover a neutral ramp across the scene range, the six cube corners of AP1 at
several exposures, seeded samples inside AP1, values outside AP1 and below
zero, and values above the transform's input clamp.

    pnpm color:cg8-vectors            # write
    pnpm color:cg8-vectors --check    # regenerate and compare byte for byte
"""

from __future__ import annotations

import json
import math
import platform
import subprocess
import sys
from pathlib import Path

import numpy as np
import PyOpenColorIO as ocio

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "benchmarks/fixtures/color/cg8/vectors"
GENERATOR = "scripts/color/cg8_reference_vectors.py"
PINNED = {"python": "3.12.11", "opencolorio": "2.4.2"}

ACES2 = "ACES-OUTPUT - ACES2065-1_to_CIE-XYZ-D65 - SDR-100nit-REC709_2.0"
DISPLAY_SRGB = "DISPLAY - CIE-XYZ-D65_to_sRGB"
RGC = "ACES-LMT - ACES 1.3 Reference Gamut Compression"

CONFIG = ocio.Config.CreateRaw()

# ACES AP1 -> AP0 (no white change), from the published primaries via the
# same RP 177 construction the TypeScript port uses; only used to build
# inputs, never as a reference.
AP0 = ((0.7347, 0.2653), (0.0, 1.0), (0.0001, -0.077), (0.32168, 0.33767))
AP1 = ((0.713, 0.293), (0.165, 0.83), (0.128, 0.044), (0.32168, 0.33767))


def npm(p) -> np.ndarray:
    def xyz(xy):
        x, y = xy
        return np.array([x / y, 1.0, (1 - x - y) / y])

    m = np.stack([xyz(p[0]), xyz(p[1]), xyz(p[2])], axis=1)
    s = np.linalg.solve(m, xyz(p[3]))
    return m * s


AP1_TO_AP0 = np.linalg.solve(npm(AP0), npm(AP1))


def f(value) -> float:
    out = float(value)
    if not math.isfinite(out):
        raise ValueError(f"non-finite reference value {value!r}")
    return 0.0 if out == 0 else out


def rows(values) -> list[list[float]]:
    return [[f(v) for v in row] for row in np.asarray(values, dtype=np.float64)]


def require(condition: bool, message: str):
    if not condition:
        raise SystemExit(f"reference check failed: {message}")


def processor(*names: str):
    group = ocio.GroupTransform()
    for name in names:
        group.appendTransform(ocio.BuiltinTransform(name))
    return CONFIG.getProcessor(group).getOptimizedCPUProcessor(ocio.OPTIMIZATION_NONE)


def apply(proc, rgb: np.ndarray) -> np.ndarray:
    return np.array([proc.applyRGB([float(c) for c in row]) for row in rgb])


def inputs() -> tuple[np.ndarray, list[str]]:
    samples: list[np.ndarray] = []
    labels: list[str] = []

    def add(rgb, label):
        samples.append(np.asarray(rgb, dtype=np.float64))
        labels.append(label)

    # Neutral ramp, 2^-14 .. 2^12 in half stops, and zero.
    add([0.0, 0.0, 0.0], "neutral 0")
    for k in range(-28, 25):
        v = 2.0 ** (k / 2)
        add([v, v, v], f"neutral 2^{k / 2:g}")
    # AP1 cube corners at exposures (converted to AP0).
    corners = {
        "red": (1, 0, 0),
        "yellow": (1, 1, 0),
        "green": (0, 1, 0),
        "cyan": (0, 1, 1),
        "blue": (0, 0, 1),
        "magenta": (1, 0, 1),
    }
    for name, corner in corners.items():
        for e in (0.01, 0.18, 1.0, 4.0, 16.0, 100.0):
            add(AP1_TO_AP0 @ (e * np.array(corner, dtype=np.float64)), f"AP1 {name} x{e:g}")
    # Seeded samples inside AP1, log-distributed intensity.
    rng = np.random.default_rng(20261201)
    for i in range(240):
        ap1 = rng.random(3) * (2.0 ** rng.uniform(-8, 6))
        add(AP1_TO_AP0 @ ap1, f"AP1 sample {i}")
    # Outside AP1 (valid AP0), negatives, above the 1024 clamp.
    for i in range(40):
        ap0 = rng.random(3) * 2.0
        ap0[i % 3] *= 0.02
        add(ap0, f"AP0 saturated {i}")
    for rgb, label in [
        ([-0.1, 0.2, 0.3], "negative red"),
        ([0.2, -0.05, 0.1], "negative green"),
        ([0.05, 0.06, -0.2], "negative blue"),
        ([-1.0, -1.0, -1.0], "negative neutral"),
        ([2000.0, 2000.0, 2000.0], "above clamp neutral"),
        ([5000.0, 100.0, 10.0], "above clamp red"),
    ]:
        add(rgb, label)
    return np.stack(samples), labels


def output_transforms() -> dict:
    rgb, labels = inputs()
    xyz = apply(processor(ACES2), rgb)
    srgb = apply(processor(ACES2, DISPLAY_SRGB), rgb)
    rgc = apply(processor(RGC), rgb)
    for name, values in (("aces2", xyz), ("aces2+srgb", srgb), ("rgc", rgc)):
        require(np.isfinite(values).all(), f"{name} produced a non-finite value")
    # float32 XYZ round trip noise only (measured: -1.2e-6 .. 1 + 1.2e-7).
    require(srgb.min() >= -2e-6 and srgb.max() <= 1 + 2e-6, "aces2+srgb outside 0-1")
    # Published behaviour checks: neutrals stay neutral; 18% grey renders near
    # the tonescale's c_d = 10.013 cd/m2 (Y about 0.1); the curve is monotonic.
    neutral = np.array([label.startswith("neutral") for label in labels])
    y = xyz[neutral][:, 1]
    require(np.all(np.diff(y) >= -1e-7), "neutral ramp is not monotonic")
    grey = xyz[labels.index("neutral 2^-2.5")][1]  # 0.177, near 18%
    require(0.08 < grey < 0.12, f"18% grey renders at Y {grey}, not near 0.1")
    return {
        "schema": "still-shift-color-reference-vectors-1",
        "kind": "output-transforms",
        "description": (
            "ACES 2.0 SDR 100-nit Rec.709 output transform and ACES 1.3 Reference "
            "Gamut Compression, from OpenColorIO builtins (float32 CPU, optimization off), "
            "on ACES2065-1 inputs."
        ),
        "generator": GENERATOR,
        "references": {
            "opencolorio": ocio.__version__,
            "numpy": np.__version__,
            "python": platform.python_version(),
        },
        "builtins": {"aces2": ACES2, "display": DISPLAY_SRGB, "rgc": RGC},
        "license": "Generated numeric reference data; no third-party content. Same terms as the repository.",
        "labels": labels,
        "input": rows(rgb),
        "aces2Xyz": rows(xyz),
        "aces2Srgb": rows(srgb),
        "rgc": rows(rgc),
    }


def dump(value) -> str:
    text = json.dumps(value, indent=2, ensure_ascii=False) + "\n"
    prettier = ROOT / "node_modules/.bin/prettier"
    return subprocess.run(
        [str(prettier), "--stdin-filepath", "vectors.json"],
        input=text,
        capture_output=True,
        text=True,
        check=True,
        cwd=ROOT,
    ).stdout


def main() -> int:
    have = {"python": platform.python_version(), "opencolorio": ocio.__version__}
    for key, want in PINNED.items():
        require(have[key] == want, f"{key} {have[key]} is not the pinned {want}")
    files = {"output-transforms.json": dump(output_transforms())}
    if "--check" in sys.argv[1:]:
        bad = [
            rel
            for rel, text in files.items()
            if not (OUT / rel).exists() or (OUT / rel).read_text() != text
        ]
        if bad:
            print(f"CG8 reference vectors differ: {bad}", file=sys.stderr)
            return 1
        print(f"CG8 reference vectors identical ({len(files)} files)")
        return 0
    OUT.mkdir(parents=True, exist_ok=True)
    for rel, text in files.items():
        (OUT / rel).write_text(text)
    print(f"Wrote {len(files)} files to {OUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
