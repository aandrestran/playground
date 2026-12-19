"""Pytest fixtures + per-tier summary for the TERRA E2E suite."""
from __future__ import annotations

import json
import time
from collections import defaultdict

import pytest
from playwright.sync_api import sync_playwright

import helpers as H

TIERS = ("selfcheck", "tier1", "tier2", "tier3", "tier4")
_TIER_ORDER = {t: i for i, t in enumerate(TIERS)}
_VP_ORDER = {k: i for i, k in enumerate(H.VIEWPORTS)}
OFFLINE = H.OFFLINE


def pytest_configure(config):
    for t in TIERS:
        config.addinivalue_line("markers", f"{t}: TERRA E2E {t}")


def _viewport_sort_key(item) -> tuple[int, int]:
    """Keep tests ordered by tier, and group same-viewport tests within each tier.

    Grouping by viewport avoids rebuilding SwiftShader WebGL2 contexts repeatedly
    across parametrized responsive tests while preserving full tier ordering.
    """
    tier = _tier_of(item)
    tier_idx = _TIER_ORDER.get(tier, len(TIERS))
    cs = getattr(item, "callspec", None)
    if cs and "name" in cs.params and cs.params["name"] in _VP_ORDER:
        return (tier_idx, _VP_ORDER[cs.params["name"]])
    if "mobile" in item.name:
        return (tier_idx, _VP_ORDER["390x844"])
    if "page" in getattr(item, "fixturenames", ()) or "make_page" in getattr(item, "fixturenames", ()):
        return (tier_idx, _VP_ORDER["1440x900"])
    return (tier_idx, len(_VP_ORDER))


def pytest_collection_modifyitems(config, items):
    if OFFLINE:
        live = [item for item in items if item.get_closest_marker("live")]
        config.hook.pytest_deselected(items=live)
        items[:] = [item for item in items if not item.get_closest_marker("live")]
    items.sort(key=_viewport_sort_key)


# Browser & single-active-context pool -----------------------------------------
@pytest.fixture(scope="session")
def pw():
    with sync_playwright() as p:
        yield p


@pytest.fixture(scope="session")
def browser(pw):
    b = H.launch_chromium(pw.chromium)
    yield b
    b.close()


class _PagePool:
    """Keeps at most ONE active WebGL2 browser context alive at a time.

    SwiftShader WebGL2 renders on CPU; running two contexts concurrently causes
    ~10x slowdown. Reusing the active context for consecutive same-viewport tests
    with a strict `reset_to_idle` check keeps the suite fast and deterministic.
    """

    def __init__(self, browser):
        self.browser = browser
        self.key: tuple[int, int, bool] | None = None
        self.ctx = None
        self.page = None
        self.dirty = False

    def close(self):
        if self.ctx is not None:
            try:
                self.ctx.close()
            except Exception:
                pass
        self.ctx = None
        self.page = None
        self.key = None
        self.dirty = False

    def _new_context_page(self, width: int, height: int, mobile: bool):
        ctx = self.browser.new_context(
            viewport={"width": width, "height": height},
            device_scale_factor=1,
            is_mobile=mobile,
            has_touch=mobile,
            timezone_id="UTC",
            locale="en-US",
        )
        if OFFLINE:
            ctx.route("**/*", H.offline_route())
        page = ctx.new_page()
        page.set_default_timeout(10000)
        page.console_errors = []
        page.page_errors = []
        page.missing_recordings = H.track_missing_recordings(page)
        page.on("console", lambda m: m.type == "error" and page.console_errors.append(m.text))
        page.on("pageerror", lambda e: page.page_errors.append(str(e)))
        return ctx, page

    def acquire(self, width=1440, height=900, mobile=False, load=True, path="/", fresh=False):
        want_key = (width, height, bool(mobile))

        # Non-default loads (about:blank, custom paths) get a clean isolated context.
        if not load or path != "/":
            self.close()
            ctx, page = self._new_context_page(width, height, mobile)
            if load:
                H.open_app(page, path)
            return ctx, page, False  # not pooled; caller closes

        # Reuse active pooled page if viewport matches and clean idle reset succeeds.
        if self.page is not None and self.key == want_key and not fresh and not self.dirty:
            if not self.page.page_errors and H.reset_to_idle(self.page):
                self.page.console_errors.clear()
                self.page.page_errors.clear()
                self.page.missing_recordings.clear()
                return self.ctx, self.page, True

        # Close previous WebGL2 context first to avoid SwiftShader CPU contention during boot.
        self.close()
        ctx, page = self._new_context_page(width, height, mobile)
        H.open_app(page, "/")
        self.ctx = ctx
        self.page = page
        self.key = want_key
        self.dirty = False
        return ctx, page, True


@pytest.fixture(scope="session")
def _pool(browser):
    pool = _PagePool(browser)
    yield pool
    pool.close()


@pytest.fixture
def make_page(_pool, request):
    """Factory: make_page(width, height, mobile=False, load=True, path='/', fresh=False) -> Page.

    Each page records console errors in `page.console_errors`, uncaught exceptions
    in `page.page_errors` and provider URLs its /api/ calls had no recording for in
    `page.missing_recordings`. A failure saves a screenshot and reports those URLs.
    """
    extra_contexts = []
    pages = []
    request.node.terra_pages = pages
    used_pool = False

    def _make(width=1440, height=900, mobile=False, load=True, path="/", fresh=False):
        nonlocal used_pool
        ctx, page, pooled = _pool.acquire(
            width=width, height=height, mobile=mobile, load=load, path=path, fresh=fresh
        )
        if pooled:
            used_pool = True
        else:
            extra_contexts.append(ctx)
        pages.append(page)
        return page

    yield _make

    rep = getattr(request.node, "rep_call", None)
    if rep is not None and rep.failed:
        for i, p in enumerate(pages):
            if not p.is_closed():  # a test may close a page it is done with
                H.shot(p, f"FAIL_{request.node.name}_{i}")
        if used_pool:
            _pool.dirty = True
    elif used_pool and any(getattr(p, "page_errors", None) for p in pages):
        _pool.dirty = True

    for c in extra_contexts:
        try:
            c.close()
        except Exception:
            pass


@pytest.fixture
def page(make_page):
    """Desktop 1440×900 page with the app loaded."""
    return make_page(1440, 900)


@pytest.fixture(scope="session")
def api(pw):
    ctx = pw.request.new_context(base_url=H.BASE_URL, timeout=H.NET_TIMEOUT_MS * 2)
    yield ctx
    ctx.dispose()


# Reporting --------------------------------------------------------------------
_results = defaultdict(lambda: defaultdict(int))
_failures = defaultdict(list)


def _tier_of(item) -> str:
    for t in TIERS:
        if item.get_closest_marker(t):
            return t
    return "untiered"


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_makereport(item, call):
    outcome = yield
    rep = outcome.get_result()
    setattr(item, f"rep_{rep.when}", rep)
    if rep.when == "call" and rep.failed:
        missing: dict[str, set[str]] = {}
        for page in getattr(item, "terra_pages", []):
            for api_url, urls in getattr(page, "missing_recordings", {}).items():
                missing.setdefault(api_url, set()).update(urls)
        rerun = f"TERRA_PROVIDERS=record E2E_OFFLINE=0 npm run e2e -- -k '{getattr(item, 'originalname', item.name)}'"
        report = H.missing_recordings_report(missing, rerun)
        if report:
            rep.sections.append(("provider answers with no recording", report))
    tier = _tier_of(item)
    if rep.when == "call" or (rep.when == "setup" and not rep.passed):
        if hasattr(rep, "wasxfail"):
            key = "xfail(pending)" if rep.skipped else "xpass"
        elif rep.passed:
            key = "passed"
        elif rep.skipped:
            key = "skipped"
        else:
            key = "failed" if rep.when == "call" else "error"
        _results[tier][key] += 1
        if key in ("failed", "error"):
            lines = [l.strip() for l in str(rep.longrepr).splitlines() if l.strip().startswith("E ")]
            err = " | ".join(lines[:3]) if lines else str(rep.longrepr).strip().splitlines()[-1:]
            _failures[tier].append({"test": item.nodeid, "error": str(err)[:400]})


def pytest_terminal_summary(terminalreporter):
    cols = ["passed", "failed", "error", "xfail(pending)", "xpass", "skipped"]
    tr = terminalreporter
    tr.section("TERRA E2E per-tier summary")
    tr.write_line(f"{'tier':<10}" + "".join(f"{c:>16}" for c in cols))
    for t in list(TIERS) + ["untiered"]:
        if t in _results:
            tr.write_line(f"{t:<10}" + "".join(f"{_results[t].get(c, 0):>16}" for c in cols))
    H.ARTIFACTS.mkdir(parents=True, exist_ok=True)
    (H.ARTIFACTS / "summary.json").write_text(
        json.dumps(
            {
                "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "baseUrl": H.BASE_URL,
                "tiers": {t: dict(v) for t, v in _results.items()},
                "failures": _failures,
            },
            indent=2,
        )
    )
