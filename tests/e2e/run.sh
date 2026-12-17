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

E2E_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$E2E_DIR/../.." && pwd)"
ART="$E2E_DIR/artifacts"
mkdir -p "$ART/screenshots"
rm -f "$ART/screenshots"/FAIL_*.png

# Use the current Python when it already has the test dependencies (CI installs them).
# Otherwise keep a private virtualenv next to the suite, rebuilt when requirements change.
PYTHON=python3
if ! "$PYTHON" -c 'import playwright, pytest' 2>/dev/null; then
  VENV="$E2E_DIR/.venv"
  WANT="$(python3 -c 'import hashlib, sys; print(hashlib.sha256(open(sys.argv[1], "rb").read()).hexdigest())' "$E2E_DIR/requirements.txt")"
  if [[ ! -x "$VENV/bin/python" || "$(cat "$VENV/.requirements.sha256" 2>/dev/null)" != "$WANT" ]]; then
    echo "[e2e] installing Python test dependencies into $VENV"
    python3 -m venv "$VENV"
    "$VENV/bin/python" -m pip install --quiet --disable-pip-version-check -r "$E2E_DIR/requirements.txt"
    echo "$WANT" > "$VENV/.requirements.sha256"
  fi
  PYTHON="$VENV/bin/python"
fi

PREVIEW_PID=""
cleanup() {
  if [[ -n "$PREVIEW_PID" ]]; then
    # preview runs in its own session/process group: kill the whole group (npm -> sh -> vite)
    kill -TERM -- "-$PREVIEW_PID" 2>/dev/null || kill "$PREVIEW_PID" 2>/dev/null || true
    for _ in $(seq 1 15); do
      kill -0 "$PREVIEW_PID" 2>/dev/null || break
      sleep 0.1
    done
    kill -KILL -- "-$PREVIEW_PID" 2>/dev/null || kill -9 "$PREVIEW_PID" 2>/dev/null || true
    wait "$PREVIEW_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

if [[ -z "${E2E_BASE_URL:-}" ]]; then
  cd "$ROOT"
  # Private outDir so we never clobber the shared dist/ of concurrent workers.
  OUT="$ART/dist"
  NEW="$ART/dist.new"
  if [[ "${E2E_SKIP_BUILD:-0}" != "1" || ! -f "$OUT/index.html" ]]; then
    echo "[e2e] npm run build -> $OUT"
    rm -rf "$NEW"
    if npm run build -- --outDir "$NEW" --emptyOutDir > "$ART/build.log" 2>&1; then
      rm -rf "$OUT" && mv "$NEW" "$OUT"
    else
      tail -25 "$ART/build.log"
      rm -rf "$NEW"
      echo "[e2e] ERROR: fresh npm run build failed"
      exit 2
    fi
  fi
  PORT="${E2E_PORT:-$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1]);s.close()')}"
  echo "[e2e] npm run preview on 127.0.0.1:$PORT"
  # --bypass-lock: other workers may run their own preview of this project concurrently.
  setsid npm run preview -- --outDir "$OUT" --host 127.0.0.1 --port "$PORT" --strictPort --bypass-lock > "$ART/preview.log" 2>&1 &
  PREVIEW_PID=$!
  export E2E_BASE_URL="http://127.0.0.1:$PORT"
  for _ in $(seq 1 60); do
    if curl -sf -o /dev/null "$E2E_BASE_URL/"; then break; fi
    if ! kill -0 "$PREVIEW_PID" 2>/dev/null; then cat "$ART/preview.log"; echo "[e2e] preview died"; exit 2; fi
    sleep 0.5
  done
  curl -sf -o /dev/null "$E2E_BASE_URL/" || { cat "$ART/preview.log"; echo "[e2e] preview not reachable"; exit 2; }
fi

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
