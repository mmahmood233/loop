#!/bin/sh
# Starts the service. On a Mac it also points LightGBM at the OpenMP library that ships with scikit-learn.
cd "$(dirname "$0")" || exit 1
omp="$PWD/.venv/lib/python3.12/site-packages/sklearn/.dylibs"
[ -d "$omp" ] && export DYLD_LIBRARY_PATH="$omp${DYLD_LIBRARY_PATH:+:$DYLD_LIBRARY_PATH}"
# Runs Python directly: macOS drops the library path when a script starts through /bin/sh.
exec .venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8010 --env-file .env
