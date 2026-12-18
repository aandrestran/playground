#!/usr/bin/env bash
# TERRA browser tests: build, serve with `vite preview`, then run pytest + Playwright.
#
#   npm run e2e -- [pytest args...]
#   tests/e2e/run.sh [pytest args...]
#
# Env:
#   E2E_OFFLINE=0      also run tests that contact live providers (default 1: offline, like CI)
#   E2E_BASE_URL       use an already-running server (skips build + preview)
#   E2E_SKIP_BUILD=1   reuse the last build in tests/e2e/artifacts/dist
#   E2E_TYPECHECK=0    build without the type check (npm run prove-fix, for the code before a fix)
#   E2E_PORT           preview port (default: random free port)
#   E2E_TIER           selfcheck|tier1|tier2|tier3|tier4 (shortcut for -m <tier>)
#   E2E_CHROMIUM_PATH  Chromium to launch instead of Playwright's own build
#
# Examples:
#   npm run e2e                          # build, preview, run every offline test
#   npm run e2e -- -m selfcheck          # boot check: server, WebGL2, first frame
#   E2E_TIER=tier2 npm run e2e           # one tier
#   npm run e2e -- -k lightbox -x        # any pytest selection
set -euo pipefail

# shellcheck source=tests/e2e/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
mkdir -p "$ART/screenshots"
rm -f "$ART/screenshots"/FAIL_*.png
e2e_python
e2e_serve

echo "[e2e] base url: $E2E_BASE_URL  offline=${E2E_OFFLINE:-1}"
cd "$E2E_DIR"
ARGS=()
[[ -n "${E2E_TIER:-}" ]] && ARGS+=(-m "$E2E_TIER")
set +e
"$PYTHON" -m pytest -c "$E2E_DIR/pytest.ini" --rootdir "$E2E_DIR" \
  --junitxml="$ART/junit.xml" "${ARGS[@]}" "$@"
STATUS=$?
set -e
echo "[e2e] summary: $ART/summary.json  screenshots: $ART/screenshots/"
exit $STATUS
