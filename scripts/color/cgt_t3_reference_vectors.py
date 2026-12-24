# ruff: noqa: E501 -- long strings are source citations and recorded notes.
"""CGT T3 reference vectors for `grade.chroma` (development only).

Writes benchmarks/fixtures/color/cgt/vectors/grade-chroma.json: the operator
on straight working values in the four working spaces, from an independent
NumPy implementation. It shares no code or method with the TypeScript
reference where a method can differ:

- hue is held in polar form (C, h), not by scaling a and b;
- the gamut limit bisects each straight line to its exit, not in closed form;
- the working-space matrices are built here from the published primaries.

    pnpm color:cgt-t3-vectors            # write
    pnpm color:cgt-t3-vectors --check    # regenerate and compare byte for byte
"""

from __future__ import annotations

import json
import math
import platform
import subprocess
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "benchmarks/fixtures/color/cgt/vectors"
GENERATOR = "scripts/color/cgt_t3_reference_vectors.py"
PINNED = {"python": "3.12.11", "numpy": "2.5.3"}

# The operator's stated constants (docs/color-grading-engine-plan.md, CGT T3).
BOOST_RANGE = 0.32
MARGIN_BELOW, MARGIN_ABOVE = 2e-3, 1e-2
LIMIT_STEPS = 2
GRADE_LIMIT = 10_000.0

# OKLab, B. Ottosson, "A perceptual color space for image processing" (2020).
M1 = np.array(
    [
        [0.4122214708, 0.5363325363, 0.0514459929],
        [0.2119034982, 0.6806995451, 0.1073969566],
        [0.0883024619, 0.2817188376, 0.6299787005],
    ]
)
M2 = np.array(
    [
        [0.2104542553, 0.7936177850, -0.0040720468],
        [1.9779984951, -2.4285922050, 0.4505937099],
        [0.0259040371, 0.7827717662, -0.8086757660],
    ]
)

# x, y of R, G, B and white: ITU-R BT.709-6 and SMPTE ST 2065-1 / ACES S-2014-004.
BT709 = ((0.64, 0.33), (0.30, 0.60), (0.15, 0.06), (0.3127, 0.3290))
AP1 = ((0.713, 0.293), (0.165, 0.83), (0.128, 0.044), (0.32168, 0.33767))
BRADFORD = np.array(
    [[0.8951, 0.2664, -0.1614], [-0.7502, 1.7135, 0.0367], [0.0389, -0.0685, 1.0296]]
)


def xyz(xy) -> np.ndarray:
    x, y = xy
    return np.array([x / y, 1.0, (1 - x - y) / y])


def rgb_to_xyz(primaries) -> np.ndarray:
    columns = np.stack([xyz(p) for p in primaries[:3]], axis=1)
    return columns * np.linalg.solve(columns, xyz(primaries[3]))


def ap1_to_bt709() -> np.ndarray:
    source, target = BRADFORD @ xyz(AP1[3]), BRADFORD @ xyz(BT709[3])
    adapt = np.linalg.solve(BRADFORD, np.diag(target / source) @ BRADFORD)
    return np.linalg.solve(rgb_to_xyz(BT709), adapt @ rgb_to_xyz(AP1))


def srgb_decode(v: float) -> float:
    return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4


def srgb_encode(x: float) -> float:
    return 12.92 * x if x <= 0.0031308 else 1.055 * x ** (1 / 2.4) - 0.055


def acescct_decode(v: float) -> float:
    """ACES S-2016-001."""
    if v <= 0.155251141552511:
        return (v - 0.0729055341958355) / 10.5402377416545
    return 2.0 ** (v * 17.52 - 9.72)


def acescct_encode(x: float) -> float:
    if x <= 0.0078125:
        return 10.5402377416545 * x + 0.0729055341958355
    return (math.log2(x) + 9.72) / 17.52


def same(x: float) -> float:
    return x


# decode, encode, linear working -> linear BT.709, largest in-gamut channel
SPACES = {
    "legacy-srgb": (srgb_decode, srgb_encode, np.eye(3), 1.0),
    "acescct": (acescct_decode, acescct_encode, ap1_to_bt709(), math.inf),
    "acescg": (same, same, ap1_to_bt709(), math.inf),
    "linear-bt709": (same, same, np.eye(3), math.inf),
}


def exit_share(start: np.ndarray, end: np.ndarray, top: float) -> float:
    """How much of the straight line start -> end is inside the gamut's margin.

    A side of the gamut that `end` does not cross never limits it. Where the
    start is already past a side, the margin is measured from the start.
    """
    low = np.minimum(0.0, start) - MARGIN_BELOW * max(0.0, start.max())
    high = np.maximum(top, start) + MARGIN_ABOVE
    below, above = end < low, end > high

    def inside(share: float) -> bool:
        x = (1 - share) * start + share * end
        return bool(np.all(x[below] > low[below]) and np.all(x[above] < high[above]))

    if not (below.any() or above.any()):
        return 1.0
    if not inside(0.0):
        return 0.0
    kept, lost = 0.0, 1.0
    for _ in range(80):
        middle = (kept + lost) / 2
        kept, lost = (middle, lost) if inside(middle) else (kept, middle)
    return kept


def grade_chroma(v, gain: float, boost: float, space: str):
    decode, encode, to_bt709, top = SPACES[space]
    to_lms = M1 @ to_bt709
    to_rgb = np.linalg.inv(to_lms)
    lab_to_root = np.linalg.inv(M2)
    linear = np.array([decode(c) for c in v])
    lightness, a, b = M2 @ np.cbrt(to_lms @ linear)
    chroma, hue = math.hypot(a, b), math.atan2(b, a)
    t = min(1.0, chroma / BOOST_RANGE)
    factor = gain * (1 + boost * (1 - t * t * (3 - 2 * t)))

    def rgb(scale: float) -> np.ndarray:
        c = scale * chroma
        lab = np.array([lightness, c * math.cos(hue), c * math.sin(hue)])
        return to_rgb @ (lab_to_root @ lab) ** 3

    reduced = False
    if factor > 1:
        for _ in range(LIMIT_STEPS):
            share = exit_share(linear, rgb(factor), top)
            reduced = reduced or share < 1
            factor = 1 + share * (factor - 1)
    if factor == 1:
        return [float(c) for c in v], reduced
    out = [min(GRADE_LIMIT, max(-GRADE_LIMIT, encode(float(c)))) for c in rgb(factor)]
    return out, reduced


SETTINGS = [
    ("gain-up", 1.35, 0.0),
    ("gain-down", 0.6, 0.0),
    ("gain-zero", 0.0, 0.0),
    ("boost-up", 1.0, 0.5),
    ("boost-down", 1.0, -0.7),
    ("both", 1.2, 0.4),
    ("contract-bound", 4.0, 1.0),
]
GREYS = [[g, g, g] for g in (0.0, 0.05, 0.18, 0.5, 0.9, 1.0)]
CORNERS = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0], [0, 1, 1], [1, 0, 1]]
SKIN = [[0.8, 0.55, 0.42], [0.62, 0.42, 0.33], [0.35, 0.22, 0.17]]
MIXED = [[0.31, 0.3, 0.32], [0.93, 0.9, 0.84], [0.12, 0.6, 0.85], [0.95, 0.4, 0.05]]
OUTSIDE = [[-0.05, 0.2, 0.4], [1.2, 0.9, 0.7], [1.5, 1.5, 1.5], [-0.1, -0.1, -0.1]]
INPUTS = GREYS + CORNERS + SKIN + MIXED + OUTSIDE


def f(value) -> float:
    out = float(value)
    require(math.isfinite(out), f"non-finite reference value {value!r}")
    return 0.0 if out == 0 else out


def require(condition: bool, message: str):
    if not condition:
        raise SystemExit(f"reference check failed: {message}")


def vectors() -> dict:
    cases = []
    for space in SPACES:
        for name, gain, boost in SETTINGS:
            results = [grade_chroma([float(c) for c in v], gain, boost, space) for v in INPUTS]
            cases.append(
                {
                    "id": f"{space} {name}",
                    "space": space,
                    "params": {"gain": gain, "boost": boost},
                    "output": [[f(c) for c in value] for value, _ in results],
                    "reduced": [reduced for _, reduced in results],
                }
            )
    return {
        "schema": "still-shift-color-reference-vectors-1",
        "kind": "grade-chroma",
        "description": "CGT T3 grade.chroma on straight working values in each working space: OKLCh chroma times gain * (1 + boost * (1 - smoothstep(0, 0.32, C))) at constant OKLab lightness and hue. A factor above 1 is held at the working gamut (margin 0.002 of the brightest channel below, 0.01 above, both measured from the input where it is already outside), found by two straight-line steps in linear light, and never goes below the input's own chroma; `reduced` marks those values.",
        "generator": GENERATOR,
        "references": {"numpy": np.__version__, "python": platform.python_version()},
        "license": "Generated numeric reference data; no third-party content. Same terms as the repository.",
        "source": "docs/color-grading-engine-plan.md (CGT T3 design); OKLab: B. Ottosson, 2020; sRGB: IEC 61966-2-1; ACEScct: ACES S-2016-001; primaries: ITU-R BT.709-6 and ACES S-2014-004; Bradford adaptation",
        "tolerances": {
            "float64Port": {"absolute": 1e-9, "use": "Every value, relative to max(1, |value|)."}
        },
        "input": [[f(c) for c in v] for v in INPUTS],
        "cases": cases,
    }


def dump(value) -> str:
    """JSON as the repository's Prettier writes it."""
    prettier = ROOT / "node_modules/.bin/prettier"
    return subprocess.run(
        [str(prettier), "--stdin-filepath", "vectors.json"],
        input=json.dumps(value, indent=2, ensure_ascii=False) + "\n",
        capture_output=True,
        text=True,
        check=True,
        cwd=ROOT,
    ).stdout


def main() -> int:
    have = {"python": platform.python_version(), "numpy": np.__version__}
    for key, want in PINNED.items():
        require(have[key] == want, f"{key} {have[key]} is not the pinned {want}")
    path, text = OUT / "grade-chroma.json", dump(vectors())
    if "--check" in sys.argv[1:]:
        if not path.exists() or path.read_text() != text:
            print("CGT T3 reference vectors differ", file=sys.stderr)
            return 1
        print("CGT T3 reference vectors identical")
        return 0
    OUT.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    print(f"Wrote {path.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
