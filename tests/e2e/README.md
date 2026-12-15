# TERRA opaque-box E2E suite (E2E-01)

Python Playwright + pytest suite that drives the built app (`vite preview`) purely through the
**Canonical DOM Selector Contract** (`PROJECT.md` §3) and the public HTTP API contracts (§2).
It is intentionally **not** part of `npm run test` (Vitest stays fast/green).

## Run

```bash
tests/e2e/run.sh                       # npm run build → npm run preview (free port) → all tiers
E2E_TIER=tier2 tests/e2e/run.sh        # a single tier (selfcheck|tier1|tier2|tier3|tier4)
tests/e2e/run.sh -k lightbox -x        # any pytest args are passed through
E2E_BASE_URL=http://127.0.0.1:4173 tests/e2e/run.sh   # reuse a running server, skip build
E2E_STRICT=1 tests/e2e/run.sh          # final QA gate: "pending" UI counts as failure
```

Requirements: `python3`, `pytest`, `playwright` (Python) with Chromium, Node/npm, and outbound
network for live workloads (Wikipedia/Wikimedia, Open-Meteo). Chromium is launched with
`--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist` for WebGL2.

If `npm run build` fails (e.g. type errors from concurrent work), the runner retries with
`npx vite build` and finally falls back to the last good build, printing a warning. Builds go to
`tests/e2e/artifacts/dist/` (never the shared `dist/`).

| Env var | Meaning |
|---|---|
| `E2E_BASE_URL` | test an already running server (no build/preview) |
| `E2E_SKIP_BUILD=1` | reuse last build in `artifacts/dist/` |
| `E2E_PORT` | fixed preview port (default: random free port) |
| `E2E_STRICT=1` | missing contract selectors fail instead of xfail |
| `E2E_TIER` | run one tier (pytest `-m`) |
| `E2E_NET_TIMEOUT_MS` | wait budget for network-backed UI (default 20000) |
| `E2E_APP_READY_TIMEOUT_MS` | loading-curtain wait (default 90000) |

## Tiers

| Marker | File | Covers |
|---|---|---|
| `selfcheck` | `test_selfcheck.py` | overlap math, image-URL policy, server reachable, WebGL2, app boots with non-blank globe |
| `tier1` | `test_tier1_features.py` | per contract area: idle chrome, search capsule, action pill + Views/Tools popovers, drawer tabs + Advanced accordion, time pill + popover, inspector + hero image/fallback + gallery, lightbox Esc/←/→, measure banner, zen mode |
| `tier2` | `test_tier2_responsive.py` | zero pairwise HUD overlap + viewport containment at 1440×900, 1280×800, 1024×768, 390×844, 375×667 in idle / Views / Tools / Time / Drawer / Search / Inspector states; no idle `.altitude-chip`; no horizontal scroll; mobile touch targets ≥32px |
| `tier3` | `test_tier3_cross.py` | popover/drawer mutual exclusion (+ search), Escape cascade (lightbox → zen → search → overlay → measure → selection), canvas click dismissal, drawer↔inspector exclusion ≤1024px, °C/°F persistence, nearby-place switching |
| `tier4` | `test_tier4_workloads.py` | live workloads "Tokyo", "Paris", "Everest", "São Paulo"/"Sao Paulo", "35.68, 139.65" → results with thumbnails → inspector with photo/summary/facts/local time/weather; journeys; per-viewport visual screenshots; `/api/place-search`, `/api/place-details`, `/api/weather` contract checks (schema, 400, 308, 405, image-host/width allowlist) |

## Strict verification (M4 QA)

All M1, M2, and M3 features are implemented, so `tests/e2e/run.sh` runs in **strict mode by default**
(`E2E_STRICT=1`), requires a fresh passing `npm run build`, and has no expected-pending `xfail` gates.
Every contract selector, image load (`complete && naturalWidth > 0`), overlap invariant, and HTTP API
contract is asserted directly.

HUD overlap checks exempt pairs where one element contains the other in the DOM (anchored popovers
and dropdowns rendered inside their capsule/pill).

## Output

Everything goes to `tests/e2e/artifacts/` (gitignored):
- `summary.json` — per-tier counts (`passed/failed/error/xfail(pending)/xpass/skipped`) + failure list
- `junit.xml`, `build.log`, `preview.log`
- `screenshots/*.png` — state screenshots (`t1_*`, `t2_<state>_<viewport>`, `t4_*`) and `FAIL_*` on failure

The terminal also prints a "TERRA E2E per-tier summary" table.
