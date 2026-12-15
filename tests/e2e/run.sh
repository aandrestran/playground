#!/usr/bin/env bash
# TERRA opaque-box E2E runner.
#
#   tests/e2e/run.sh [pytest args...]
#
# Env:
#   E2E_BASE_URL   use an already-running server (skips build + preview)
#   E2E_SKIP_BUILD=1  reuse the last build in tests/e2e/artifacts/dist
#   E2E_PORT       preview port (default: random free port)
#   E2E_STRICT=1   strict verification (default: 1; set 0 to allow pending xfails)
#   E2E_OFFLINE=1  deselect live-provider checks and block browser requests for remote data
#   E2E_TIER       selfcheck|tier1|tier2|tier3|tier4 (shortcut for -m <tier>)
#
# Examples:
#   tests/e2e/run.sh                     # build, preview, run all tiers (strict)
#   E2E_TIER=tier2 tests/e2e/run.sh      # one tier
#   tests/e2e/run.sh -k lightbox -x      # any pytest selection
set -euo pipefail

export E2E_STRICT="${E2E_STRICT:-1}"

E2E_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$E2E_DIR/../.." && pwd)"
ART="$E2E_DIR/artifacts"
mkdir -p "$ART/screenshots"
rm -f "$ART/screenshots"/FAIL_*.png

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

echo "[e2e] base url: $E2E_BASE_URL  strict=$E2E_STRICT"
cd "$E2E_DIR"
ARGS=()
[[ -n "${E2E_TIER:-}" ]] && ARGS+=(-m "$E2E_TIER")
set +e
python3 -m pytest -c "$E2E_DIR/pytest.ini" --rootdir "$E2E_DIR" \
  --junitxml="$ART/junit.xml" "${ARGS[@]}" "$@"
STATUS=$?
set -e
echo "[e2e] summary: $ART/summary.json  screenshots: $ART/screenshots/"
exit $STATUS
