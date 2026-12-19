#!/usr/bin/env bash
# npm run drive -- [options]: build and serve the app, then drive it in Chromium (tests/e2e/drive.py).
#   npm run drive -- --help
set -euo pipefail

DRIVE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/drive.py"
for arg in "$@"; do
  case "$arg" in
    # Help and lists need neither a browser nor a build.
    -h | --help | --features | --actions) exec python3 "$DRIVE" "$@" ;;
  esac
done

# shellcheck source=tests/e2e/lib.sh
source "$(dirname "$DRIVE")/lib.sh"
e2e_python
# A misspelled action, recipe or device fails here (exit 2), before the build.
"$PYTHON" "$DRIVE" --check "$@"
[[ " $* " == *" --check "* ]] && exit 0
for arg in "$@"; do
  case "$arg" in
    --url | --url=*)
      if [[ " $* " == *" --record "* ]]; then
        echo "drive: --record saves what the server drive starts receives; leave out --url" >&2
        exit 2
      fi
      exec "$PYTHON" "$DRIVE" "$@" ;;
  esac
done
# The server saves each provider answer its /api/ routes get (scripts/localApi.ts).
[[ " $* " == *" --record "* ]] && export TERRA_PROVIDERS=record
e2e_serve
"$PYTHON" "$DRIVE" --url "$E2E_BASE_URL" "$@"
