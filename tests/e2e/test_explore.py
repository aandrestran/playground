"""Saved places, guided journeys and opt-in geographic layers."""
import re

import pytest
from playwright.sync_api import expect

import helpers as H

pytestmark = pytest.mark.tier3


def _open_explore(page):
    page.locator("#toggle-controls-btn").click()
    page.locator("#tab-explore").click()
    expect(page.locator("#panel-explore")).to_be_visible()
    assert not H.overlaps(page)
    assert not H.out_of_viewport(page)


def _open_local_app(make_page, width=1280, height=800, *, blocked_storage=False, path="/"):
    page = make_page(width, height, mobile=width < 768, load=False)
    if blocked_storage:
        page.add_init_script("""Object.defineProperty(window, 'localStorage', {
          get() { throw new DOMException('Storage blocked', 'SecurityError'); }
        })""")
    # Keep live data changes out of the navigation and layout checks.
    page.route("**/api/*", lambda route: route.abort())
    page.route("https://**/*", lambda route: route.abort() if not route.request.url.startswith(H.BASE_URL) else route.fallback())
    H.open_app(page, path)
    return page


NEAR_TARGET = re.compile(r"^0\.\d+° [NS], 1(?:39|40)\.\d+° W$")
COORDS = re.compile(r"^(\d+\.\d+)° ([NS]), (\d+\.\d+)° ([EW])$")


def _tap_coords(canvas, coords, x, y):
    """Tap the globe and return the (lat, lon) the card shows for it."""
    before = coords.inner_text()
    canvas.tap(position={"x": x, "y": y})
    expect(coords).not_to_have_text(before)
    lat, ns, lon, ew = COORDS.match(coords.inner_text()).groups()
    return float(lat) * (1 if ns == "N" else -1), float(lon) * (1 if ew == "E" else -1)


@pytest.mark.parametrize("motion", ["no-preference", "reduce"])
def test_mobile_fly_closer_keeps_an_unnamed_point_pickable_above_the_card(make_page, motion):
    page = _open_local_app(make_page, 375, 667, path="/#lat=0&lon=-140&alt=6000")
    page.emulate_media(reduced_motion=motion)
    canvas = page.locator("#terra-canvas-host canvas").first
    canvas.tap(position={"x": 187, "y": 333})
    coords = page.locator(".place-fallback-coords")
    expect(coords).to_have_text(NEAR_TARGET)
    original = coords.inner_text()
    page.locator("#inspector-zoom-btn").tap()
    if motion == "no-preference":
        page.wait_for_timeout(900)  # The globe glides clear of the card.
    # Tap a few pixels beside the pin. The longitude should change slightly.
    # A camera still centered behind the card picks a different latitude here.
    y = page.locator(H.INSPECTOR).evaluate("el => (innerHeight - el.offsetHeight) / 2")
    canvas.tap(position={"x": 194, "y": y})
    expect(coords).not_to_have_text(original)
    expect(coords).to_have_text(NEAR_TARGET)
    assert not page.page_errors


def test_mobile_taps_beside_a_framed_point_leave_the_globe_still(make_page):
    page = _open_local_app(make_page, 375, 667, path="/#lat=0&lon=-140&alt=6000")
    canvas = page.locator("#terra-canvas-host canvas").first
    canvas.tap(position={"x": 187, "y": 333})
    coords = page.locator(".place-fallback-coords")
    expect(coords).to_have_text(NEAR_TARGET)
    page.locator("#inspector-zoom-btn").tap()
    page.wait_for_timeout(2000)  # The flight ends with the point above the card.
    pin_y = page.locator(H.INSPECTOR).evaluate("el => (innerHeight - el.offsetHeight) / 2")
    first = _tap_coords(canvas, coords, 187, pin_y + 50)
    # Give a globe that recenters behind the card time to arrive before tapping again.
    page.wait_for_timeout(900)
    _tap_coords(canvas, coords, 187, pin_y - 30)
    page.wait_for_timeout(900)
    again = _tap_coords(canvas, coords, 187, pin_y + 50)
    assert again == pytest.approx(first, abs=0.05)
    assert not page.page_errors


def test_global_bookmark_reopens_when_search_is_unavailable(make_page):
    page = _open_local_app(make_page)
    pattern = "**/api/place-search?q=ushuaia"
    page.route(pattern, lambda route: route.fulfill(json={"results": [{
        "id": "global-ushuaia", "name": "Ushuaia", "wikiTitle": "Ushuaia", "category": "city",
        "lat": -54.8, "lon": -68.3, "country": "Argentina", "countryCode": "AR",
    }]}))
    page.locator(H.SEARCH_INPUT).fill("Ushuaia")
    page.get_by_role("option", name="Ushuaia").click()
    page.locator("#bookmark-place-btn").click()
    expect(page.get_by_text("Saved to Layers → Explore")).to_be_visible()
    page.unroute(pattern)
    H.open_app(page)
    _open_explore(page)
    page.locator(".saved-places .explore-place-label").click()
    expect(page.locator("#inspector-card h2")).to_have_text("Ushuaia")
    expect(page.locator("#bookmark-place-btn")).to_have_attribute("aria-pressed", "true")
    page.get_by_role("button", name="Remove Ushuaia from saved places").click()
    expect(page.locator("#bookmark-place-btn")).to_have_attribute("aria-pressed", "false")
    assert not page.page_errors


def test_bookmark_storage_failure_preserves_the_place_in_this_tab(make_page):
    page = _open_local_app(make_page, blocked_storage=True)
    H.open_place(page, "Tokyo")
    page.locator("#bookmark-place-btn").click()
    expect(page.get_by_text("Saved in this tab only")).to_be_visible()
    page.locator("#inspector-close-btn").click()
    _open_explore(page)
    page.locator(".saved-places .explore-place-label").click()
    expect(page.locator("#inspector-card h2")).to_have_text("Tokyo")
    H.open_app(page)
    _open_explore(page)
    expect(page.locator(".explore-empty")).to_be_visible()
    assert not page.page_errors


SAVED_GOLD = "rgb(245, 158, 11)"


def test_a_saved_place_stays_gold_under_the_pointer(make_page):
    """iPhone Safari keeps hover after a tap, so the saved color must win over hover."""
    page = _open_local_app(make_page)
    H.open_place(page, "Tokyo")
    bookmark = page.locator("#bookmark-place-btn")
    bookmark.click()
    expect(bookmark).to_have_attribute("aria-pressed", "true")
    expect(bookmark).to_have_css("color", SAVED_GOLD)
    page.locator("#inspector-close-btn").click()
    _open_explore(page)
    remove = page.get_by_role("button", name="Remove Tokyo from saved places")
    remove.hover()
    expect(remove).to_have_css("color", SAVED_GOLD)
    assert not page.page_errors


def test_mobile_bookmarks_survive_a_reload_and_reopen_the_place(make_page):
    page = _open_local_app(make_page, 390, 844)
    H.open_place(page, "Tokyo")
    bookmark = page.locator("#bookmark-place-btn")
    expect(bookmark).to_have_attribute("aria-pressed", "false")
    bookmark.tap()
    expect(bookmark).to_have_attribute("aria-pressed", "true")
    page.locator("#inspector-close-btn").tap()
    H.open_place(page, "0, -140")
    expect(bookmark).to_have_attribute("aria-pressed", "false")
    bookmark.tap()
    page.reload(wait_until="domcontentloaded")
    _open_explore(page)
    saved = page.get_by_role("list", name="Saved places")
    expect(saved.get_by_role("listitem")).to_have_count(2)
    H.shot(page, "explore_saved_mobile")
    saved.get_by_role("button", name="Tokyo", exact=False).first.tap()
    expect(page.locator(H.DRAWER)).to_be_hidden()
    expect(page.locator("#inspector-card h2")).to_contain_text("Tokyo")
    expect(bookmark).to_have_attribute("aria-pressed", "true")
    _open_explore(page)
    saved.get_by_role("button", name="Remove Tokyo from saved places").tap()
    expect(saved.get_by_role("listitem")).to_have_count(1)
    saved.get_by_role("listitem").first.get_by_role("button").first.tap()
    expect(page.locator("#inspector-card h2")).to_contain_text("140.0000° W")
    bookmark.tap()
    page.reload(wait_until="domcontentloaded")
    _open_explore(page)
    expect(page.locator(".explore-empty")).to_be_visible()
    assert not page.page_errors


def test_journey_keyboard_navigation_and_finish(make_page):
    page = _open_local_app(make_page)
    page.locator("#toggle-controls-btn").click()
    page.locator("#tab-layers").press("ArrowRight")
    expect(page.locator("#tab-explore")).to_be_focused()
    expect(page.locator("#tab-explore")).to_have_attribute("aria-selected", "true")
    page.locator("#journey-pacific").press("Enter")
    guide = page.get_by_role("region", name="Guided journey")
    title = page.locator("#inspector-card h2")
    expect(page.locator(H.DRAWER)).to_be_hidden()
    expect(title).to_have_text("Mount Fuji")
    expect(guide).to_contain_text("Stop 1 of 3")
    expect(guide.get_by_role("button", name="Back")).to_be_disabled()
    expect(guide.get_by_role("button", name="Next stop")).to_be_focused()
    expect(guide.get_by_role("button", name="Next stop")).to_have_accessible_description(
        re.compile(r"Mount Fuji.*Ring of Fire.*Stop 1 of 3.*Honshu")
    )
    page.keyboard.press("Enter")
    expect(title).to_contain_text("Mariana Trench")
    expect(guide).to_contain_text("Stop 2 of 3")
    guide.get_by_role("button", name="Back").click()
    expect(title).to_have_text("Mount Fuji")
    guide.get_by_role("button", name="Next stop").click()
    expect(title).to_contain_text("Mariana Trench")
    guide.get_by_role("button", name="Next stop").click()
    expect(title).to_contain_text("Andes")
    expect(guide).to_contain_text("Stop 3 of 3")
    H.shot(page, "explore_guide_desktop")
    guide.get_by_role("button", name="Finish").click()
    expect(guide).to_have_count(0)
    expect(title).to_contain_text("Andes")
    expect(page.locator("#bookmark-place-btn")).to_be_focused()
    assert not page.page_errors


def test_mobile_journey_survives_saving_and_ends_on_new_selection(make_page):
    page = _open_local_app(make_page, 320, 568)
    _open_explore(page)
    page.locator("#journey-latitude").tap()
    guide = page.get_by_role("region", name="Guided journey")
    expect(page.locator("#inspector-card h2")).to_contain_text("Svalbard")
    page.locator("#bookmark-place-btn").tap()
    expect(guide).to_contain_text("Stop 1 of 3")
    guide.get_by_role("button", name="Next stop").tap()
    expect(page.locator("#inspector-card h2")).to_contain_text("Richat Structure")
    assert not H.out_of_viewport(page)
    assert not H.overlaps(page)
    assert page.locator(H.INSPECTOR).evaluate("el => el.scrollWidth <= el.clientWidth")
    H.shot(page, "explore_guide_mobile")
    page.set_viewport_size({"width": 667, "height": 320})
    expect(guide).to_be_visible()
    assert page.locator(H.INSPECTOR).evaluate("el => el.getBoundingClientRect().right < 0.6 * innerWidth")
    expect(guide.get_by_role("button", name="Next stop")).to_be_in_viewport(ratio=1)
    guide.get_by_role("button", name="Next stop").tap()
    expect(guide).to_contain_text("Stop 3 of 3")
    expect(guide.get_by_role("button", name="Finish")).to_be_in_viewport(ratio=1)
    page.locator("#bookmark-place-btn").tap()
    expect(page.locator("#hud-toast")).to_be_visible()
    assert not H.overlaps(page, [H.INSPECTOR, "#hud-toast"])
    assert not H.out_of_viewport(page, ["#hud-toast"])
    assert not H.out_of_viewport(page)
    assert not H.overlaps(page)
    H.shot(page, "explore_guide_landscape")
    page.set_viewport_size({"width": 320, "height": 568})
    H.open_place(page, "Tokyo")
    expect(guide).to_have_count(0)
    _open_explore(page)
    page.locator("#journey-spaceports").tap()
    expect(guide).to_contain_text("Routes to space")
    guide.get_by_role("button", name="End journey").tap()
    expect(guide).to_have_count(0)
    expect(page.locator("#inspector-card h2")).to_contain_text("Kourou")
    assert not page.page_errors


def test_rotating_to_short_landscape_keeps_journey_actions_visible(make_page):
    page = _open_local_app(make_page, 320, 568)
    _open_explore(page)
    page.locator("#journey-pacific").tap()
    next_stop = page.get_by_role("button", name="Next stop")
    expect(next_stop).to_be_focused()
    # Leave room for the browser toolbar in landscape. Rotating does not
    # refocus the button, so an overflowing guide will clip its last row.
    page.set_viewport_size({"width": 568, "height": 264})
    expect(next_stop).to_be_in_viewport(ratio=1)
    expect(page.locator("#bookmark-place-btn")).to_be_in_viewport(ratio=1)
    next_stop.tap()
    expect(page.locator("#inspector-place-title")).to_contain_text("Mariana Trench")
    expect(page.get_by_role("button", name="Back")).to_be_in_viewport(ratio=1)
    assert not H.overlaps(page)


def test_landscape_views_respects_safe_areas_beside_the_inspector(make_page):
    page = _open_local_app(make_page, 360, 780)
    _open_explore(page)
    page.locator("#journey-pacific").tap()
    expect(page.locator("#inspector-place-title")).to_have_text("Mount Fuji")
    page.set_viewport_size({"width": 780, "height": 360})
    # Headless browsers report zero safe-area insets, even with touch enabled.
    page.add_style_tag(content=""":root {
        --hud-safe-left: 50px;
        --hud-safe-right: 50px;
        --hud-safe-bottom: 21px;
    }""")
    page.locator("#views-menu-btn").tap()
    views = page.locator("#views-popover")
    expect(views).to_have_css("opacity", "1")
    expect(page.locator("#inspector-close-btn")).to_be_visible()
    assert not H.overlaps(page)
    assert not H.out_of_viewport(page)
    assert views.evaluate("el => el.scrollWidth <= el.clientWidth")
    page.locator("#inspector-close-btn").tap()
    expect(page.locator(H.INSPECTOR)).to_be_hidden()


def test_geographic_layers_are_optional_and_load_the_atlas_once(make_page):
    page = _open_local_app(make_page)
    page.locator("#toggle-controls-btn").click()
    borders = page.locator("#toggle-country-borders")
    grid = page.locator("#toggle-graticule")
    for toggle in (borders, grid):
        expect(toggle).to_have_attribute("aria-checked", "false")
    grid.click()
    expect(grid).to_have_attribute("aria-checked", "true")
    urls = "() => performance.getEntriesByType('resource').filter(r => r.name.includes('/CountryBorders-')).length"
    assert page.evaluate(urls) == 0
    with page.expect_response("**/CountryBorders-*.js") as response:
        borders.click()
    assert response.value.ok
    for state in ("true", "false", "true"):
        expect(borders).to_have_attribute("aria-checked", state)
        borders.click()
    grid.click()
    for toggle in (borders, grid):
        expect(toggle).to_have_attribute("aria-checked", "false")
    assert page.evaluate(urls) == 1
    assert not page.page_errors


def test_failed_atlas_load_turns_the_switch_back_off(make_page):
    page = _open_local_app(make_page)
    page.route("**/CountryBorders-*.js", lambda route: route.abort())
    page.locator("#toggle-controls-btn").click()
    borders = page.locator("#toggle-country-borders")
    borders.click()
    expect(page.get_by_text("Country borders unavailable")).to_be_visible()
    expect(borders).to_have_attribute("aria-checked", "false")
    page.locator("#toggle-graticule").click()
    expect(page.locator("#toggle-graticule")).to_have_attribute("aria-checked", "true")
    assert not page.page_errors
