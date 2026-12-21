#!/bin/bash
set -eu
: "${V:?Set V to the production vault}"
here="$(cd "$(dirname "$0")" && pwd)"
exec python3 "$here/dispatch.py" "$V" "${1:?Prepared pilot folder required}"
