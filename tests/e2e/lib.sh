# Shared by run.sh (the browser tests) and drive.sh (npm run drive). Source it; do not run it.
#
#   e2e_python   set PYTHON to an interpreter with pytest and Playwright
#   e2e_serve    build into artifacts/dist and serve it; export E2E_BASE_URL
#
# Env: E2E_BASE_URL (use a running server), E2E_SKIP_BUILD=1 (reuse the last build), E2E_PORT.

E2E_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$E2E_DIR/../.." && pwd)"
ART="$E2E_DIR/artifacts"
PREVIEW_PID=""

# Use the current Python when it already has the test dependencies (CI installs them).
# Otherwise keep a private virtualenv next to the suite, rebuilt when requirements change.
e2e_python() {
  PYTHON=python3
  if "$PYTHON" -c 'import playwright, pytest' 2>/dev/null; then return; fi
  local venv="$E2E_DIR/.venv" want
  want="$(python3 -c 'import hashlib, sys; print(hashlib.sha256(open(sys.argv[1], "rb").read()).hexdigest())' "$E2E_DIR/requirements.txt")"
  if [[ ! -x "$venv/bin/python" || "$(cat "$venv/.requirements.sha256" 2>/dev/null)" != "$want" ]]; then
    echo "[e2e] installing Python test dependencies into $venv"
    python3 -m venv "$venv"
    "$venv/bin/python" -m pip install --quiet --disable-pip-version-check -r "$E2E_DIR/requirements.txt"
    echo "$want" > "$venv/.requirements.sha256"
  fi
  PYTHON="$venv/bin/python"
}

e2e_stop_preview() {
  if [[ -n "$PREVIEW_PID" ]]; then
    # preview runs in its own session/process group: kill the whole group (npm -> sh -> vite)
    kill -TERM -- "-$PREVIEW_PID" 2>/dev/null || kill "$PREVIEW_PID" 2>/dev/null || true
    for _ in $(seq 1 15); do
      kill -0 "$PREVIEW_PID" 2>/dev/null || break
      sleep 0.1
    done
    kill -KILL -- "-$PREVIEW_PID" 2>/dev/null || kill -9 "$PREVIEW_PID" 2>/dev/null || true
    wait "$PREVIEW_PID" 2>/dev/null || true
    PREVIEW_PID=""
  fi
}

# Build (unless E2E_SKIP_BUILD=1 finds a build) and serve with `vite preview` until the shell exits.
# Does nothing when E2E_BASE_URL is already set.
e2e_serve() {
  [[ -n "${E2E_BASE_URL:-}" ]] && return
  trap e2e_stop_preview EXIT INT TERM
  mkdir -p "$ART"
  cd "$ROOT"
  # Private outDir so we never clobber the shared dist/ of concurrent workers.
  local out="$ART/dist" new="$ART/dist.new" port
  if [[ "${E2E_SKIP_BUILD:-0}" != "1" || ! -f "$out/index.html" ]]; then
    echo "[e2e] npm run build -> $out"
    rm -rf "$new"
    if npm run build -- --outDir "$new" --emptyOutDir > "$ART/build.log" 2>&1; then
      rm -rf "$out" && mv "$new" "$out"
    else
      tail -25 "$ART/build.log"
      rm -rf "$new"
      echo "[e2e] ERROR: fresh npm run build failed"
      exit 2
    fi
  fi
  port="${E2E_PORT:-$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1]);s.close()')}"
  echo "[e2e] npm run preview on 127.0.0.1:$port"
  # --bypass-lock: other workers may run their own preview of this project concurrently.
  setsid npm run preview -- --outDir "$out" --host 127.0.0.1 --port "$port" --strictPort --bypass-lock > "$ART/preview.log" 2>&1 &
  PREVIEW_PID=$!
  export E2E_BASE_URL="http://127.0.0.1:$port"
  for _ in $(seq 1 60); do
    if curl -sf -o /dev/null "$E2E_BASE_URL/"; then break; fi
    if ! kill -0 "$PREVIEW_PID" 2>/dev/null; then cat "$ART/preview.log"; echo "[e2e] preview died"; exit 2; fi
    sleep 0.5
  done
  curl -sf -o /dev/null "$E2E_BASE_URL/" || { cat "$ART/preview.log"; echo "[e2e] preview not reachable"; exit 2; }
}
