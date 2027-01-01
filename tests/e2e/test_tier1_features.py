"""Tier 1 — feature coverage, one block per area of the HUD."""
import re
from datetime import datetime, timezone

import pytest
from playwright.sync_api import expect

import helpers as H

pytestmark = pytest.mark.tier1


# ---------------------------------------------------------------- idle chrome
class TestIdleChrome:
    def test_three_anchors_present(self, page):
        H.need_all(page, [H.SEARCH_CAPSULE, H.ACTION_PILL, H.TIME_PILL])
        for s in (H.SEARCH_CAPSULE, H.ACTION_PILL, H.TIME_PILL):
            expect(page.locator(s).first).to_be_visible()

    def test_single_utc_clock(self, page):
        H.need(page, "#utc-clock", visible=True)
        assert page.locator("#utc-clock").count() == 1
        expect(page.locator("#utc-clock")).to_have_text(re.compile(r"\d{1,2}:\d{2}"))

    def test_popovers_closed_by_default(self, make_page):
        page = make_page(1440, 900, fresh=True)
        H.need_all(page, [H.ACTION_PILL, H.TIME_PILL])
        for s in ("#views-popover", "#tools-popover", "#time-popover", H.DRAWER, H.INSPECTOR, H.LIGHTBOX):
            assert not H.is_visible(page, s), f"{s} should be closed at idle"


def test_no_idle_altitude_chip(page):
    assert not H.is_visible(page, ".altitude-chip"), ".altitude-chip must not render in idle state"


# ------------------------------------------------------------ search capsule
class TestSearchCapsule:
    def test_capsule_has_brand_and_input(self, page):
        H.need_all(page, [H.SEARCH_CAPSULE, "#brand-home-btn", H.SEARCH_INPUT])
        cap = page.locator(H.SEARCH_CAPSULE).first
        assert cap.locator("#brand-home-btn").count() == 1, "#brand-home-btn must live inside .search-capsule"
        assert cap.locator(H.SEARCH_INPUT).count() == 1, "#global-search-input must live inside .search-capsule"

    @pytest.mark.live
    def test_typing_shows_results_with_thumbnails_and_flags(self, page):
        items = H.search(page, "Tokyo")
        H.wait_visible(page, H.SEARCH_LIST)
        assert items.count() > 0
        assert "tokyo" in items.first.inner_text().lower()

        # Wait briefly for debounced remote hybrid results to enrich thumbnails/global places
        page.wait_for_timeout(900)
        imgs = page.locator(f"{H.SEARCH_ITEM} img")
        assert imgs.count() > 0, "expected thumbnails/flags in search results"
        for i in range(min(imgs.count(), 8)):
            rp = imgs.nth(i).get_attribute("referrerpolicy")
            assert rp == "no-referrer", f"result img #{i} missing referrerPolicy=no-referrer"
            src = imgs.nth(i).get_attribute("src") or ""
            err = H.image_url_compliant(src)
            assert err is None, f"non-compliant search img #{i}: {err}"

        # Verify at least one real flag or thumbnail image loads cleanly
        loaded = H.wait_some_image_loaded(page, f"{H.SEARCH_ITEM} img")
        assert loaded >= 1, "expected at least one search result thumbnail/flag to load"
        srcs = page.eval_on_selector_all(f"{H.SEARCH_ITEM} img", "els => els.map(e => e.src)")
        assert any("flagcdn.com/" in s for s in srcs), f"expected country flag image in results, got {srcs[:6]}"
        assert not H.broken_visible_images(page, H.SEARCH_LIST), "broken <img> inside search dropdown"

    def test_clear_button_clears_and_restores_focus(self, page):
        H.search(page, "Paris")
        btn = H.need(page, "#search-clear-btn", visible=True)
        btn.click()
        expect(page.locator(H.SEARCH_INPUT)).to_have_value("")
        focused_id = page.evaluate("() => document.activeElement?.id || ''")
        assert focused_id == "global-search-input", f"clear button should restore input focus, got {focused_id!r}"

    def test_empty_state_for_nonsense(self, page):
        H.search(page, "xyzzzqqq99999")
        expect(page.locator(H.SEARCH_EMPTY).first).to_be_visible(timeout=H.NET_TIMEOUT_MS)
        assert page.locator(H.SEARCH_ITEM).count() == 0

    def test_keyboard_select_opens_inspector(self, page):
        H.search(page, "Paris")
        page.keyboard.press("ArrowDown")
        page.keyboard.press("Enter")
        H.need(page, H.INSPECTOR, timeout=8000, visible=True)

    def test_brand_home_closes_results(self, page):
        H.search(page, "Tokyo")
        H.click(page, "#brand-home-btn")
        page.wait_for_timeout(300)
        assert not H.is_visible(page, H.SEARCH_ITEM), "home should dismiss open results"

    def test_new_query_starts_at_first_result_after_scrolling(self, page):
        field = page.locator(H.SEARCH_INPUT)
        field.focus()
        results = page.locator(H.SEARCH_LIST)
        results.evaluate("el => el.scrollTop = el.scrollHeight")
        assert results.evaluate("el => el.scrollTop") > 0
        field.fill("a")
        expect(results).to_have_js_property("scrollTop", 0)
        expect(page.get_by_role("option").first).to_have_attribute("aria-selected", "true")

    def test_keyboard_moves_highlight_off_stationary_pointer(self, page):
        field = page.locator(H.SEARCH_INPUT)
        field.focus()
        options = page.get_by_role("option")
        hovered, following = options.nth(1), options.nth(2)
        idle_background = options.nth(3).evaluate("el => getComputedStyle(el).backgroundColor")
        hovered.hover()
        expect(hovered).to_have_attribute("aria-selected", "true")
        field.press("ArrowDown")
        expect(following).to_have_attribute("aria-selected", "true")
        expect(following).not_to_have_css("background-color", idle_background)
        expect(hovered).to_have_css("background-color", idle_background)


# ------------------------------------------------------------- action pill
class TestActionPill:
    def test_pill_contains_buttons(self, page):
        H.need_all(page, [H.ACTION_PILL, "#views-menu-btn", "#toggle-controls-btn", "#tools-menu-btn"])
        pill = page.locator(H.ACTION_PILL).first
        for s in ("#views-menu-btn", "#toggle-controls-btn", "#tools-menu-btn"):
            assert pill.locator(s).count() == 1, f"{s} must be inside .hud-action-pill"

    def test_views_popover_has_six_presets(self, page):
        H.click(page, "#views-menu-btn")
        H.need(page, "#views-popover", visible=True)
        for p in H.PRESETS:
            expect(page.locator(p)).to_be_visible()
        H.shot(page, "t1_views_popover")

    def test_views_button_aria_expanded(self, page):
        btn = H.click(page, "#views-menu-btn")
        H.need(page, "#views-popover", visible=True)
        assert btn.get_attribute("aria-expanded") == "true"
        btn.click()
        H.wait_hidden(page, "#views-popover")
        assert btn.get_attribute("aria-expanded") in ("false", None)

    def test_preset_click_applies_without_error(self, page):
        H.click(page, "#views-menu-btn")
        H.need(page, "#views-popover", visible=True)
        page.locator("#preset-terminator").click()
        page.wait_for_timeout(500)
        assert not page.page_errors

    def test_tools_popover_has_tools(self, page):
        H.click(page, "#tools-menu-btn")
        H.need(page, "#tools-popover", visible=True)
        for t in H.TOOLS:
            expect(page.locator(t)).to_be_visible()
        H.shot(page, "t1_tools_popover")

    def test_layers_button_opens_drawer(self, page):
        H.click(page, "#toggle-controls-btn")
        H.need(page, H.DRAWER, visible=True)


# ------------------------------------------------------------ control drawer
def _open_drawer(page):
    H.click(page, "#toggle-controls-btn")
    H.need(page, H.DRAWER, visible=True)


class TestControlDrawer:
    def test_drawer_tabs_and_header(self, page):
        _open_drawer(page)
        H.need_all(page, ["#tab-layers", "#tab-explore", "#tab-events", "#tab-satellites",
                          "#drawer-close-btn", "#drawer-info-btn"])
        # Verify Info panel toggle opens and returns cleanly
        info_btn = page.locator("#drawer-info-btn")
        info_btn.click()
        expect(info_btn).to_have_attribute("aria-expanded", "true")
        info_btn.click()
        expect(info_btn).to_have_attribute("aria-expanded", "false")

    def test_tabs_switch(self, page):
        _open_drawer(page)
        H.need_all(page, ["#tab-layers", "#tab-explore", "#tab-events", "#tab-satellites"])
        for tab in ("#tab-explore", "#tab-events", "#tab-satellites", "#tab-layers"):
            page.locator(tab).click()
            expect(page.locator(tab)).to_have_attribute("aria-selected", "true")

    def test_core_toggles_visible_advanced_collapsed(self, page):
        _open_drawer(page)
        H.need(page, "#layers-advanced-toggle", visible=True)
        page.locator("#tab-layers").click()
        for t in H.CORE_LAYER_TOGGLES:
            expect(page.locator(t)).to_be_visible()
        assert page.locator("#layers-advanced-toggle").get_attribute("aria-expanded") in ("false", None)
        for adv in ("#toggle-atmosphere", "#toggle-ecliptic-tilt", "#toggle-true-moon", "#slider-displacement"):
            assert not H.is_visible(page, adv), f"Advanced control {adv} should start collapsed"

    def test_highlight_slides_to_the_active_segment(self, page):
        """The highlight is one element placed by CSS, so nothing else ties it to the active button."""
        def settles(group, shown=True):
            # Waits for frames, not a fixed time: software rendering may draw only a few a second.
            page.wait_for_function("""([group, shown]) => {
              const el = document.querySelector(group);
              const thumb = getComputedStyle(el, '::before');
              if (!shown) return thumb.opacity === '0';
              const x = parseFloat(thumb.left) + new DOMMatrix(thumb.transform).m41;
              const active = el.querySelector('.is-active');
              return thumb.opacity === '1' && active !== null
                && Math.abs(x - active.offsetLeft) < 1
                && Math.abs(parseFloat(thumb.width) - active.offsetWidth) < 1;
            }""", arg=[group, shown], timeout=8000)

        _open_drawer(page)
        for tab in ("explore", "events", "satellites", "layers"):
            page.locator(f"#tab-{tab}").click()
            expect(page.locator(f"#tab-{tab}")).to_have_attribute("aria-selected", "true")
            settles(".drawer-tabs")
        H.click(page, "#time-expand-btn")
        for speed in reversed(H.SPEEDS):  # 1× while live stays live
            page.locator(speed).click()
            expect(page.locator(speed)).to_have_attribute("aria-pressed", "true")
            settles("#time-popover .segments")
        page.locator("#time-live-btn").click()
        settles("#time-popover .segments", shown=False)

    def test_advanced_accordion_reveals_specialist_controls(self, page):
        _open_drawer(page)
        page.locator("#tab-layers").click()
        H.click(page, "#layers-advanced-toggle")
        expect(page.locator("#layers-advanced-toggle")).to_have_attribute("aria-expanded", "true")
        for t in H.ADVANCED_TOGGLES:
            expect(page.locator(t)).to_be_attached()
        H.shot(page, "t1_drawer_advanced")

    def test_toggle_flips_state(self, page):
        _open_drawer(page)
        page.locator("#tab-layers").click()
        tog = H.need(page, "#toggle-clouds", visible=True)
        before = tog.is_checked()
        tog.click()
        assert tog.is_checked() != before
        # Restore original layer state so shared page stays clean
        tog.click()
        assert tog.is_checked() == before

    def test_close_button(self, page):
        _open_drawer(page)
        H.click(page, "#drawer-close-btn")
        H.wait_hidden(page, H.DRAWER)


# ------------------------------------------------------------ live event feeds
_ONE_VOLCANO = {"events": [{
    "id": "EONET_1", "title": "Etna", "categories": [{"id": "volcanoes"}],
    "geometry": [{"date": "2026-12-15T00:00:00Z", "type": "Point", "coordinates": [15.0, 37.75]}],
}]}


class TestEventFeeds:
    def test_a_feed_that_never_answered_is_unavailable_not_zero(self, make_page):
        page = make_page(load=False)
        cors = {"access-control-allow-origin": "*"}
        page.route(re.compile(r"/api/planetary-events"), lambda route: route.fulfill(status=502, json={"error": "down"}))
        page.route(re.compile(r"^https://earthquake\.usgs\.gov/"),
                   lambda route: route.fulfill(status=503, body="down", headers=cors))
        page.route(re.compile(r"^https://eonet\.gsfc\.nasa\.gov/"), lambda route: route.fulfill(
            json=_ONE_VOLCANO if "volcanoes" in route.request.url else {"events": []}, headers=cors))
        H.open_app(page)
        _open_drawer(page)
        page.locator("#drawer-info-btn").click()
        expect(page.locator("#telemetry-hazards")).to_have_text("1 EONET", timeout=H.NET_TIMEOUT_MS)
        expect(page.locator("#telemetry-quakes")).to_have_text("Unavailable")
        page.locator("#drawer-info-btn").click()
        quakes = page.locator(".toggle-row", has=page.locator("#toggle-earthquakes"))
        expect(quakes.locator(".status-badge")).to_have_text("OFFLINE")
        expect(quakes.locator(".toggle-sub")).to_have_text("Feed unavailable")
        # The Events tab lists both feeds, so its header is live while either one is.
        page.locator("#tab-events").click()
        expect(page.locator("#events-status-badge")).to_have_text("LIVE")
        expect(page.locator(".sat-row", has_text="Etna")).to_be_visible()

    def test_values_a_provider_left_out_show_as_unknown(self, make_page):
        """Before slice 3c a quake without a depth read "Depth 10 km" and an undated event read today's date."""
        quake = {"id": "us1", "properties": {"mag": 5.8, "place": "Off Miyako, Japan", "time": 1765900000000},
                 "geometry": {"type": "Point", "coordinates": [142.4, 39.6]}}
        undated = {"events": [{**_ONE_VOLCANO["events"][0],
                               "geometry": [{"type": "Point", "coordinates": [15.0, 37.75]}]}]}
        page = make_page(load=False)
        cors = {"access-control-allow-origin": "*"}
        page.route(re.compile(r"/api/planetary-events"), lambda route: route.fulfill(status=502, json={"error": "down"}))
        page.route(re.compile(r"^https://earthquake\.usgs\.gov/"),
                   lambda route: route.fulfill(json={"features": [quake]}, headers=cors))
        page.route(re.compile(r"^https://eonet\.gsfc\.nasa\.gov/"), lambda route: route.fulfill(
            json=undated if "volcanoes" in route.request.url else {"events": []}, headers=cors))
        H.open_app(page)
        _open_drawer(page)
        page.locator("#tab-events").click()
        quake_row = page.locator(".sat-row", has_text="Off Miyako, Japan")
        expect(quake_row.locator(".sat-row-metrics")).to_contain_text("Depth —", timeout=H.NET_TIMEOUT_MS)
        expect(page.locator(".sat-row", has_text="Etna").locator(".sat-row-metrics")).to_contain_text("Active")
        quake_row.click()
        depth = page.locator(H.INSPECTOR).locator(".metric-cell", has_text="Focal Depth").locator(".metric-value")
        expect(depth).to_have_text("—")
        H.shot(page, "t1_event_values_left_out")


# ---------------------------------------------------------- satellite follow
class TestSatelliteFollow:
    def test_hiding_satellites_drops_the_followed_satellite(self, page):
        """Before 584ead4 the ISS stayed selected, and followed, after its layer was hidden."""
        H.click(page, "#views-menu-btn")
        H.need(page, "#views-popover", visible=True)
        page.locator("#preset-iss").click()
        follow = H.need(page, "#follow-satellite-btn", visible=True)
        expect(follow).to_have_text("Following Orbit (Stop)")

        # The follow switch flips following and keeps the ISS selected.
        follow.click()
        expect(follow).to_have_text("Follow Spacecraft")
        follow.click()
        expect(follow).to_have_text("Following Orbit (Stop)")

        _open_drawer(page)
        page.locator("#tab-layers").click()
        toggle = H.need(page, "#toggle-satellites", visible=True)
        assert toggle.is_checked(), "satellites should start visible"
        toggle.click()
        try:
            H.wait_hidden(page, H.INSPECTOR)
        finally:
            # The shared page keeps layer switches between tests.
            if not toggle.is_checked():
                toggle.click()
        page.wait_for_timeout(300)
        assert not H.is_visible(page, H.INSPECTOR), "showing satellites again must not reselect the ISS"

    def test_footprint_and_ground_track_metrics(self, make_page):
        page = make_page(1280, 800, path="/?debug")
        page.wait_for_function("() => window.__terra?.state().ready", timeout=H.APP_READY_TIMEOUT_MS)

        # 1. ISS (LEO ~420 km): ~2,200 km horizon radius and ~3% Earth coverage + curved ground track
        page.evaluate(
            """async () => {
                __terra.freeze('2026-06-21T14:45:00Z');
                await __terra.act('selectSatellite', 25544, false);
                await __terra.idle();
            }"""
        )
        H.need(page, H.INSPECTOR, visible=True)
        expect(page.locator("#satellite-footprint-radius")).to_have_text(re.compile(r"^2,\d{3} km$"))
        expect(page.locator("#satellite-earth-coverage")).to_have_text(re.compile(r"^3\.\d% of globe$"))
        assert not H.overlaps(page), f"ISS inspector overlaps: {H.overlaps(page)}"
        assert not H.out_of_viewport(page), f"ISS inspector clipped: {H.out_of_viewport(page)}"
        H.shot(page, "t1_sat_iss_footprint")

        # 2. GOES-16 (GEO ~35,786 km): ~9,000 km horizon radius and ~42% full-hemisphere coverage
        page.evaluate(
            """async () => {
                await __terra.act('selectSatellite', 41866, false);
                await __terra.idle();
            }"""
        )
        expect(page.locator("#satellite-footprint-radius")).to_have_text(re.compile(r"^9,\d{3} km$"))
        expect(page.locator("#satellite-earth-coverage")).to_have_text(re.compile(r"^42\.\d% of globe$"))
        assert not H.overlaps(page), f"GOES-16 inspector overlaps: {H.overlaps(page)}"
        assert not H.out_of_viewport(page), f"GOES-16 inspector clipped: {H.out_of_viewport(page)}"
        H.shot(page, "t1_sat_goes_footprint")


class TestLiveOrbits:
    @pytest.mark.parametrize("source", ["route", "celestrak"])
    def test_a_live_record_moves_the_station_on_the_globe_and_in_the_pass_list(self, make_page, source):
        """The orbits in use could go back to the saved ones, under a "TLE LIVE" badge, without a test noticing."""
        epoch = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")
        # A round orbit that has the station at its northernmost point at this second: 80° north, where the real
        # one, which stays below 52°, never comes into view.
        iss = {"NORAD_CAT_ID": 25544, "EPOCH": epoch, "MEAN_MOTION": 15.5, "ECCENTRICITY": 0.0001, "INCLINATION": 80,
               "RA_OF_ASC_NODE": 40, "ARG_OF_PERICENTER": 0, "MEAN_ANOMALY": 90, "BSTAR": 0, "MEAN_MOTION_DOT": 0,
               "MEAN_MOTION_DDOT": 0}
        page = make_page(load=False)
        page.route(re.compile(r"/api/orbits"), lambda route: route.fulfill(
            json={"orbits": [iss] if source == "route" else [], "fetchedAtIso": f"{epoch}Z"}))
        page.route(re.compile(r"^https://celestrak\.org/"), lambda route: route.fulfill(
            json=[iss] if source == "celestrak" and "CATNR=25544&" in route.request.url else [],
            headers={"access-control-allow-origin": "*"}))
        H.open_app(page, "/?debug")
        page.wait_for_function("() => window.__terra?.state().feeds.satellites.status === 'live'", timeout=H.NET_TIMEOUT_MS)
        page.evaluate(
            "async (time) => { __terra.freeze(time); await __terra.act('selectSatellite', 25544, false); await __terra.idle(); }",
            f"{epoch}Z",
        )
        below = page.locator(H.INSPECTOR).locator(".metric-cell", has_text="Sub-Satellite").locator(".metric-value")
        expect(below).to_have_text(re.compile(r"^80\.\d\d° N, \d+\.\d\d° [EW]$"))
        lat, lon, side = re.match(r"([\d.]+)° N, ([\d.]+)° ([EW])", below.inner_text()).groups()

        # Whoever stands right below it has it overhead.
        page.evaluate(
            "async ([lat, lon]) => { await __terra.act('inspectSurfacePoint', lat, lon); await __terra.idle(); }",
            [float(lat), float(lon) * (1 if side == "E" else -1)],
        )
        overhead = page.locator('[data-testid="place-pass-item"]', has_text="ISS").first
        expect(overhead).to_contain_text("Overhead now", timeout=H.NET_TIMEOUT_MS)


# ----------------------------------------------------------------- time pill
class TestTimePill:
    def test_pill_controls(self, page):
        H.need_all(page, [H.TIME_PILL, "#time-play-pause-btn", "#utc-clock", "#time-live-btn", "#time-expand-btn"])
        pill = page.locator(H.TIME_PILL).first
        assert pill.locator("#utc-clock").count() == 1

    def test_play_pause_toggles(self, page):
        btn = H.click(page, "#time-play-pause-btn")
        state1 = (btn.get_attribute("aria-pressed"), btn.get_attribute("aria-label"), btn.inner_text())
        btn.click()
        state2 = (btn.get_attribute("aria-pressed"), btn.get_attribute("aria-label"), btn.inner_text())
        assert state1 != state2, "play/pause button state should change"

    def test_expand_shows_popover(self, page):
        H.click(page, "#time-expand-btn")
        H.need(page, "#time-popover", visible=True)
        for s in H.SPEEDS + [
            "#scrub-time-of-day",
            "#scrub-day-of-year",
            "#jump-season-mar",
            "#jump-season-jun",
            "#jump-season-sep",
            "#jump-season-dec",
            "#jump-next-eclipse",
        ]:
            expect(page.locator(s)).to_be_visible()
        H.shot(page, "t1_time_popover")

    def test_speed_selection(self, page):
        H.click(page, "#time-expand-btn")
        H.need(page, "#time-popover", visible=True)
        page.locator("#speed-1000").click()
        sel = page.locator("#speed-1000")
        assert sel.get_attribute("aria-pressed") == "true" or "active" in (sel.get_attribute("class") or "")

    def test_scrub_changes_clock_and_live_resets(self, page):
        H.click(page, "#time-expand-btn")
        H.need(page, "#time-popover", visible=True)
        before = page.locator("#utc-clock").inner_text()
        page.locator("#scrub-time-of-day").evaluate(
            """el => { const v = (Number(el.value) + (Number(el.max) - Number(el.min)) / 2) % Number(el.max);
                      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
                      set.call(el, String(v)); el.dispatchEvent(new Event('input', {bubbles: true}));
                      el.dispatchEvent(new Event('change', {bubbles: true})); }"""
        )
        page.wait_for_timeout(300)
        assert page.locator("#utc-clock").inner_text() != before, "scrubbing time of day should move the clock"
        page.locator("#time-live-btn").click()
        expect(page.locator("#time-live-btn")).to_have_attribute("aria-pressed", "true")

    def test_season_and_eclipse_jumps(self, page):
        # 1. Equinox / solstice quick jump moves the clock to June solstice.
        H.click(page, "#time-expand-btn")
        H.need(page, "#time-popover", visible=True)
        page.locator("#jump-season-jun").click()
        expect(page.locator("#jump-season-jun")).to_have_attribute("aria-pressed", "true")
        expect(page.locator("#utc-clock")).to_contain_text(re.compile(r"-06-2[01] "))
        expect(page.locator("#time-live-btn")).to_have_attribute("aria-pressed", "false")
        page.keyboard.press("Escape")
        H.wait_hidden(page, "#time-popover")

        # 2. Hide the Moon layer, then jump to the next central solar eclipse:
        #    it must re-enable the Moon, set 60x simulation, toast the event, and advance on repeat click.
        _open_drawer(page)
        page.locator("#tab-layers").click()
        moon = H.need(page, "#toggle-moon", visible=True)
        if moon.is_checked():
            moon.click()
            expect(moon).to_have_attribute("aria-checked", "false")
        H.click(page, "#drawer-close-btn")
        H.wait_hidden(page, H.DRAWER)

        try:
            H.click(page, "#time-expand-btn")
            H.need(page, "#time-popover", visible=True)
            page.locator("#jump-next-eclipse").click()
            expect(page.locator("#hud-toast")).to_contain_text("solar eclipse")
            expect(page.locator("#speed-60")).to_have_attribute("aria-pressed", "true")
            first_date = page.locator("#utc-clock").inner_text().split()[0]

            # Clicking Eclipse again must advance to the following central eclipse.
            page.locator("#jump-next-eclipse").click()
            expect(page.locator("#hud-toast")).to_contain_text("solar eclipse")
            page.wait_for_function(
                "(prev) => (document.querySelector('#utc-clock')?.textContent || '').split(/\\s+/)[0] !== prev",
                arg=first_date,
                timeout=5000,
            )
            page.keyboard.press("Escape")
            H.wait_hidden(page, "#time-popover")
            page.wait_for_timeout(1500)
            H.shot(page, "t1_solar_eclipse")

            # Verify Moon layer was automatically re-enabled in the drawer.
            _open_drawer(page)
            page.locator("#tab-layers").click()
            expect(page.locator("#toggle-moon")).to_have_attribute("aria-checked", "true")
            H.click(page, "#drawer-close-btn")
            H.wait_hidden(page, H.DRAWER)
        finally:
            page.locator("#time-live-btn").click()
            expect(page.locator("#time-live-btn")).to_have_attribute("aria-pressed", "true")


# --------------------------------------------------------------- inspector
class TestInspector:
    def test_select_place_opens_inspector(self, page):
        H.open_place(page, "Tokyo")
        H.hero_ok(page)

    @pytest.mark.live
    def test_hero_image_loads_for_tokyo(self, page):
        H.open_place(page, "Tokyo")
        kind = H.hero_ok(page)
        assert kind == "img", "expected real Wikimedia hero photo to load for Tokyo"
        assert not H.broken_visible_images(page, H.INSPECTOR), "broken <img> visible in inspector"

    def test_hero_fallback_for_open_ocean(self, page):
        H.open_place(page, "0, -140")
        kind = H.hero_ok(page)
        assert kind == "fallback", f"expected Tier-3 orbital fallback for open ocean (0, -140), got {kind!r}"
        expect(page.locator('[data-testid="place-hero-fallback"]')).to_be_visible()
        assert not H.broken_visible_images(page, H.INSPECTOR)
        H.shot(page, "t1_inspector_open_ocean")

    def test_summary_and_close(self, page):
        H.open_place(page, "Paris")
        H.need(page, '[data-testid="place-summary"]', timeout=H.NET_TIMEOUT_MS, visible=True)
        H.need(page, '[data-testid="place-solar-ephemeris"]', timeout=H.NET_TIMEOUT_MS, visible=True)
        H.click(page, "#inspector-close-btn")
        H.wait_hidden(page, H.INSPECTOR)

    def test_overhead_satellite_passes_and_watch(self, page):
        # Hide satellites first so Watch pass must turn them back on in both drawer and globe.
        _open_drawer(page)
        H.click(page, "#toggle-satellites")
        expect(page.locator("#toggle-satellites")).to_have_attribute("aria-checked", "false")
        H.click(page, "#drawer-close-btn")
        H.wait_hidden(page, H.DRAWER)

        H.open_place(page, "Paris")
        section = H.need(page, '[data-testid="place-satellite-passes"]', timeout=H.NET_TIMEOUT_MS, visible=True)
        section.scroll_into_view_if_needed()
        rows = section.locator('[data-testid="place-pass-item"]')
        assert 1 <= rows.count() <= 4, f"expected 1..4 overhead pass rows, got {rows.count()}"

        # Toggle Visible filter and back to All cleanly.
        H.click(page, '[data-testid="pass-filter-visible"]')
        expect(page.locator('[data-testid="pass-filter-visible"]')).to_have_attribute("aria-pressed", "true")
        H.click(page, '[data-testid="pass-filter-all"]')
        expect(page.locator('[data-testid="pass-filter-all"]')).to_have_attribute("aria-pressed", "true")

        # Click Watch on the first pass: simulation jumps, satellites layer turns on, toast announces it.
        watch_btn = section.locator('[data-testid="place-pass-watch-btn"]').first
        watch_btn.click()
        expect(page.locator("#hud-toast")).to_contain_text("Watching", timeout=5000)
        expect(page.locator("#time-live-btn")).to_have_attribute("aria-pressed", "false")
        expect(section.locator(".place-pass-row.is-overhead").first).to_be_visible(timeout=5000)

        # Drawer reflects satellites layer turned back on.
        _open_drawer(page)
        expect(page.locator("#toggle-satellites")).to_have_attribute("aria-checked", "true")
        H.click(page, "#drawer-close-btn")
        H.wait_hidden(page, H.DRAWER)
        section.scroll_into_view_if_needed()
        H.shot(page, "t1_inspector_satellite_passes")

    @pytest.mark.live
    def test_gallery_thumbs(self, page):
        H.open_place(page, "Tokyo")
        H.need(page, '[data-testid="place-gallery"]', timeout=H.NET_TIMEOUT_MS, visible=True)
        thumbs = page.locator('[data-testid="place-gallery-thumb"]')
        assert 1 <= thumbs.count() <= 6, f"expected 1..6 gallery thumbs, got {thumbs.count()}"
        loaded = H.wait_some_image_loaded(page, '[data-testid="place-gallery-thumb"] img')
        assert loaded >= 1, "expected gallery thumbnail images to load"


# -------------------------------------------------------------- place weather
# Open-Meteo sent only the two values the card cannot do without. /api/weather forwards the rest as null.
_SPARSE_FORECAST = {"current": {"temperature_2m": 9.4, "wind_speed_10m": 12.2}}
_SPARSE_ROUTE_BODY = {
    "lat": 48.9, "lon": 2.4, "temperatureC": 9.4, "windSpeedKmh": 12.2, "dailyForecast": [],
    **dict.fromkeys((
        "apparentTempC", "humidityPct", "weatherCode", "cloudCoverPct", "pressureHpa", "windDirectionDeg",
        "observedTimeUtc", "timezone", "timezoneAbbreviation", "utcOffsetSeconds", "isDay",
        "forecastDateLocal", "dailyHighC", "dailyLowC", "sunriseLocal", "sunsetLocal",
    )),
}


class TestPlaceWeather:
    @pytest.mark.parametrize("path", ["route", "direct"])
    def test_values_the_provider_left_out_show_as_unknown(self, make_page, path):
        page = make_page(load=False)
        weather_route = re.compile(r"/api/weather\?")
        if path == "route":
            page.route(weather_route, lambda route: route.fulfill(json=_SPARSE_ROUTE_BODY))
        else:  # the route is down, so the card asks Open-Meteo itself
            page.route(weather_route, lambda route: route.fulfill(status=502, json={"error": "upstream"}))
            page.route(re.compile(r"^https://api\.open-meteo\.com/v1/forecast\?"), lambda route: route.fulfill(
                json=_SPARSE_FORECAST, headers={"access-control-allow-origin": "*"}))
        H.open_app(page)
        H.open_place(page, "Paris")
        strip = page.locator("#weather-strip")
        expect(strip.locator("#weather-temp")).to_have_text("9.4°C", timeout=H.NET_TIMEOUT_MS)
        expect(strip.locator(".weather-cond")).to_have_text("—")
        expect(strip.locator(".weather-feels")).to_have_text("Feels —")
        expect(strip.locator(".weather-meta > span")).to_have_text(
            ["Wind 12 km/h", "·", "Clouds —", "·", "— hPa"])
        expect(strip.locator(".weather-submeta")).to_have_count(0)
        expect(strip.get_by_test_id("weather-forecast")).to_have_count(0)
        strip.scroll_into_view_if_needed()
        H.shot(page, f"t1_place_weather_unknown_{path}")


# ------------------------------------------------------------ recorded place flow
def _number(text: str) -> float:
    return float(re.search(r"-?\d+(?:\.\d+)?", text).group())


class TestRecordedPlaceFlow:
    """Search → place card, through the real /api/ routes and parsers, against recorded providers.

    The expected values come from the raw provider answers in tests/fixtures/providers/, not from the
    routes, so a parser that drops or bends a value fails here. Re-record with
    TERRA_PROVIDERS=record E2E_OFFLINE=0 npm run e2e -- -k TestRecordedPlaceFlow
    """

    def test_card_shows_what_the_providers_sent(self, page):
        with (page.expect_response(re.compile(r"/api/weather\?"), timeout=H.NET_TIMEOUT_MS) as weather_answer,
              page.expect_response(re.compile(r"/api/place-details\?"), timeout=H.NET_TIMEOUT_MS) as details_answer):
            card = H.open_place(page, "Paris")
        if weather_answer.value.headers.get(H.PROVIDERS_HEADER) not in ("replay", "record"):
            pytest.skip("the providers answered live, so there is no recording to compare with")
        forecast = H.recording_used(weather_answer.value, "https://api.open-meteo.com/v1/forecast?")["body"]
        summary = H.recording_used(details_answer.value, "https://en.wikipedia.org/api/rest_v1/page/summary/")["body"]
        now = forecast["current"]

        strip = card.locator("#weather-strip")
        temp = strip.locator("#weather-temp")
        expect(temp).to_have_text(re.compile(r"^-?\d+\.\d°[CF]$"), timeout=H.NET_TIMEOUT_MS)
        fahrenheit = temp.inner_text().endswith("°F")
        to_unit = (lambda c: c * 9 / 5 + 32) if fahrenheit else (lambda c: c)
        assert _number(temp.inner_text()) == pytest.approx(to_unit(now["temperature_2m"]), abs=0.051)
        feels = strip.locator(".weather-feels").inner_text()
        assert _number(feels) == pytest.approx(to_unit(now["apparent_temperature"]), abs=0.51), feels
        meta = strip.locator(".weather-meta").inner_text()
        pressure = re.search(r"(\d+) hPa", meta)
        assert pressure, f"no pressure in {meta!r}"
        assert int(pressure[1]) == pytest.approx(now["surface_pressure"], abs=0.51), meta
        clouds = re.search(r"Clouds (\d+)%", meta)
        assert clouds and int(clouds[1]) == pytest.approx(now["cloud_cover"], abs=0.51), meta
        expect(strip.locator(".weather-cond")).not_to_have_text("—")
        expect(strip.get_by_test_id("weather-forecast").locator(".weather-forecast-row")).to_have_count(
            len(forecast["daily"]["time"]))

        expect(card.locator("#inspector-place-title")).to_have_text("Paris")
        opening = " ".join(summary["extract"].split())[:60]
        expect(card.get_by_test_id("place-summary")).to_contain_text(opening, timeout=H.NET_TIMEOUT_MS)
        strip.scroll_into_view_if_needed()
        H.shot(page, "t1_recorded_place_flow")


def _open_lightbox(page):
    H.open_place(page, "Tokyo")
    H.need(page, '[data-testid="place-gallery-thumb"]', timeout=H.NET_TIMEOUT_MS, visible=True)
    page.locator('[data-testid="place-gallery-thumb"]').first.click()
    H.need(page, H.LIGHTBOX, visible=True)


def _lightbox_img_src(page):
    return page.locator(f"{H.LIGHTBOX} img").first.get_attribute("src")


def _serve_photo(page, url):
    page.route(url, lambda route: route.fulfill(path=H.E2E_DIR.parents[1] / "public/favicon.svg"))


class TestLightbox:
    @pytest.mark.live
    def test_landscape_photo_clears_caption_and_attribution(self, make_page):
        page = make_page(812, 375, mobile=True)
        _open_lightbox(page)
        H.wait_some_image_loaded(page, f"{H.LIGHTBOX} img")
        surfaces = [".photo-lightbox-topbar", ".photo-lightbox-frame", ".photo-lightbox-footer"]
        assert not H.overlaps(page, surfaces)
        assert not H.out_of_viewport(page, surfaces)

    def test_long_place_name_and_caption_fit_mobile(self, make_page):
        page = make_page(320, 568, mobile=True, load=False)
        name = "Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch"
        photo = "https://upload.wikimedia.org/wikipedia/commons/a/ab/Station.jpg"
        page.route("**/api/place-search?q=llanfairpwll", lambda route: route.fulfill(json={"results": [{
            "id": "llanfairpwll", "name": name, "category": "city", "lat": 53.22, "lon": -4.21,
        }]}))
        page.route("**/api/place-details?*", lambda route: route.fulfill(json={"details": {
            "title": name, "photos": [{"thumbUrl": photo, "fullUrl": photo, "caption": f"{name} station"}],
        }}))
        _serve_photo(page, photo)
        H.open_app(page)
        page.locator(H.SEARCH_INPUT).fill("llanfairpwll")
        page.get_by_role("option", name=re.compile(name)).click()
        heading = page.locator(f"{H.INSPECTOR} h2")
        expect(heading).to_have_text(name)
        assert heading.evaluate("el => el.scrollWidth <= el.clientWidth")
        page.get_by_test_id("place-hero-img").click()
        caption = page.locator(".photo-lightbox-caption")
        expect(caption).to_have_text(f"{name} station")
        expect(caption).to_be_in_viewport(ratio=1)
        assert page.locator(".photo-lightbox-shell").evaluate("el => el.scrollWidth <= el.clientWidth")

    def test_hero_opens_working_fallback_when_gallery_fails(self, make_page):
        page = make_page(390, 844, mobile=True, load=False)
        media = "https://upload.wikimedia.org/wikipedia/commons/a/ab/"
        fallback = media + "Summary.jpg"
        broken = media + "Missing.jpg"
        page.route("**/api/place-details?*", lambda route: route.fulfill(json={"details": {
            "title": "Paris", "heroImageUrl": broken, "thumbnailUrl": fallback,
            "photos": [{"thumbUrl": broken, "fullUrl": broken}], "nearby": [],
        }}))
        page.route(broken, lambda route: route.abort())
        _serve_photo(page, fallback)
        H.open_app(page)
        H.open_place(page, "Paris")
        hero = page.get_by_test_id("place-hero-img")
        expect(hero).to_have_attribute("src", fallback)
        expect(hero).to_have_class(re.compile(r"is-loaded"))
        hero.click()
        image = page.locator(f"{H.LIGHTBOX} img")
        expect(image).to_have_attribute("src", fallback)
        expect(image).to_have_class(re.compile(r"is-loaded"))

    @pytest.mark.live
    def test_open_from_gallery(self, page):
        _open_lightbox(page)
        H.need_all(page, ['[data-testid="lightbox-close-btn"]', '[data-testid="lightbox-prev-btn"]', '[data-testid="lightbox-next-btn"]'])
        lb = page.locator(H.LIGHTBOX)
        assert lb.get_attribute("role") == "dialog"
        assert lb.get_attribute("aria-modal") == "true"
        assert H.wait_some_image_loaded(page, f"{H.LIGHTBOX} img") >= 1

    @pytest.mark.live
    def test_escape_closes(self, page):
        _open_lightbox(page)
        page.keyboard.press("Escape")
        H.wait_hidden(page, H.LIGHTBOX)
        assert H.is_visible(page, H.INSPECTOR), "closing lightbox via Escape must keep inspector open"

    @pytest.mark.live
    def test_arrow_keys_navigate(self, page):
        _open_lightbox(page)
        count = page.locator('[data-testid="place-gallery-thumb"]').count()
        assert count >= 2, f"expected >=2 Tokyo gallery photos to test arrow navigation, got {count}"
        a = _lightbox_img_src(page)
        page.keyboard.press("ArrowRight")
        page.wait_for_timeout(200)
        b = _lightbox_img_src(page)
        assert a != b, "ArrowRight should advance the photo"
        page.keyboard.press("ArrowLeft")
        page.wait_for_timeout(200)
        assert _lightbox_img_src(page) == a, "ArrowLeft should go back"

    @pytest.mark.live
    def test_buttons_navigate_and_close(self, page):
        _open_lightbox(page)
        count = page.locator('[data-testid="place-gallery-thumb"]').count()
        assert count >= 2, f"expected >=2 Tokyo gallery photos to test button navigation, got {count}"
        a = _lightbox_img_src(page)
        page.locator('[data-testid="lightbox-next-btn"]').click()
        page.wait_for_timeout(200)
        assert _lightbox_img_src(page) != a
        page.locator('[data-testid="lightbox-prev-btn"]').click()
        page.wait_for_timeout(200)
        assert _lightbox_img_src(page) == a
        H.click(page, '[data-testid="lightbox-close-btn"]')
        H.wait_hidden(page, H.LIGHTBOX)


# ------------------------------------------------------------ measure banner
def _start_measure(page):
    H.click(page, "#tools-menu-btn")
    H.need(page, "#tools-popover", visible=True)
    page.locator("#measure-tool-btn").click()


class TestMeasureBanner:
    def test_banner_appears(self, page):
        _start_measure(page)
        H.need(page, "#measure-banner", visible=True)
        H.shot(page, "t1_measure_banner")

    def test_cancel_hides_banner(self, page):
        _start_measure(page)
        H.need(page, "#measure-banner", visible=True)
        H.click(page, "#measure-banner-cancel-btn")
        H.wait_hidden(page, "#measure-banner")

    def test_banner_on_mobile(self, make_page):
        page = make_page(390, 844, mobile=True)
        _start_measure(page)
        H.need(page, "#measure-banner", visible=True)
        assert not H.out_of_viewport(page, ["#measure-banner"])
        H.shot(page, "t1_measure_banner_390x844")

    def test_elevation_profile_and_scrubbing(self, make_page):
        page = make_page(1280, 800, path="/?debug")
        page.wait_for_function("() => window.__terra?.state().ready", timeout=H.APP_READY_TIMEOUT_MS)
        page.evaluate(
            """async () => {
                __terra.freeze('2026-06-21T16:30:00Z');
                await __terra.act('startMeasurement', { lat: -12.0464, lon: -77.0428, label: 'Lima' });
                await __terra.act('dropMeasurementPoint', { lat: -22.9068, lon: -43.1729, label: 'Rio' });
                await __terra.act('restoreViewState', { lat: -18, lon: -60, altKm: 6200 });
                await __terra.idle();
            }"""
        )
        profile = H.need(page, "#measure-elevation-profile", visible=True)
        svg = H.need(page, "#measure-elevation-svg", visible=True)
        readout = profile.get_by_test_id("elevation-profile-readout")
        extrema = profile.get_by_test_id("elevation-profile-extrema")

        expect(extrema).to_contain_text(re.compile(r"Peak \+[1-9],?\d* m"))
        idle_text = readout.inner_text()
        assert "Land" in idle_text or "Ocean" in idle_text, idle_text

        # Hover over the Andean cordillera segment (~20% along Lima -> Rio) to scrub the 3D arc
        box = svg.bounding_box()
        assert box is not None and box["width"] > 100
        page.mouse.move(box["x"] + box["width"] * 0.2, box["y"] + box["height"] * 0.5)
        expect(readout).to_have_class(re.compile(r"is-scrubbing"))
        expect(readout).to_contain_text(re.compile(r"km · [+\u2212]?\d[\d,]* m · (Land|Ocean)"))
        expect(svg.locator(".elevation-cursor")).to_be_visible()
        page.wait_for_timeout(250)
        assert not H.overlaps(page), f"overlapping HUD surfaces: {H.overlaps(page)}"
        assert not H.out_of_viewport(page), f"clipped HUD surfaces: {H.out_of_viewport(page)}"
        H.shot(page, "t1_measure_elevation_profile")

        # Leaving the chart restores the idle summary and clears the cursor
        page.mouse.move(10, 10)
        expect(readout).not_to_have_class(re.compile(r"is-scrubbing"))
        expect(svg.locator(".elevation-cursor")).to_have_count(0)

    def test_a_route_starts_at_the_height_and_the_name_on_the_card(self, make_page):
        page = make_page(1280, 800, path="/?debug")
        page.wait_for_function("() => window.__terra?.state().ready", timeout=H.APP_READY_TIMEOUT_MS)

        def measure_to_delhi(*start):
            page.evaluate("async (start) => { await __terra.act(...start); await __terra.idle(); }", list(start))
            H.click(page, "#inspector-measure-btn")
            page.evaluate("() => __terra.act('dropMeasurementPoint', { lat: 28.6139, lon: 77.209, label: 'Delhi' })")

        # The map averages 20 km, so on its own it has Everest at 5,900 m.
        measure_to_delhi("focusLocation", "everest")
        expect(page.locator(".inspector-title")).to_have_text("Mount Everest & Himalayas → Delhi")
        expect(page.get_by_test_id("elevation-profile-extrema")).to_contain_text("Peak +8,849 m")

        # 30 km away is not on the summit, and says so.
        measure_to_delhi("inspectSurfacePoint", 27.7, 86.925)
        expect(page.locator(".inspector-title")).to_have_text("Near Mount Everest & Himalayas → Delhi")
        expect(page.get_by_test_id("elevation-profile-extrema")).not_to_contain_text("8,849")


# ------------------------------------------------------------------ zen mode
def _enter_zen(page):
    H.click(page, "#tools-menu-btn")
    H.need(page, "#tools-popover", visible=True)
    page.locator("#zen-mode-btn").click()
    H.need(page, "#exit-zen-btn", visible=True)


class TestZenMode:
    def test_zen_hides_hud(self, page):
        _enter_zen(page)
        for s in (H.SEARCH_CAPSULE, H.ACTION_PILL, H.TIME_PILL):
            assert not H.is_visible(page, s), f"{s} should hide in zen mode"
        H.shot(page, "t1_zen")

    def test_exit_button_restores(self, page):
        _enter_zen(page)
        page.locator("#exit-zen-btn").click()
        H.wait_visible(page, H.ACTION_PILL)
        assert not H.is_visible(page, "#exit-zen-btn")

    def test_h_key_toggles(self, page):
        page.locator("#terra-canvas-host").click(position={"x": 700, "y": 450})
        page.keyboard.press("h")
        H.need(page, "#exit-zen-btn", visible=True)
        page.keyboard.press("h")
        H.wait_visible(page, H.ACTION_PILL)
