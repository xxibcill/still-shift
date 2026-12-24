"""CG13a reference vectors for grade.midtone-detail (development only).

Writes benchmarks/fixtures/color/cg13/vectors/midtone-detail.json: small
frames of straight RGB values with coverage, the operator's settings and its
output, from a NumPy implementation of the design in
docs/color-grading-engine-plan.md (CG13a) that shares no code with the
TypeScript reference:

- the blur kernel is built by convolving three box filters (the TypeScript
  one is a closed form), with the box width of the SVG/Skia rule;
- opaque frames are blurred by one direct 2D convolution (the TypeScript
  reference blurs each axis in turn);
- frames with transparent pixels follow the operator's own definition, one
  axis at a time over covered samples, with masked sums.

    pnpm color:cg13-vectors            # write
    pnpm color:cg13-vectors --check    # regenerate and compare byte for byte
"""

from __future__ import annotations

import json
import math
import platform
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "benchmarks/fixtures/color/cg13/vectors/midtone-detail.json"
PINNED = {"python": "3.12.11", "numpy": "2.5.3"}
LUMA = np.array([0.2126, 0.7152, 0.0722])
WIDTH, HEIGHT = 20, 14
DEFAULTS = {
    "amount": 0.0,
    "size": 6.0,
    "edge": 0.06,
    "shadowEnd": 0.15,
    "highlightStart": 0.8,
}


def kernel(sigma: float) -> np.ndarray:
    """Three box filters: d = floor(sigma * 3 * sqrt(2 pi) / 4 + 0.5)."""
    width = float(np.float32(sigma)) * 3 * math.sqrt(2 * math.pi) / 4
    d = max(1, math.floor(width + 0.5))
    boxes = [d, d, d + 1 if d % 2 == 0 else d]
    k = np.ones(1)
    for n in boxes:
        k = np.convolve(k, np.ones(n))
    return k / k.sum()


def blur_opaque(plane: np.ndarray, k: np.ndarray) -> np.ndarray:
    r = len(k) // 2
    padded = np.pad(plane, r, mode="edge")
    k2 = np.outer(k, k)
    out = np.empty_like(plane)
    for y in range(plane.shape[0]):
        for x in range(plane.shape[1]):
            out[y, x] = np.sum(k2 * padded[y : y + 2 * r + 1, x : x + 2 * r + 1])
    return out


def blur_covered(plane: np.ndarray, mask: np.ndarray, k: np.ndarray):
    r = len(k) // 2
    for axis in (1, 0):
        n = plane.shape[axis]
        index = np.clip(np.arange(n)[:, None] + np.arange(-r, r + 1), 0, n - 1)
        values = np.moveaxis(np.take(np.where(mask, plane, 0.0), index, axis), axis, 0)
        masks = np.moveaxis(np.take(mask, index, axis), axis, 0)
        # The taken axis became two (position, tap); tap now follows `axis`.
        tap = 2 if axis == 1 else 1
        shape = [1, 1, 1]
        shape[tap] = len(k)
        weights = masks * k.reshape(shape)
        total = weights.sum(axis=tap)
        summed = (values * weights).sum(axis=tap)
        mean = np.where(total > 0, summed / np.where(total > 0, total, 1), 0.0)
        plane = np.moveaxis(mean, 0, axis)
        mask = np.moveaxis(total > 0, 0, axis)
    return plane


def hermite(lo: float, hi: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - lo) / (hi - lo), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def detail(rgb: np.ndarray, alpha: np.ndarray, p: dict) -> np.ndarray:
    k = kernel(p["size"])
    mask = alpha > 0
    y = np.clip(rgb @ LUMA, 0.0, 1.0)
    blur = (lambda a: blur_opaque(a, k)) if mask.all() else (lambda a: blur_covered(a, mask, k))
    mean = blur(y)
    variance = np.maximum(0.0, blur(y * y) - mean * mean)
    slope = variance / (variance + p["edge"] ** 2)
    base = blur(slope) * y + blur(mean * (1 - slope))
    weight = hermite(0.0, p["shadowEnd"], base) * (1 - hermite(p["highlightStart"], 1.0, base))
    step = p["amount"] * weight * (y - base)
    return np.where(mask[..., None], rgb + step[..., None], rgb)


def frames() -> dict[str, tuple[np.ndarray, np.ndarray]]:
    rng = np.random.default_rng(20261224)
    yy, xx = np.mgrid[0:HEIGHT, 0:WIDTH].astype(np.float64)
    opaque = np.full((HEIGHT, WIDTH), 255)
    cloth = 0.6 + 0.04 * np.sin(xx * 1.7) + 0.03 * np.sin(yy * 0.9 + xx * 0.3)
    tint = np.array([1.05, 1.0, 0.85])
    texture = cloth[..., None] * tint + rng.uniform(-0.01, 0.01, (HEIGHT, WIDTH, 3))
    edge = texture.copy()
    edge[:, WIDTH // 2 :] *= 0.25
    # Values pushed outside 0-1 by an earlier operator of the run.
    wide = rng.uniform(-0.3, 1.4, (HEIGHT, WIDTH, 3))
    holes = opaque.copy()
    holes[(xx - 6) ** 2 + (yy - 5) ** 2 < 14] = 0
    holes[:, 15:] = 0
    holes[9, 17] = 90
    holes[0, 0] = 1
    return {
        "texture": (texture, opaque),
        "edge": (edge, opaque),
        "outside-0-1": (wide, opaque),
        "transparent": (edge, holes),
    }


CASES = [
    ("texture", {"amount": 1.0}),
    ("texture", {"amount": -1.0, "size": 2.5, "edge": 0.2}),
    ("edge", {"amount": 1.0, "size": 1.0}),
    ("edge", {"amount": 2.0, "size": 3.0, "edge": 0.03}),
    ("edge", {"amount": 0.7, "size": 20.0, "shadowEnd": 0.4, "highlightStart": 0.55}),
    ("outside-0-1", {"amount": 1.5, "size": 2.0, "edge": 0.5}),
    ("transparent", {"amount": 1.0, "size": 2.0}),
    ("transparent", {"amount": -0.6, "size": 5.0, "edge": 0.1}),
]


def main() -> None:
    versions = {"python": platform.python_version(), "numpy": np.__version__}
    if versions != PINNED:
        raise SystemExit(f"pinned versions {PINNED}, found {versions}")
    source = frames()
    document = {
        "schema": "still-shift-color-reference-vectors-1",
        "kind": "midtone-detail",
        "generator": "scripts/color/cg13_reference_vectors.py",
        "versions": versions,
        "source": "K. He, J. Sun, X. Tang, Guided Image Filtering, IEEE TPAMI 35(6), 2013",
        "tolerance": {"absolute": 1e-12},
        "width": WIDTH,
        "height": HEIGHT,
        "frames": {
            name: {"rgb": rgb.ravel().tolist(), "alpha": alpha.ravel().tolist()}
            for name, (rgb, alpha) in source.items()
        },
        "cases": [
            {
                "frame": name,
                "params": {**DEFAULTS, **params},
                "output": detail(*source[name], {**DEFAULTS, **params}).ravel().tolist(),
            }
            for name, params in CASES
        ],
    }
    text = json.dumps(document, separators=(",", ":"), allow_nan=False) + "\n"
    if "--check" in sys.argv[1:]:
        if json.loads(OUT.read_text()) != json.loads(text):
            raise SystemExit("midtone-detail.json is out of date")
        print("cg13 vectors: ok")
        return
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(text)
    print(f"wrote {OUT.relative_to(ROOT)}")


main()
