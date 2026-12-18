"""Shared helpers for the TERRA browser tests.

Tests reach the app the way a person or client would: through its DOM (ids,
roles and data-testid attributes) and its public HTTP API.
"""
from __future__ import annotations

import io
import os
import pathlib
import re
import shlex
import sys
from typing import Iterable, Optional

import pytest
from PIL import Image, ImageStat
from playwright.sync_api import Error as PlaywrightError, Locator, Page, TimeoutError as PWTimeout

E2E_DIR = pathlib.Path(__file__).resolve().parent
ARTIFACTS = E2E_DIR / "artifacts"
SCREENSHOTS = ARTIFACTS / "screenshots"

BASE_URL = os.environ.get("E2E_BASE_URL", "http://127.0.0.1:4173").rstrip("/")
# Offline by default: deterministic, and the same checks CI runs. E2E_OFFLINE=0 adds live providers.
OFFLINE = os.environ.get("E2E_OFFLINE", "1") != "0"
APP_READY_TIMEOUT_MS = int(os.environ.get("E2E_APP_READY_TIMEOUT_MS", "90000"))
NET_TIMEOUT_MS = int(os.environ.get("E2E_NET_TIMEOUT_MS", "20000"))

LAUNCH_ARGS = [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--ignore-gpu-blocklist",
    "--enable-webgl",
]


def _installed_chromium_builds() -> list[pathlib.Path]:
    """Chromium builds installed for any Playwright release, headless shells and newest first."""
    roots = [pathlib.Path.home() / ".cache" / "ms-playwright", pathlib.Path.home() / "Library" / "Caches" / "ms-playwright"]
    shared = os.environ.get("PLAYWRIGHT_BROWSERS_PATH")
    if shared and shared != "0":
        roots.insert(0, pathlib.Path(shared))
    patterns = {
        "chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell": 1,
        "chromium-*/chrome-linux64/chrome": 0,
        "chromium-*/chrome-linux/chrome": 0,
    }
    found = []
    for root in roots:
        for pattern, is_shell in patterns.items():
            for exe in root.glob(pattern):
                revision = exe.parent.parent.name.rsplit("-", 1)[-1]
                if exe.is_file() and revision.isdigit():
                    found.append((int(revision), is_shell, exe))
    return [exe for _, _, exe in sorted(found, reverse=True)]


def launch_chromium(browser_type, **kwargs):
    """Launch Chromium with SwiftShader WebGL2.

    Agent containers often ship a Chromium built for another Playwright release.
    Use E2E_CHROMIUM_PATH when set. If Playwright's own build is missing, fall back
    to the newest installed build instead of failing.
    """
    kwargs.setdefault("args", LAUNCH_ARGS)
    explicit = os.environ.get("E2E_CHROMIUM_PATH")
    if explicit:
        return browser_type.launch(executable_path=explicit, **kwargs)
    try:
        return browser_type.launch(**kwargs)
    except PlaywrightError as exc:
        if "Executable doesn't exist" not in str(exc):
            raise
        builds = _installed_chromium_builds()
        if not builds:
            raise RuntimeError(
                f"No Chromium found for Playwright. Run `{shlex.quote(sys.executable)} -m playwright install "
                "--only-shell chromium` or set E2E_CHROMIUM_PATH."
            ) from exc
        print(f"[e2e] Playwright's own Chromium is not installed; using {builds[0]}", file=sys.stderr)
        return browser_type.launch(executable_path=str(builds[0]), **kwargs)

VIEWPORTS = {
    "1440x900": (1440, 900),
    "1280x800": (1280, 800),
    "1024x768": (1024, 768),
    "390x844": (390, 844),
    "375x667": (375, 667),
}

WIKIMEDIA_WIDTHS = {20, 40, 60, 120, 250, 330, 500, 960, 1280, 1920, 3840}
IMAGE_HOSTS = {"thumb.wikimedia.org", "upload.wikimedia.org", "flagcdn.com"}

# Contract selectors -----------------------------------------------------------
SEARCH_CAPSULE = ".search-capsule"
SEARCH_INPUT = "#global-search-input"
SEARCH_LIST = "#search-results-list"
SEARCH_ITEM = '[data-testid="search-result-item"]'
SEARCH_EMPTY = '[data-testid="search-empty-state"]'
ACTION_PILL = ".hud-action-pill"
TIME_PILL = ".time-pill"
INSPECTOR = "#inspector-card"
DRAWER = "#control-drawer"
LIGHTBOX = '[data-testid="photo-lightbox"]'
PRESETS = [
    "#preset-orbital",
    "#preset-terminator",
    "#preset-iss",
    "#preset-aurora",
    "#preset-himalayas",
    "#preset-earth-moon",
]
TOOLS = ["#measure-tool-btn", "#share-view-btn", "#snapshot-btn", "#zen-mode-btn"]
SPEEDS = ["#speed-1", "#speed-60", "#speed-1000", "#speed-10000"]
# Core toggles visible by default in the Layers tab
CORE_LAYER_TOGGLES = [
    "#toggle-clouds",
    "#toggle-city-lights",
    "#toggle-auroras",
    "#toggle-terrain",
    "#toggle-country-borders",
    "#toggle-graticule",
    "#toggle-earthquakes",
    "#toggle-natural-events",
    "#toggle-satellites",
    "#toggle-landmarks",
    "#toggle-moon",
]
# 8 specialist controls collapsed inside #layers-advanced-toggle
ADVANCED_TOGGLES = [
    "#toggle-atmosphere",
    "#toggle-live-clouds",
    "#toggle-cloud-shadows",
    "#toggle-live-aurora",
    "#slider-displacement",
    "#toggle-wildfires",
    "#toggle-true-moon",
    "#toggle-ecliptic-tilt",
]
# HUD surfaces that must never geometrically overlap one another.
HUD_SURFACES = [
    SEARCH_CAPSULE,
    ACTION_PILL,
    TIME_PILL,
    DRAWER,
    INSPECTOR,
    "#views-popover",
    "#tools-popover",
    "#time-popover",
    SEARCH_LIST,
    "#measure-banner",
]


# Presence assertions ----------------------------------------------------------
def need(page: Page, selector: str, timeout: int = 5000, visible: bool = False) -> Locator:
    """Return the first locator for `selector`, failing strictly if absent."""
    loc = page.locator(selector).first
    try:
        loc.wait_for(state="visible" if visible else "attached", timeout=timeout)
    except PWTimeout:
        pytest.fail(f"missing contract selector: {selector}" + (" (visible)" if visible else ""))
    return loc


def need_all(page: Page, selectors: Iterable[str], timeout: int = 5000) -> None:
    sels = list(selectors)
    missing = [s for s in sels if page.locator(s).count() == 0]
    if missing:
        try:
            page.locator(missing[0]).first.wait_for(state="attached", timeout=timeout)
        except PWTimeout:
            pass
        missing = [s for s in sels if page.locator(s).count() == 0]
    if missing:
        pytest.fail(f"missing contract selector(s): {', '.join(missing)}")


def is_visible(page: Page, selector: str) -> bool:
    loc = page.locator(selector)
    return loc.count() > 0 and loc.first.is_visible()


def wait_visible(page: Page, selector: str, timeout: int = 4000) -> None:
    page.locator(selector).first.wait_for(state="visible", timeout=timeout)


def wait_hidden(page: Page, selector: str, timeout: int = 4000) -> None:
    """Hidden or detached."""
    page.locator(selector).first.wait_for(state="hidden", timeout=timeout)


def click(page: Page, selector: str, timeout: int = 5000) -> Locator:
    loc = need(page, selector, timeout=timeout, visible=True)
    loc.click()
    return loc


# App lifecycle ----------------------------------------------------------------
# Offline runs reach the app's own files and its /api/ routes. The local server runs those routes with
# provider answers recorded in tests/fixtures/providers/ (scripts/localApi.ts); anything else is aborted.
PROVIDERS_HEADER = "x-terra-providers"
MISSING_RECORDINGS_HEADER = "x-terra-missing-recordings"
RECORDINGS_HEADER = "x-terra-recordings"  # on an answer: the provider recordings it was made from, or saved
SERVER_ERROR_HEADER = "x-terra-error"  # on an answer the local server made itself: what failed
RECORDINGS = E2E_DIR.parent / "fixtures" / "providers"


def offline_route(base_url: str = BASE_URL):
    """A context route handler for offline runs. A test's own page routes take precedence over it."""

    def handle(route):
        request = route.request
        if not request.url.startswith(base_url + "/"):
            route.abort()
        elif "/api/" in request.url:
            route.continue_(headers={**request.headers, PROVIDERS_HEADER: "replay"})
        else:
            route.continue_()

    return handle


def track_missing_recordings(page: Page, base_url: str = BASE_URL) -> dict[str, set[str]]:
    """Collect, per /api/ request, the provider URLs its route had no recording for. Returns the live dict."""
    missing: dict[str, set[str]] = {}

    def on_response(response) -> None:
        urls = response.headers.get(MISSING_RECORDINGS_HEADER)
        if urls:
            missing.setdefault(response.url.removeprefix(base_url), set()).update(urls.split())

    page.on("response", on_response)
    return missing


def missing_recordings_report(missing: dict[str, set[str]], rerun: str) -> str:
    """Says which provider answers were missing and how to record them, or "" when none were."""
    if not missing:
        return ""
    lines = ["These /api/ requests found no recording for some provider URLs, so the app saw them as unavailable:"]
    for api_url, urls in sorted(missing.items()):
        lines.append(f"  {api_url}")
        lines += [f"    {url}" for url in sorted(urls)]
    lines += [
        "To record them, run this. It runs the same steps online and starts its own recording server, which also",
        "saves any URL a route asks for only once these answer. Then commit the new files in tests/fixtures/providers/:",
        f"  {rerun}",
    ]
    return "\n".join(lines)


def recording_used(answer, url_prefix: str) -> dict:
    """The provider recording an /api/ answer was made from (or saved, in record mode) whose URL starts with
    `url_prefix`. The server names them on the answer, so this is the file the route read, whatever else is
    recorded, and in record mode it is on disk before the answer arrives."""
    import json

    urls = [url for url in (answer.headers.get(RECORDINGS_HEADER) or "").split() if url.startswith(url_prefix)]
    assert len(urls) == 1, f"{answer.url} names {len(urls)} recordings starting with {url_prefix}: {urls}"
    for file in RECORDINGS.rglob("*.json"):
        recording = json.loads(file.read_text())
        if recording["url"] == urls[0]:
            return recording
    raise AssertionError(f"{answer.url} was made from a recording of {urls[0]}, which is not in {RECORDINGS}")


def open_app(page: Page, path: str = "/") -> None:
    page.goto(BASE_URL + path, wait_until="domcontentloaded", timeout=30000)
    page.locator("#terra-canvas-host").wait_for(state="attached", timeout=30000)
    # Curtain is either removed, hidden, or flagged ready (aria-hidden / .is-ready).
    page.wait_for_function(
        """() => {
            const c = document.querySelector('#loading-curtain');
            if (!c) return true;
            if (c.getAttribute('aria-hidden') === 'true' || c.classList.contains('is-ready')) return true;
            const s = getComputedStyle(c);
            return s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0;
        }""",
        timeout=APP_READY_TIMEOUT_MS,
    )
    page.wait_for_timeout(400)  # let curtain fade / first frame settle


def reset_to_idle(page: Page) -> bool:
    """Return a loaded app page cleanly to idle state without a full WebGL reboot.

    Returns True if the page reached a clean idle state, False if a full reload is needed.
    """
    try:
        # Clear persisted search recents so tests don't see prior queries
        page.evaluate("() => { try { window.localStorage.clear(); } catch {} }")

        # 1. Close PhotoLightbox if open
        if is_visible(page, LIGHTBOX):
            page.keyboard.press("Escape")
            wait_hidden(page, LIGHTBOX, timeout=2000)

        # 2. Exit Zen mode if active
        if is_visible(page, "#exit-zen-btn"):
            page.locator("#exit-zen-btn").click()
            wait_hidden(page, "#exit-zen-btn", timeout=2000)

        # 3. Clear search input & dismiss search dropdown (blur/Escape without reopening via clear btn)
        if page.locator(SEARCH_INPUT).count() > 0:
            inp = page.locator(SEARCH_INPUT).first
            if inp.is_visible() and inp.input_value():
                inp.fill("")
            inp.evaluate("el => el.blur()")
        if is_visible(page, SEARCH_LIST):
            page.keyboard.press("Escape")
            try:
                wait_hidden(page, SEARCH_LIST, timeout=1500)
            except PWTimeout:
                page.mouse.click(page.viewport_size["width"] // 2, page.viewport_size["height"] // 2)
                wait_hidden(page, SEARCH_LIST, timeout=1500)

        # 4. Close measure banner, inspector, drawer, popovers
        if is_visible(page, "#measure-banner-cancel-btn"):
            page.locator("#measure-banner-cancel-btn").click()
            wait_hidden(page, "#measure-banner", timeout=2000)
        if is_visible(page, "#inspector-close-btn"):
            page.locator("#inspector-close-btn").click()
            wait_hidden(page, INSPECTOR, timeout=2000)
        if is_visible(page, "#drawer-close-btn"):
            page.locator("#drawer-close-btn").click()
            wait_hidden(page, DRAWER, timeout=2000)
        for pop in ("#views-popover", "#tools-popover", "#time-popover"):
            if is_visible(page, pop):
                page.keyboard.press("Escape")
                wait_hidden(page, pop, timeout=2000)

        # 5. Restore live UTC & playing state if altered
        if is_visible(page, "#time-live-btn"):
            live_btn = page.locator("#time-live-btn").first
            if live_btn.get_attribute("aria-pressed") != "true":
                live_btn.click()
                page.wait_for_timeout(80)
        if is_visible(page, "#time-play-pause-btn"):
            play_btn = page.locator("#time-play-pause-btn").first
            if play_btn.get_attribute("aria-pressed") == "false":
                play_btn.click()
                page.wait_for_timeout(80)

        # Verify clean idle invariants
        for anchor in (SEARCH_CAPSULE, ACTION_PILL, TIME_PILL):
            if not is_visible(page, anchor):
                return False
        for closed in ("#views-popover", "#tools-popover", "#time-popover", DRAWER, INSPECTOR, LIGHTBOX, SEARCH_LIST, "#measure-banner"):
            if is_visible(page, closed):
                return False
        return True
    except Exception:
        return False


def shot(page: Page, name: str, timeout: int = 25000) -> pathlib.Path:
    SCREENSHOTS.mkdir(parents=True, exist_ok=True)
    safe = re.sub(r"[^a-zA-Z0-9_.-]+", "_", name)
    path = SCREENSHOTS / f"{safe}.png"
    try:
        # Commit one animation frame so newly mounted HUD/images enter paint before capture
        page.evaluate("() => new Promise(r => requestAnimationFrame(r))")
        page.screenshot(path=str(path), timeout=timeout)
    except Exception as exc:  # screenshots are evidence, never a failure cause
        print(f"[e2e] WARNING: screenshot {name} failed: {exc}")
    return path


# Search / inspector flows -----------------------------------------------------
def search(page: Page, query: str, timeout: int = NET_TIMEOUT_MS) -> Locator:
    """Type `query` into the search capsule and wait for results or empty state.

    Returns the result-item locator (may have count 0 if the empty state showed).
    """
    inp = need(page, SEARCH_INPUT, visible=True)
    inp.click()
    inp.fill("")
    inp.type(query, delay=20)
    page.wait_for_function(
        """([item, empty]) => document.querySelector(item) || document.querySelector(empty)""",
        arg=[SEARCH_ITEM, SEARCH_EMPTY],
        timeout=timeout,
    )
    return page.locator(SEARCH_ITEM)


def open_place(page: Page, query: str) -> Locator:
    """Search and select the first result; return the inspector locator."""
    items = search(page, query)
    assert items.count() > 0, f"no search results for {query!r}"
    items.first.click()
    insp = page.locator(INSPECTOR)
    insp.first.wait_for(state="visible", timeout=8000)
    return insp.first


def hero_ok(page: Page, timeout: int = NET_TIMEOUT_MS) -> str:
    """Wait for the hero to resolve to a visibly painted image or the procedural fallback.

    Returns 'img' or 'fallback'. Fails if a broken <img> remains visible.
    """
    need(page, '[data-testid="place-hero-media"]', timeout=8000)
    page.wait_for_function(
        """() => {
            const img = document.querySelector('[data-testid="place-hero-img"]');
            const fb = document.querySelector('[data-testid="place-hero-fallback"]');
            const vis = (el) => el && el.getBoundingClientRect().width > 0 && getComputedStyle(el).visibility !== 'hidden';
            if (vis(fb)) return true;
            return !!(vis(img) && img.complete && img.naturalWidth > 0 && Number(getComputedStyle(img).opacity) >= 0.9);
        }""",
        timeout=timeout,
    )
    return page.evaluate(
        """() => {
            const img = document.querySelector('[data-testid="place-hero-img"]');
            return img && img.complete && img.naturalWidth > 0 ? 'img' : 'fallback';
        }"""
    )


def wait_some_image_loaded(page: Page, selector: str, timeout: int = NET_TIMEOUT_MS) -> int:
    """Wait until at least one matching <img> has complete && naturalWidth > 0 && opacity >= 0.9."""
    page.wait_for_function(
        """(sel) => [...document.querySelectorAll(sel)].some(
            i => i.getBoundingClientRect().width > 0 && i.complete && i.naturalWidth > 0
                 && Number(getComputedStyle(i).opacity) >= 0.9
        )""",
        arg=selector,
        timeout=timeout,
    )
    return page.evaluate(
        """(sel) => [...document.querySelectorAll(sel)].filter(
            i => i.getBoundingClientRect().width > 0 && i.complete && i.naturalWidth > 0
                 && Number(getComputedStyle(i).opacity) >= 0.9
        ).length""",
        selector,
    )


def broken_visible_images(page: Page, scope: str = "body") -> list[str]:
    return page.evaluate(
        """(scope) => [...document.querySelectorAll(scope + ' img')]
            .filter(i => i.getBoundingClientRect().width > 0 && i.complete && i.naturalWidth === 0
                    && getComputedStyle(i).visibility !== 'hidden' && getComputedStyle(i).opacity !== '0')
            .map(i => i.currentSrc || i.src)""",
        scope,
    )


def has_horizontal_overflow(page: Page) -> tuple[int, int]:
    """Return (scrollWidth, clientWidth) of documentElement."""
    sw, cw = page.evaluate("[document.documentElement.scrollWidth, document.documentElement.clientWidth]")
    return int(sw), int(cw)


# Geometry ---------------------------------------------------------------------
def visible_rects(page: Page, selectors: Iterable[str]) -> dict:
    """Map selector -> {x,y,w,h} for visible, non-zero-area matches (first match)."""
    return page.evaluate(
        """(sels) => {
            const out = {};
            for (const s of sels) {
                const el = document.querySelector(s);
                if (!el) continue;
                const cs = getComputedStyle(el);
                if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
                const r = el.getBoundingClientRect();
                if (r.width < 1 || r.height < 1) continue;
                out[s] = {x: r.left, y: r.top, w: r.width, h: r.height};
            }
            return out;
        }""",
        list(selectors),
    )


def dom_related(page: Page, a: str, b: str) -> bool:
    """True if one element contains the other in the DOM (anchored popovers)."""
    return page.evaluate(
        """([a, b]) => {
            const ea = document.querySelector(a), eb = document.querySelector(b);
            return !!(ea && eb && (ea.contains(eb) || eb.contains(ea)));
        }""",
        [a, b],
    )


def intersection_area(r1: dict, r2: dict) -> float:
    w = min(r1["x"] + r1["w"], r2["x"] + r2["w"]) - max(r1["x"], r2["x"])
    h = min(r1["y"] + r1["h"], r2["y"] + r2["h"]) - max(r1["y"], r2["y"])
    return max(0.0, w) * max(0.0, h)


def overlaps(page: Page, selectors: Iterable[str] = HUD_SURFACES, tol_px2: float = 4.0) -> list:
    rects = visible_rects(page, selectors)
    keys = list(rects)
    bad = []
    for i, a in enumerate(keys):
        for b in keys[i + 1:]:
            area = intersection_area(rects[a], rects[b])
            if area > tol_px2 and not dom_related(page, a, b):
                bad.append((a, b, round(area, 1)))
    return bad


def out_of_viewport(page: Page, selectors: Iterable[str] = HUD_SURFACES, tol: float = 1.0) -> list:
    vw, vh = page.viewport_size["width"], page.viewport_size["height"]
    out = []
    for s, r in visible_rects(page, selectors).items():
        if r["x"] < -tol or r["y"] < -tol or r["x"] + r["w"] > vw + tol or r["y"] + r["h"] > vh + tol:
            out.append((s, {k: round(v) for k, v in r.items()}))
    return out


def canvas_nonblank(page: Page, png_path: Optional[pathlib.Path] = None) -> bool:
    """Whether the globe's WebGL canvas shows an image: pixel variance in an existing screenshot or a fresh clip.

    False when no canvas is mounted, or it is smaller than 2x2 pixels.
    """
    loc = page.locator("#terra-canvas-host canvas").first
    if page.locator("#terra-canvas-host canvas").count() == 0:
        return False
    box = loc.bounding_box()
    if not box or box["width"] < 2 or box["height"] < 2:
        return False
    vw, vh = page.viewport_size["width"], page.viewport_size["height"]
    x0 = max(0, int(box["x"]))
    y0 = max(0, int(box["y"]))
    x1 = min(vw, int(box["x"] + box["width"]))
    y1 = min(vh, int(box["y"] + box["height"]))
    if png_path is not None and png_path.exists():
        full = Image.open(png_path)
        img = full.crop((x0, y0, min(x1, full.width), min(y1, full.height))).convert("L").resize((96, 96))
    else:
        clip = {"x": x0, "y": y0, "width": max(1, x1 - x0), "height": max(1, y1 - y0)}
        img = Image.open(io.BytesIO(page.screenshot(clip=clip, timeout=25000))).convert("L").resize((96, 96))
    return ImageStat.Stat(img).stddev[0] > 4.0


def image_url_compliant(url: str) -> Optional[str]:
    """Return an error string if a contract image URL violates host/width rules."""
    from urllib.parse import urlparse

    if url.startswith("data:"):
        return None
    p = urlparse(url)
    if p.scheme != "https":
        return f"non-https image url {url}"
    if p.hostname not in IMAGE_HOSTS:
        return f"non-allowlisted host {p.hostname} in {url}"
    if p.hostname == "thumb.wikimedia.org" or "/thumb/" in p.path:
        m = re.search(r"/(\d+)px-", p.path)
        if m and int(m.group(1)) not in WIKIMEDIA_WIDTHS:
            return f"non-standard wikimedia width {m.group(1)} in {url}"
    return None
