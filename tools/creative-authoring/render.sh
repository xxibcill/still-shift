#!/bin/bash
set -eu
: "${V:?Set V to the production vault}"
here="$(cd "$(dirname "$0")" && pwd)"
exec python3 "$V/tools/render-guard/render_guard.py" --slots 1 --chunk A -- node "$here/frames.mjs" "$V" "$1"
