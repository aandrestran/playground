"""Tier 3 — cross-feature interactions: overlay mutual exclusion, full Escape
cascade (Lightbox → Zen → Search → Overlay → Measure → Selection),
drawer↔inspector exclusion at ≤1024px."""
import pytest
from playwright.sync_api import expect

import helpers as H

pytestmark = pytest.mark.tier3

TRANSIENT_OPENERS = {
    "views": ("#views-menu-btn", "#views-popover"),
    "tools": ("#tools-menu-btn", "#tools-popover"),
    "time": ("#time-expand-btn", "#time-popover"),
}

ALL_OPENERS = {
    **TRANSIENT_OPENERS,
    "layers": ("#toggle-controls-btn", H.DRAWER),
}


def _open(page, key):
    btn, pop = ALL_OPENERS[key]
    H.click(page, btn)
    H.need(page, pop, visible=True)


ALL_PAIRS = [(a, b) for a in ALL_OPENERS for b in ALL_OPENERS if a != b]


@pytest.mark.parametrize("first,second", ALL_PAIRS, ids=[f"{a}->{b}" for a, b in ALL_PAIRS])
def test_opening_overlay_closes_others(page, first, second):
    _open(page, first)
    _open(page, second)
    page.wait_for_timeout(200)
    assert not H.is_visible(page, ALL_OPENERS[first][1]), f"{ALL_OPENERS[first][1]} still open after opening {second}"


@pytest.mark.parametrize("key", list(ALL_OPENERS))
def test_overlay_closes_search_results(page, key):
    H.search(page, "Tokyo")
    _open(page, key)
    page.wait_for_timeout(200)
    assert not H.is_visible(page, H.SEARCH_ITEM), f"search results still open after opening {key}"


@pytest.mark.parametrize("key", list(TRANSIENT_OPENERS))
def test_search_focus_closes_transient_popover(page, key):
    _open(page, key)
    H.search(page, "Paris")
    page.wait_for_timeout(200)
    assert not H.is_visible(page, TRANSIENT_OPENERS[key][1]), f"{TRANSIENT_OPENERS[key][1]} still open while searching"


@pytest.mark.parametrize("key", list(ALL_OPENERS))
def test_escape_closes_overlay(page, key):
    _open(page, key)
    page.keyboard.press("Escape")
    H.wait_hidden(page, ALL_OPENERS[key][1])


@pytest.mark.parametrize("key", list(TRANSIENT_OPENERS))
def test_canvas_click_dismisses_transient_popover(page, key):
    _open(page, key)
    vw, vh = page.viewport_size["width"], page.viewport_size["height"]
    page.mouse.click(vw // 2, vh // 2)
    H.wait_hidden(page, TRANSIENT_OPENERS[key][1])


@pytest.mark.live
def test_escape_cascade_lightbox_then_inspector(page):
    H.open_place(page, "Tokyo")
    H.need(page, '[data-testid="place-gallery-thumb"]', timeout=H.NET_TIMEOUT_MS, visible=True)
    page.locator('[data-testid="place-gallery-thumb"]').first.click()
    H.need(page, H.LIGHTBOX, visible=True)
    # Pressing 'h' while lightbox is open must not activate zen behind the modal
    page.keyboard.press("h")
    assert not H.is_visible(page, "#exit-zen-btn")
    # 1st Escape: closes Lightbox only
    page.keyboard.press("Escape")
    H.wait_hidden(page, H.LIGHTBOX)
    assert H.is_visible(page, H.INSPECTOR), "first Escape must close only the lightbox"
    # 2nd Escape: closes Inspector selection
    page.keyboard.press("Escape")
    H.wait_hidden(page, H.INSPECTOR)


def test_escape_cascade_zen_overlay_measure(page):
    """Verify Escape peeling order: Zen → Overlay → Measure."""
    H.click(page, "#tools-menu-btn")
    H.need(page, "#tools-popover", visible=True)
    page.locator("#measure-tool-btn").click()
    H.need(page, "#measure-banner", visible=True)
    H.click(page, "#views-menu-btn")
    H.need(page, "#views-popover", visible=True)
    page.keyboard.press("h")
    H.need(page, "#exit-zen-btn", visible=True)

    # 1. Escape exits Zen first (Views popover + Measure banner restored)
    page.keyboard.press("Escape")
    H.wait_hidden(page, "#exit-zen-btn")
    H.wait_visible(page, "#views-popover")
    assert H.is_visible(page, "#measure-banner")

    # 2. Escape closes Overlay (Views popover) next
    page.keyboard.press("Escape")
    H.wait_hidden(page, "#views-popover")
    assert H.is_visible(page, "#measure-banner")

    # 3. Escape cancels Measure last
    page.keyboard.press("Escape")
    H.wait_hidden(page, "#measure-banner")


def test_escape_cascade_zen_overlay_selection(page):
    """Verify Escape peeling order: Zen → Overlay → Selection."""
    H.open_place(page, "Paris")
    H.click(page, "#views-menu-btn")
    H.need(page, "#views-popover", visible=True)
    page.keyboard.press("h")
    H.need(page, "#exit-zen-btn", visible=True)

    # 1. Escape exits Zen first (Views popover + Inspector restored)
    page.keyboard.press("Escape")
    H.wait_hidden(page, "#exit-zen-btn")
    H.wait_visible(page, "#views-popover")
    assert H.is_visible(page, H.INSPECTOR)

    # 2. Escape closes Overlay (Views popover) next
    page.keyboard.press("Escape")
    H.wait_hidden(page, "#views-popover")
    assert H.is_visible(page, H.INSPECTOR)

    # 3. Escape clears Selection (Inspector) last
    page.keyboard.press("Escape")
    H.wait_hidden(page, H.INSPECTOR)


def test_escape_cascade_search_before_inspector(page):
    H.open_place(page, "Paris")
    H.search(page, "Tokyo")
    page.keyboard.press("Escape")
    page.wait_for_timeout(200)
    assert not H.is_visible(page, H.SEARCH_ITEM), "Escape should close search results first"
    assert H.is_visible(page, H.INSPECTOR), "inspector must survive the first Escape"


def test_escape_exits_zen_first(page):
    H.open_place(page, "Paris")
    H.click(page, "#tools-menu-btn")
    H.need(page, "#tools-popover", visible=True)
    page.locator("#zen-mode-btn").click()
    H.need(page, "#exit-zen-btn", visible=True)
    page.keyboard.press("Escape")
    H.wait_visible(page, H.ACTION_PILL)
    assert not H.is_visible(page, "#exit-zen-btn")
    assert H.is_visible(page, H.INSPECTOR), "exiting Zen via Escape must preserve underlying inspector"


def test_escape_cancels_measure(page):
    H.click(page, "#tools-menu-btn")
    H.need(page, "#tools-popover", visible=True)
    page.locator("#measure-tool-btn").click()
    H.need(page, "#measure-banner", visible=True)
    page.keyboard.press("Escape")
    H.wait_hidden(page, "#measure-banner")


def test_inspector_measure_button_shows_banner(page):
    H.open_place(page, "Tokyo")
    H.click(page, "#inspector-measure-btn")
    H.need(page, "#measure-banner", visible=True)
    H.click(page, "#measure-banner-cancel-btn")
    H.wait_hidden(page, "#measure-banner")


@pytest.mark.live
def test_lightbox_modal_blocks_search_shortcut(page):
    """Regression (#26/#27 P1): '/' and Ctrl+K must not escape PhotoLightbox modal."""
    H.open_place(page, "Tokyo")
    H.need(page, '[data-testid="place-gallery-thumb"]', timeout=H.NET_TIMEOUT_MS, visible=True)
    page.locator('[data-testid="place-gallery-thumb"]').first.click()
    H.need(page, H.LIGHTBOX, visible=True)

    for key in ("/", "Control+k"):
        page.keyboard.press(key)
        page.wait_for_timeout(150)
        assert H.is_visible(page, H.LIGHTBOX), f"{key} should not close lightbox"
        active_id = page.evaluate("() => document.activeElement?.id || ''")
        assert active_id != "global-search-input", f"{key} stole focus out of lightbox into search input"
        assert not H.is_visible(page, H.SEARCH_LIST), f"{key} opened search dropdown behind lightbox"

    # Closing lightbox via Escape must reveal the preserved InspectorCard
    page.keyboard.press("Escape")
    H.wait_hidden(page, H.LIGHTBOX)
    assert H.is_visible(page, H.INSPECTOR), "inspector must remain preserved after lightbox closes"


NARROW = [("1024x768", (1024, 768)), ("390x844", (390, 844)), ("375x667", (375, 667))]


@pytest.mark.parametrize("name,wh", NARROW, ids=[n for n, _ in NARROW])
def test_inspector_closes_drawer_narrow(make_page, name, wh):
    page = make_page(*wh, mobile=wh[0] < 768)
    H.click(page, "#toggle-controls-btn")
    H.need(page, H.DRAWER, visible=True)
    H.open_place(page, "Tokyo")
    page.wait_for_timeout(300)
    assert not (H.is_visible(page, H.DRAWER) and H.is_visible(page, H.INSPECTOR)), \
        f"[{name}] drawer and inspector visible together"


@pytest.mark.parametrize("name,wh", NARROW, ids=[n for n, _ in NARROW])
def test_drawer_closes_inspector_narrow(make_page, name, wh):
    page = make_page(*wh, mobile=wh[0] < 768)
    H.open_place(page, "Paris")
    H.click(page, "#toggle-controls-btn")
    H.need(page, H.DRAWER, visible=True)
    page.wait_for_timeout(300)
    assert not H.is_visible(page, H.INSPECTOR), f"[{name}] inspector still visible after opening drawer"


@pytest.mark.parametrize("name,wh", NARROW, ids=[n for n, _ in NARROW])
def test_search_closes_drawer_narrow(make_page, name, wh):
    """Regression (#26/#27 P1): focusing/typing in search at <=1024px dismisses ControlDrawer with 0 overlap."""
    page = make_page(*wh, mobile=wh[0] < 768)
    H.click(page, "#toggle-controls-btn")
    H.need(page, H.DRAWER, visible=True)
    H.search(page, "Tokyo")
    page.wait_for_timeout(250)
    assert not H.is_visible(page, H.DRAWER), f"[{name}] drawer stayed open under search dropdown"
    bad = H.overlaps(page)
    assert not bad, f"[{name}] overlapping HUD surfaces after Drawer->Search: {bad}"


def test_resize_to_mobile_keeps_search_and_dismisses_drawer(page):
    _open(page, "layers")
    H.search(page, "Tokyo")
    H.wait_visible(page, H.DRAWER)
    original = page.viewport_size
    try:
        page.set_viewport_size({"width": 390, "height": 844})
        expect(page.locator(H.DRAWER)).to_be_hidden()
        expect(page.locator(H.SEARCH_INPUT)).to_be_focused()
        expect(page.locator(H.SEARCH_INPUT)).to_have_value("Tokyo")
        expect(page.locator(H.SEARCH_LIST)).to_be_visible()
        assert not H.overlaps(page)
    finally:
        page.set_viewport_size(original)


@pytest.mark.parametrize("tab,item,title", [
    ("satellites", "#sat-item-25544", "International Space Station"),
    ("events", "#first-event-item", "Sample Storm"),
], ids=["satellite", "event"])
def test_mobile_reselect_reveals_inspector(make_page, tab, item, title):
    page = make_page(390, 844, mobile=True, load=False)
    page.route("**/api/planetary-events", lambda route: route.fulfill(json={
        "earthquakes": [],
        "naturalEvents": [{
            "id": "sample-storm", "title": "Sample Storm", "category": "severeStorms",
            "lat": 9, "lon": -120,
        }],
    }))
    H.open_app(page)
    for _ in range(2):
        _open(page, "layers")
        H.click(page, f"#tab-{tab}")
        H.click(page, item)
        expect(page.locator(H.DRAWER)).to_be_hidden()
        expect(page.locator(f"{H.INSPECTOR} h2")).to_contain_text(title)


def test_mobile_drawer_tab_starts_at_top(make_page):
    page = make_page(375, 667, mobile=True)
    _open(page, "layers")
    H.click(page, "#layers-advanced-toggle")
    page.locator("#toggle-ecliptic-tilt").scroll_into_view_if_needed()
    assert page.locator("#panel-layers").evaluate("panel => panel.scrollTop") > 0
    H.click(page, "#tab-satellites")
    expect(page.locator("#panel-satellites")).to_have_js_property("scrollTop", 0)


def test_keyboard_choice_survives_late_global_places(page):
    # Hold the global tier until a local satellite is explicitly highlighted.
    pattern = "**/api/place-search?q=nasa"
    pending = []
    page.route(pattern, lambda route: pending.append(route))
    try:
        field = page.locator(H.SEARCH_INPUT)
        with page.expect_request(pattern):
            field.fill("NASA")
        field.press("ArrowDown")
        field.press("ArrowDown")
        selected = page.get_by_role("option", selected=True)
        expect(selected).to_contain_text("Hubble")
        # Insert enough rows to move the selected satellite out of view without scrolling.
        places = [
            {"id": f"nasa-{i}", "name": f"NASA Center {i}", "category": "landmark",
             "lat": 29 + i, "lon": -90 + i, "country": "United States"}
            for i in range(8)
        ]
        pending[0].fulfill(json={"query": "nasa", "results": places})
        expect(page.get_by_role("option", name="NASA Center 7")).to_be_visible()
        expect(selected).to_contain_text("Hubble")
        expect(selected).to_be_in_viewport(ratio=1)
        expect(field).to_have_attribute("aria-activedescendant", selected.get_attribute("id"))
        field.press("Enter")
        expect(page.locator(f"{H.INSPECTOR} h2")).to_contain_text("Hubble")
    finally:
        page.unroute(pattern)


def test_keyboard_can_clear_recent_searches(page):
    H.open_place(page, "Paris")
    page.keyboard.press("/")
    clear = page.get_by_role("button", name="Clear recent searches")
    expect(clear).to_be_visible()
    page.keyboard.press("Tab")
    expect(clear).to_be_focused()
    page.keyboard.press("Enter")
    expect(clear).to_have_count(0)
    expect(page.locator(H.SEARCH_INPUT)).to_be_focused()
    expect(page.get_by_role("option", selected=True)).to_be_in_viewport()


def test_weather_unit_persists_across_places(page):
    H.open_place(page, "Tokyo")
    tog = H.need(page, "#weather-unit-toggle", timeout=H.NET_TIMEOUT_MS, visible=True)
    # Wait for weather to resolve (either live #weather-temp or graceful unavailable state)
    page.wait_for_function(
        """() => {
            const t = document.querySelector('#weather-temp');
            if (t && /\\d/.test(t.textContent || '')) return true;
            const s = document.querySelector('#weather-strip');
            return !!(s && /unavailable/i.test(s.textContent || ''));
        }""",
        timeout=H.NET_TIMEOUT_MS,
    )
    pressed_before = tog.get_attribute("aria-pressed")
    tog.click()
    page.wait_for_timeout(200)
    pressed_after = tog.get_attribute("aria-pressed")
    assert pressed_after != pressed_before, "weather unit toggle should flip aria-pressed"

    has_temp_1 = H.is_visible(page, "#weather-temp")
    unit1 = ("F" if "°F" in page.locator("#weather-temp").inner_text() else "C") if has_temp_1 else None

    H.open_place(page, "Paris")
    tog2 = H.need(page, "#weather-unit-toggle", timeout=H.NET_TIMEOUT_MS, visible=True)
    assert tog2.get_attribute("aria-pressed") == pressed_after, "weather unit toggle should persist across places"
    if has_temp_1:
        page.wait_for_function(
            """() => {
                const t = document.querySelector('#weather-temp');
                if (t && /\\d/.test(t.textContent || '')) return true;
                const s = document.querySelector('#weather-strip');
                return !!(s && /unavailable/i.test(s.textContent || ''));
            }""",
            timeout=H.NET_TIMEOUT_MS,
        )
        if H.is_visible(page, "#weather-temp"):
            unit2 = "F" if "°F" in page.locator("#weather-temp").inner_text() else "C"
            assert unit1 == unit2, f"temperature unit should persist ({unit1} != {unit2})"
    # Restore to default °C
    if tog2.get_attribute("aria-pressed") == "true":
        tog2.click()


@pytest.mark.live
def test_nearby_item_switches_place(page):
    H.open_place(page, "Paris")
    item = H.need(page, '[data-testid="place-nearby-item"]', timeout=H.NET_TIMEOUT_MS, visible=True)
    title = item.locator(".place-nearby-title").inner_text()
    item.click()
    heading = page.locator(f"{H.INSPECTOR} h2")
    expect(heading).to_have_text(title)
    expect(heading).to_be_in_viewport(ratio=1)
    assert not page.page_errors
