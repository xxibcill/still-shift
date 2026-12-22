"""Command-line entry point for matte preparation."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from still_shift_depth.support import PreparationError, worker_cache_directory

from .models import create_adapter
from .preparation import PIPELINE_VERSION, MattePreparationService, parse_shots
from .protocol import MATTE_WORKER_PROTOCOL_VERSION


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="still-shift-matte")
    parser.add_argument("--version", action="version", version=PIPELINE_VERSION)
    commands = parser.add_subparsers(dest="command", required=True)
    prepare = commands.add_parser(
        "prepare", help="Write one matte frame per source frame of a clip, cached by content."
    )
    prepare.add_argument("--input", type=Path, required=True)
    prepare.add_argument("--kind", choices=("skin",), required=True)
    prepare.add_argument(
        "--shots",
        required=True,
        help="Every shot as start:end source frames, end excluded, for example 0:72,72:144.",
    )
    prepare.add_argument(
        "--adapter",
        choices=("fake",),
        required=True,
        help="fake is deterministic, intended for pipeline fixtures, and does not find skin.",
    )
    prepare.add_argument(
        "--device",
        choices=("cpu", "mps"),
        default="cpu",
        help="Only cpu promises the same bytes for the same input.",
    )
    prepare.add_argument("--cache-dir", type=Path, default=worker_cache_directory("matte"))
    return parser


def _write_failure(error: PreparationError) -> int:
    failure = {
        "protocolVersion": MATTE_WORKER_PROTOCOL_VERSION,
        "status": "failed",
        "error": error.as_dict(),
    }
    print(json.dumps(failure, ensure_ascii=False))
    return 2


def main() -> int:
    arguments = build_parser().parse_args()
    try:
        service = MattePreparationService(
            adapter=create_adapter(arguments.adapter),
            cache_dir=arguments.cache_dir,
            device=arguments.device,
        )
        result = service.prepare(arguments.input, arguments.kind, parse_shots(arguments.shots))
    except PreparationError as error:
        return _write_failure(error)
    except Exception as error:
        return _write_failure(
            PreparationError(
                "PREPARATION_FAILED",
                "Unexpected matte preparation failure.",
                {"reason": str(error)},
            )
        )
    print(json.dumps(result, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
