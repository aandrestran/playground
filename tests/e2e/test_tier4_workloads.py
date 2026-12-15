"""Tier 4 — end-user workloads (live network) + HTTP API contract checks."""
import re
import time
from urllib.parse import parse_qs, urlparse

import pytest

import helpers as H

pytestmark = pytest.mark.tier4

QUERIES = [
    ("tokyo", "Tokyo", r"tokyo"),
    ("paris", "Paris", r"paris"),
    ("everest", "Everest", r"everest"),
    ("sao-paulo-diacritic", "São Paulo", r"s[aã]o paulo"),
    ("sao-paulo-ascii", "Sao Paulo", r"s[aã]o paulo"),
    ("coordinates", "35.68, 139.65", r"35\.6|139\.6|tokyo"),
]


def _polite():
    time.sleep(0.35)  # Wikimedia etiquette between live workloads


def _wait_weather_settled(page) -> bool:
    """Wait for #weather-strip to show either live #weather-temp or graceful unavailable state.

    Returns True when live weather loaded, False when gracefully unavailable (e.g. Open-Meteo 502).
    """
    H.need(page, "#weather-strip", timeout=H.NET_TIMEOUT_MS, visible=True)
    page.wait_for_function(
        """() => {
            const t = document.querySelector('#weather-temp');
            if (t && /\\d/.test(t.textContent || '')) return true;
            const s = document.querySelector('#weather-strip');
            return !!(s && /unavailable/i.test(s.textContent || ''));
        }""",
        timeout=H.NET_TIMEOUT_MS,
    )
    return H.is_visible(page, "#weather-temp")


# ------------------------------------------------------------------ workloads
@pytest.mark.parametrize("slug,query,pattern", QUERIES, ids=[q[0] for q in QUERIES])
@pytest.mark.live
def test_search_returns_results_with_thumbnails(page, slug, query, pattern):
    _polite()
    items = H.search(page, query)
    assert items.count() > 0, f"no results for {query!r}"
    # Allow debounced remote results to settle for visual enrichment
    if slug != "coordinates":
        page.wait_for_timeout(700)
    text = " ".join(items.nth(i).inner_text() for i in range(min(items.count(), 5))).lower()
    assert re.search(pattern, text), f"top results for {query!r} don't mention /{pattern}/: {text[:200]!r}"
    if slug != "coordinates":
        imgs = page.locator(f"{H.SEARCH_ITEM} img")
        assert imgs.count() > 0, f"no thumbnails/flags in results for {query!r}"
        srcs = page.eval_on_selector_all(f"{H.SEARCH_ITEM} img", "els => els.map(e => e.src)")
        bad = [e for e in (H.image_url_compliant(s) for s in srcs) if e]
        assert not bad, f"non-compliant image urls: {bad[:3]}"
        assert H.wait_some_image_loaded(page, f"{H.SEARCH_ITEM} img") >= 1
        assert not H.broken_visible_images(page, H.SEARCH_LIST), f"broken search <img> for {query!r}"
    if slug == "everest":
        first_text = items.first.inner_text().lower()
        assert "mount everest" in first_text or "nepal" in first_text or "himalaya" in first_text, \
            f"expected Mount Everest ranked #1 for 'Everest', got: {first_text!r}"
    if slug in ("tokyo", "everest"):
        H.shot(page, f"t4_search_{slug}")


@pytest.mark.parametrize("slug,query,pattern", QUERIES, ids=[q[0] for q in QUERIES])
@pytest.mark.live
def test_select_shows_rich_inspector(page, slug, query, pattern):
    _polite()
    if slug == "everest":
        # Wait for debounced remote results before clicking #1 to catch remote ranking regressions
        items = H.search(page, query)
        page.wait_for_timeout(700)
        items.first.click()
        page.locator(H.INSPECTOR).first.wait_for(state="visible", timeout=8000)
    else:
        H.open_place(page, query)
    kind = H.hero_ok(page)
    if slug != "coordinates":
        assert kind == "img", f"expected real loaded hero image for {query!r}, got {kind!r}"
        H.need(page, '[data-testid="place-summary"]', timeout=H.NET_TIMEOUT_MS, visible=True)
        summary = page.locator('[data-testid="place-summary"]').inner_text().strip()
        assert len(summary) > 40, f"summary too short for {query!r}: {summary!r}"
        H.need(page, '[data-testid="place-country-card"]', timeout=H.NET_TIMEOUT_MS, visible=True)
        if slug == "everest":
            insp_text = page.locator(H.INSPECTOR).inner_text().lower()
            assert ("mount everest" in insp_text or "himalaya" in insp_text) and "kansas" not in insp_text, \
                f"selecting 'Everest' should open Mount Everest, not Everest KS: {insp_text[:200]!r}"
    lt = H.need(page, '[data-testid="place-local-time"]', timeout=H.NET_TIMEOUT_MS, visible=True)
    assert re.search(r"\d{1,2}:\d{2}", lt.inner_text()), f"local time missing digits: {lt.inner_text()!r}"
    H.need(page, '[data-testid="place-solar-ephemeris"]', timeout=H.NET_TIMEOUT_MS, visible=True)
    weather_live = _wait_weather_settled(page)
    if weather_live:
        assert re.search(r"\d", page.locator("#weather-temp").inner_text())
    assert not H.broken_visible_images(page, H.INSPECTOR), "broken <img> in inspector"
    assert not page.page_errors, f"page errors: {page.page_errors[:3]}"
    if slug in ("tokyo", "everest", "sao-paulo-diacritic", "coordinates"):
        H.shot(page, f"t4_inspector_{slug}")


@pytest.mark.live
def test_journey_search_gallery_lightbox_nearby(page):
    H.open_place(page, "Paris")
    assert H.hero_ok(page) == "img", "expected real hero photo for Paris"
    H.need(page, '[data-testid="place-gallery-thumb"]', timeout=H.NET_TIMEOUT_MS, visible=True)
    assert H.wait_some_image_loaded(page, '[data-testid="place-gallery-thumb"] img') >= 1
    page.locator('[data-testid="place-gallery-thumb"]').first.click()
    H.need(page, H.LIGHTBOX, visible=True)
    assert H.wait_some_image_loaded(page, f"{H.LIGHTBOX} img") >= 1
    H.shot(page, "t4_journey_lightbox")
    page.keyboard.press("ArrowRight")
    page.wait_for_timeout(200)
    page.keyboard.press("Escape")
    H.wait_hidden(page, H.LIGHTBOX)
    H.need(page, '[data-testid="place-nearby-item"]', timeout=H.NET_TIMEOUT_MS, visible=True)
    before = page.locator(H.INSPECTOR).inner_text()[:200]
    page.locator('[data-testid="place-nearby-item"]').first.click()
    page.wait_for_function(
        "(t) => { const el = document.querySelector('#inspector-card'); return el && el.innerText.slice(0, 200) !== t; }",
        arg=before,
        timeout=H.NET_TIMEOUT_MS,
    )
    H.hero_ok(page)
    assert not H.broken_visible_images(page, H.INSPECTOR)
    assert not page.page_errors


@pytest.mark.live
def test_journey_mobile_search_to_sheet(make_page):
    page = make_page(390, 844, mobile=True)
    H.open_place(page, "Tokyo")
    assert H.hero_ok(page) == "img"
    r = H.visible_rects(page, [H.INSPECTOR])[H.INSPECTOR]
    assert r["y"] + r["h"] <= 844 + 1 and r["h"] <= 844 * 0.6, f"mobile sheet too tall/off-screen: {r}"
    sw, cw = H.has_horizontal_overflow(page)
    assert sw <= cw + 1, f"mobile sheet horizontal overflow: {sw} > {cw}"
    assert not H.broken_visible_images(page, H.INSPECTOR)
    H.shot(page, "t4_mobile_sheet_390x844")


@pytest.mark.parametrize("name", list(H.VIEWPORTS))
def test_visual_idle_screenshots(make_page, name):
    w, h = H.VIEWPORTS[name]
    page = make_page(w, h, mobile=w < 768)
    shot_path = H.shot(page, f"t4_visual_idle_{name}")
    assert H.canvas_nonblank(page, png_path=shot_path) is not False, f"[{name}] globe canvas blank"
    assert not page.page_errors, f"[{name}] page errors: {page.page_errors[:3]}"


# ------------------------------------------------------------- API contracts
def _expect_json(resp, route):
    ctype = resp.headers.get("content-type", "")
    assert "json" in ctype, f"API {route} returned non-JSON (status {resp.status}, content-type {ctype!r})"
    return resp.json()


class TestPlaceSearchApi:
    route = "/api/place-search"

    @pytest.mark.live
    def test_ok_schema(self, api):
        r = api.get(f"{self.route}?q=tokyo")
        assert r.status == 200
        body = _expect_json(r, self.route)
        assert set(body) >= {"query", "results", "fetchedAtIso"}
        assert isinstance(body["results"], list) and body["results"], "expected results for tokyo"
        for loc in body["results"]:
            assert {"id", "name", "lat", "lon", "category"} <= set(loc), f"result missing fields: {loc}"
            assert -90 <= loc["lat"] <= 90 and -180 <= loc["lon"] <= 180
            if loc.get("thumbnailUrl"):
                err = H.image_url_compliant(loc["thumbnailUrl"])
                assert err is None, err
        assert any("tokyo" in x["name"].lower() for x in body["results"])

    @pytest.mark.parametrize("q", ["Paris", "Everest", "S%C3%A3o%20Paulo", "sao%20paulo"])
    @pytest.mark.live
    def test_workload_queries(self, api, q):
        _polite()
        r = api.get(f"{self.route}?q={q}")  # follows 308 canonicalization
        assert r.status == 200
        body = _expect_json(r, self.route)
        assert body["results"], f"no results for q={q}"

    def test_too_short_is_400_no_store(self, api):
        r = api.get(f"{self.route}?q=a", max_redirects=0)
        assert r.status == 400
        assert "no-store" in r.headers.get("cache-control", "")

    def test_too_long_is_400(self, api):
        r = api.get(f"{self.route}?q={'x' * 81}", max_redirects=0)
        assert r.status == 400

    def test_noncanonical_redirects_308(self, api):
        r = api.get(f"{self.route}?q=%20%20Tokyo%20%20", max_redirects=0)
        assert r.status == 308
        loc = r.headers.get("location", "")
        assert parse_qs(urlparse(loc).query).get("q") == ["tokyo"], f"bad canonical location {loc!r}"

    def test_post_is_405(self, api):
        r = api.post(f"{self.route}?q=tokyo")
        assert r.status == 405


class TestPlaceDetailsApi:
    route = "/api/place-details"

    @pytest.mark.live
    def test_title_schema(self, api):
        r = api.get(f"{self.route}?title=Tokyo&lat=35.68&lon=139.69")
        assert r.status == 200
        body = _expect_json(r, self.route)
        assert "details" in body and "fetchedAtIso" in body
        d = body["details"]
        assert d is not None, "Tokyo details should resolve"
        assert d.get("title") and d.get("source") in ("wikipedia", "curated")
        assert isinstance(d.get("photos", []), list) and 1 <= len(d.get("photos", [])) <= 6
        assert isinstance(d.get("nearby", []), list) and 1 <= len(d.get("nearby", [])) <= 5
        for p in d.get("photos", []):
            for k in ("thumbUrl", "fullUrl"):
                err = H.image_url_compliant(p[k])
                assert err is None, err
            assert not p["fullUrl"].lower().endswith(".svg")
        if d.get("wikipediaUrl"):
            assert d["wikipediaUrl"].startswith("https://en.wikipedia.org/")
        site = (d.get("facts") or {}).get("officialWebsite")
        if site:
            assert site.startswith("https://")

    @pytest.mark.live
    def test_reverse_geo_ocean_is_200_null_details(self, api):
        r = api.get(f"{self.route}?lat=0.00&lon=-140.00")
        assert r.status == 200
        body = _expect_json(r, self.route)
        assert "details" in body and body["details"] is None

    def test_invalid_coords_400(self, api):
        r = api.get(f"{self.route}?lat=999&lon=999", max_redirects=0)
        assert r.status == 400

    def test_dot_segment_title_400(self, api):
        r = api.get(f"{self.route}?title=..", max_redirects=0)
        assert r.status == 400
        assert "no-store" in r.headers.get("cache-control", "")

    def test_unsnapped_coords_redirect_308(self, api):
        r = api.get(f"{self.route}?lat=35.6812345&lon=139.6912345", max_redirects=0)
        assert r.status == 308
        q = parse_qs(urlparse(r.headers.get("location", "")).query)
        assert q.get("lat") == ["35.68"] and q.get("lon") == ["139.69"], f"bad snap: {q}"

    def test_post_is_405(self, api):
        r = api.post(f"{self.route}?title=Tokyo&lat=35.68&lon=139.69")
        assert r.status == 405


class TestWeatherApi:
    route = "/api/weather"

    @pytest.mark.live
    def test_ok_schema(self, api):
        r = api.get(f"{self.route}?lat=35.7&lon=139.7")
        body = _expect_json(r, self.route)
        if r.status == 502:
            # Accept graceful upstream failure ONLY when Open-Meteo daily quota is exhausted
            assert "no-store" in r.headers.get("cache-control", "")
            assert "error" in body
            return
        assert r.status == 200, f"weather {r.status}: {str(body)[:200]}"
        for k in ("lat", "lon", "temperatureC", "apparentTempC", "humidityPct", "weatherCode", "windSpeedKmh", "observedTimeUtc"):
            assert k in body, f"missing {k}"
        assert isinstance(body["temperatureC"], (int, float))

    @pytest.mark.live
    def test_extended_fields(self, api):
        r = api.get(f"{self.route}?lat=35.7&lon=139.7")
        body = _expect_json(r, self.route)
        if r.status == 502:
            assert "no-store" in r.headers.get("cache-control", "")
            assert "error" in body
            return
        assert r.status == 200
        assert body.get("timezone"), "expected optional timezone extension"
        fc = body.get("dailyForecast") or []
        assert len(fc) >= 3, "expected ≥3-day dailyForecast"
        assert re.fullmatch(r"\d{4}-\d{2}-\d{2}", fc[0]["date"])

    def test_unquantized_redirects_308(self, api):
        r = api.get(f"{self.route}?lat=35.6812&lon=139.6912", max_redirects=0)
        assert r.status == 308
        assert "s-maxage" in r.headers.get("cache-control", "")

    def test_invalid_is_400(self, api):
        r = api.get(f"{self.route}?lat=abc&lon=1", max_redirects=0)
        assert r.status == 400

    def test_post_is_405(self, api):
        r = api.post(f"{self.route}?lat=35.7&lon=139.7")
        assert r.status == 405
