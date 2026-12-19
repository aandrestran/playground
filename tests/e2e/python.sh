#!/usr/bin/env bash
# Run Python with the browser tests' packages (tests/e2e/requirements.txt), installing them first if needed:
#   tests/e2e/python.sh tests/e2e/benchmark.py --runs 3
#   tests/e2e/python.sh -m playwright install --only-shell chromium
set -euo pipefail

# shellcheck source=tests/e2e/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
e2e_python
exec "$PYTHON" "$@"
