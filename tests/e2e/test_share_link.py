"""Share links (src/engine/shareLink.ts): a fresh page shows what the person who shared saw."""
from __future__ import annotations

import pytest
from playwright.sync_api import expect

import helpers as H

pytestmark = pytest.mark.tier1

FROZEN = "2026-03-20T12:00:00Z"


def _open(make_page, hash_: str = ""):
    page = make_page(1280, 800, path=f"/?debug{hash_}")
    page.wait_for_function("() => window.__terra?.state().ready", timeout=H.APP_READY_TIMEOUT_MS)
    assert page.evaluate("() => __terra.idle()"), "the camera never settled"
    return page


def _act(page, *call) -> dict:
    state = page.evaluate(
        "async ([name, ...args]) => { await __terra.act(name, ...args); "
        "if (!(await __terra.idle())) throw new Error('the camera never settled'); return __terra.state(); }",
        list(call),
    )
    assert state["broken"] == [], call
    return state


def _share(page) -> str:
    """Press Share as a person does, and return the link it puts in the address bar."""
    before = page.url
    H.click(page, "#tools-menu-btn")
    H.click(page, "#share-view-btn")
    page.wait_for_function("(before) => location.href !== before && location.hash.includes('lat=')", arg=before)
    return page.url


def _reopen(make_page, page, link: str):
    """Open the link in a new page, as someone it was sent to does. The sharer's page closes first,
    so two WebGL pages do not share the CPU."""
    page.context.close()
    return _open(make_page, link[link.index("#"):])


SCENES = {
    "a followed satellite, with clouds hidden and wildfires shown": [
        ("updateLayers", {"clouds": False, "wildfires": True}),
        ("selectSatellite", 25544, True),
    ],
    "a place, with the clock paused at 1000x": [
        ("focusLocation", "tokyo"),
        ("setTimeScale", 1000),
        ("setPlaying", False),
    ],
    "a measurement between two labeled points": [
        ("updateLayers", {"satellites": False, "graticule": True, "displacementScale": 0.04}),
        ("startMeasurement", {"lat": 35.6762, "lon": 139.6503, "label": "Tokyo"}),
        ("dropMeasurementPoint", {"lat": 48.8566, "lon": 2.3522, "label": "Paris, France & 100% ✓"}),
    ],
    "a clicked point, framed clear of its card": [
        ("inspectSurfacePoint", -12.5, 130.25),
        ("zoomCloserToInspection",),
    ],
}


@pytest.mark.parametrize("scene", SCENES)
def test_a_link_shows_a_fresh_page_what_was_shared(make_page, scene):
    page = _open(make_page)
    page.evaluate(f"() => __terra.freeze('{FROZEN}')")
    for step in SCENES[scene]:
        _act(page, *step)
    shared = page.evaluate("() => __terra.state()")
    link = _share(page)

    reopened = _reopen(make_page, page, link)
    seen = reopened.evaluate("() => __terra.state()")
    assert seen["link"] == {"opened": 1, "restoring": False, "problems": []}, link
    assert seen["broken"] == [], link
    assert seen["selection"] == shared["selection"], link
    assert seen["layers"] == shared["layers"], link
    assert seen["time"] == shared["time"], link
    if shared["camera"]["motion"] == "following":
        assert seen["camera"]["motion"] == "following", link
    else:
        for key, tolerance in (("lat", 0.01), ("lon", 0.01), ("altitudeKm", 0.005 * shared["camera"]["altitudeKm"])):
            assert seen["camera"][key] == pytest.approx(shared["camera"][key], abs=tolerance), (key, link)
    if seen["selection"]["satellite"] or seen["selection"]["surface"]:
        H.wait_visible(reopened, H.INSPECTOR)
    assert reopened.page_errors == []


def test_a_new_link_replaces_everything_the_last_one_showed(make_page):
    """What a link leaves out takes its default, so opening one in the same tab does not mix in the last."""
    page = _open(make_page, f"#lat=20&lon=-40&alt=9000&sel=follow:25544&hide=clouds&t={FROZEN}&paused=1")
    first = page.evaluate("() => __terra.state()")
    assert (first["selection"]["following"], first["layers"]["clouds"], first["time"]["live"]) == (25544, False, False)

    page.evaluate("() => { location.hash = 'lat=48.8566&lon=2.3522&alt=3000&sel=place:paris'; }")
    page.wait_for_function("() => __terra.state().selection.surface?.place === 'paris'")
    assert page.evaluate("() => __terra.idle()")
    second = page.evaluate("() => __terra.state()")
    assert (second["selection"]["satellite"], second["selection"]["following"]) == (None, None)
    assert second["layers"]["clouds"] is True
    assert (second["time"]["live"], second["time"]["playing"]) == (True, True)
    assert second["link"] == {"opened": 2, "restoring": False, "problems": []}
    assert second["broken"] == []


def test_a_link_says_what_it_could_not_show(make_page):
    """Offline the event feeds are unavailable, so a shared earthquake cannot be shown; the rest of the
    link still opens, and the page says what is missing once the view has arrived."""
    page = _open(make_page, "#lat=35&lon=139&alt=4000&sel=quake:us7000abcd&show=graticule&relief=nope")
    expect(page.locator("#hud-toast-region")).to_contain_text("Part of this link could not be shown: relief")
    state = page.evaluate("() => __terra.state()")
    assert state["link"]["restoring"] is False
    assert state["link"]["problems"] == [
        'relief: "nope" is not a number from 0 to 0.06',
        "sel: earthquake us7000abcd cannot be shown: its feed is unavailable",
    ]
    assert state["layers"]["graticule"] is True
    assert state["camera"]["lat"] == pytest.approx(35, abs=0.01)
    assert state["selection"]["event"] is None
