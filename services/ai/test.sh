#!/bin/sh
# Runs the tests, with the same library path as run.sh.
cd "$(dirname "$0")" || exit 1
omp="$PWD/.venv/lib/python3.12/site-packages/sklearn/.dylibs"
[ -d "$omp" ] && export DYLD_LIBRARY_PATH="$omp${DYLD_LIBRARY_PATH:+:$DYLD_LIBRARY_PATH}"
# Runs Python directly: macOS drops the library path when a script starts through /bin/sh.
exec .venv/bin/python -m pytest -q "$@"
