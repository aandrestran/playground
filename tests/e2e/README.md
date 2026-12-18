# TERRA browser tests

Python Playwright + pytest suite that drives the built app (`vite preview`) the way a person or
client would: through the DOM (ids, roles and `data-testid` attributes) and the public HTTP API.
It is not part of `npm run check`, which stays fast.

## Run

```bash
npm run e2e                            # build → preview on a free port → every offline test
npm run e2e -- -m selfcheck            # boot check: server, WebGL2, first frame (~15 s)
E2E_TIER=tier2 npm run e2e             # a single tier (selfcheck|tier1|tier2|tier3|tier4)
npm run e2e -- -k lightbox -x          # any pytest args are passed through
E2E_OFFLINE=0 npm run e2e              # also run tests that contact live providers
E2E_BASE_URL=http://127.0.0.1:4173 npm run e2e   # reuse a running server, skip build
```

The runner needs `python3`, Node/npm, `setsid` and `flock` (Linux), and a Chromium for Playwright:

- If `python3` lacks a package in `requirements.txt` at its pinned version, the runner installs them
  into `tests/e2e/.venv`, and rebuilds that whenever it lacks one too. To run other Python with
  these packages, use `tests/e2e/python.sh`, which picks the same interpreter.
- If Playwright's own Chromium build is missing, the suite launches the newest Chromium already
  installed for any Playwright release (under `PLAYWRIGHT_BROWSERS_PATH`, `~/.cache/ms-playwright`
  or `~/Library/Caches/ms-playwright`). Set `E2E_CHROMIUM_PATH` to choose one, or install the
  matching build with `tests/e2e/python.sh -m playwright install --only-shell chromium`.

Chromium is launched with `--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist`
for WebGL2. The runner stops if the build fails. Each run (`npm run e2e`, `npm run drive`)
builds into and serves its own folder under `tests/e2e/artifacts/runs/`, deleted when it ends, so
runs in one checkout never change each other's files; builds take turns. The newest build is
kept in `tests/e2e/artifacts/dist/` for `E2E_SKIP_BUILD=1`.

## Recorded provider answers

Offline runs, the default and what CI runs, abort every request that leaves the app's own server.
The `/api/` routes still run: `npm run dev` and `vite preview` serve each file in `api/` the way
Vercel does (`scripts/localApi.ts`), and offline those routes get their provider answers from
`tests/fixtures/providers/`. A provider URL with no recording fails like an unreachable host, so the
app shows that value as unavailable. A failing test lists those URLs under "provider answers with no
recording", and `npm run drive` lists them under `missing_recordings` in `state.json`.

To record, run the same steps online with recording on. Each command starts its own recording server,
which saves every provider answer and replaces any earlier recording of the same URL; `npm run drive`
lists the files it saved. Commit them:

```bash
TERRA_PROVIDERS=record E2E_OFFLINE=0 npm run e2e -- -k TestRecordedPlaceFlow
npm run drive -- --record --act "focusLocation tokyo" --shot
```

The live event and aurora feeds are never recorded, so offline they read as unavailable; a test that
needs feed data supplies it with `page.route`.

## Drive the app

`npm run drive` builds and serves the app like `npm run e2e`, opens it with `?debug` (and with a
share link, given `--link`), and runs each step through `window.__terra` (`src/debug/terraDebug.ts`)
the way the HUD does. After loading and after each step it waits for the camera to settle, then
checks the selection rules (`src/engine/selectionRules.ts`), that the camera stays outside the
planet, and that the layer switches show what the globe draws. It exits 1 when a rule breaks, part
of a share link is not shown, the camera never settles, the page throws or an `/api/` route fails,
and 2 when it cannot run or the app ignores `--link`.

```bash
npm run drive -- --help                        # every action, recipe and option
npm run drive -- --recipe satellites --video   # a feature's steps from features.json
npm run drive -- --device "iPhone SE" --act "focusLocation paris" --shot
npm run drive -- --url http://127.0.0.1:4173 --recipe places   # an app you already serve
npm run drive -- --link "<a bug report's view link>" --device phone --wait 10 --shot --video   # what the report shows
```

A bug report (`.github/ISSUE_TEMPLATE/bug.yml`) asks for the view link and the device, which
`--link` and `--device` take as they are.

Each run writes `state.json` (every rule checked; after each step the state, the broken rules and
the open card's text; and any provider URL with no recording), `console.log` (with the requests
blocked offline), `step-NN.png` with `--shot` and `video.webm` with `--video` to
`artifacts/drive/<recipe or time>/`.
`test_features.py` runs every recipe in `features.json`, writing to `artifacts/recipes/<feature>/`.

## Rendering benchmark

Start `npm run preview` after a production build. Use the same computer, browser version
and preview port for both revisions. Set `E2E_BASE_URL` if the port differs from 4173.

```bash
tests/e2e/python.sh tests/e2e/benchmark.py --runs 3
tests/e2e/python.sh tests/e2e/benchmark.py --runs 3 --browser webkit
```

Each sample uses a fresh context, a fixed sun position, bundled textures, and blocked
live feeds. The script reports the time to submit the first frame, encoded texture
bytes, and median draw calls and frame interval over the last ten of 36 frames.
`map_allocations` counts WebGL2 `texStorage2D` requests for mipmapped 2:1 RGBA8 maps.
`map_storage_bytes` sums the requested bytes for every allocated mip level. It
excludes other textures, render targets and driver overhead. GPU completion, physical
display latency and actual memory use require measurements on the device. Chromium
uses SwiftShader. The WebKit run needs `tests/e2e/python.sh -m playwright install webkit`
and the platform libraries for WebKit.

| Env var | Meaning |
|---|---|
| `E2E_OFFLINE` | `1` (default): omit tests marked `live`, abort requests that leave the app's server, and answer `/api/` routes' providers from `tests/fixtures/providers/`. `0`: include them, all live |
| `TERRA_PROVIDERS` | for the server: `record` saves every provider answer the `/api/` routes get into `tests/fixtures/providers/`; `replay` answers every request from there; `live` (default) |
| `E2E_BASE_URL` | test an already running server (no build/preview) |
| `E2E_SKIP_BUILD=1` | reuse the newest build, kept in `artifacts/dist/` |
| `E2E_TYPECHECK=0` | build with `vite build` alone, without the type check. `npm run prove-fix` sets it for the code before a fix, which need not type-check against the fix's tests |
| `E2E_PORT` | fixed preview port (default: random free port) |
| `E2E_TIER` | run one tier (pytest `-m`) |
| `E2E_CHROMIUM_PATH` | Chromium executable to launch instead of Playwright's own build |
| `E2E_NET_TIMEOUT_MS` | wait budget for network-backed UI (default 20000) |
| `E2E_APP_READY_TIMEOUT_MS` | loading-curtain wait (default 90000) |

## Tiers

| Marker | File | Covers |
|---|---|---|
| `selfcheck` | `test_selfcheck.py` | overlap math, image-URL policy, server reachable, WebGL2, app boots with non-blank globe |
| `tier1` | `test_tier1_features.py`, `test_debug_hook.py`, `test_features.py`, `test_drive.py`, `test_share_link.py`, `test_prove_fix.py` | every `features.json` recipe through `npm run drive` with no broken rule; `npm run drive`'s own exit status and evidence; `npm run prove-fix`'s verdicts on scratch repositories; a share link shows a fresh page what was shared; the `?debug` hook; per HUD area: idle chrome, search capsule, action pill + Views/Tools popovers, drawer tabs + Advanced accordion, time pill + popover, inspector + hero image/fallback + gallery, lightbox Esc/←/→, measure banner, zen mode |
| `tier2` | `test_tier2_responsive.py` | zero pairwise HUD overlap + viewport containment at 1440×900, 1280×800, 1024×768, 390×844, 375×667 in idle / Views / Tools / Time / Drawer / Search / Inspector states; no idle `.altitude-chip`; no horizontal scroll; mobile touch targets ≥32px; no hover highlight on phones |
| `tier3` | `test_tier3_cross.py`, `test_explore.py` | popover/drawer mutual exclusion (+ search), Escape cascade (lightbox → zen → search → overlay → measure → selection), canvas click dismissal, drawer↔inspector exclusion ≤1024px, °C/°F persistence, nearby-place switching; saved places, guided journeys and optional geographic layers against bundled data |
| `tier4` | `test_tier4_workloads.py` | live workloads "Tokyo", "Paris", "Everest", "São Paulo"/"Sao Paulo", "35.68, 139.65" → results with thumbnails → inspector with photo/summary/facts/local time/weather; journeys; per-viewport visual screenshots; `/api/place-search`, `/api/place-details`, `/api/weather` contract checks (schema, 400, 308, 405, image-host/width allowlist) |

Every selector, image load (`complete && naturalWidth > 0`), overlap invariant and HTTP API
check is asserted directly; a missing selector fails the test. HUD overlap checks exempt pairs
where one element contains the other in the DOM (anchored popovers and dropdowns rendered inside
their capsule/pill).

## Output

Everything goes to `tests/e2e/artifacts/` (gitignored):
- `summary.json` — per-tier counts (`passed/failed/error/xfail(pending)/xpass/skipped`) + failure list
- `junit.xml`; `build.log` and `preview.log` from the last run to end
- `screenshots/*.png` — state screenshots (`t1_*`, `t2_<state>_<viewport>`, `t4_*`) and `FAIL_*` on failure
- `drive/<recipe or time>/` and `recipes/<feature>/` — what `npm run drive` and `test_features.py` saw:
  `state.json`, `console.log`, screenshots
- `dist/` — the newest build; `runs/` — the folder each running `npm run e2e` or `npm run drive` serves

The terminal also prints a "TERRA E2E per-tier summary" table.
