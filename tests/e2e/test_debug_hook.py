"""The debug hook (src/debug/terraDebug.ts) that `npm run drive` uses to drive the app and read it."""
from __future__ import annotations

import json

import pytest
from playwright.sync_api import expect

import helpers as H

pytestmark = pytest.mark.tier1

ACTIONS = json.loads((H.E2E_DIR.parent.parent / "src" / "debug" / "actions.json").read_text())["actions"]


def test_only_debug_urls_load_the_hook(page):
    assert page.evaluate("() => typeof window.__terra") == "undefined"
    loaded = page.evaluate("() => performance.getEntriesByType('resource').map((e) => e.name)")
    assert [url for url in loaded if "terraDebug" in url] == []


def _debug_page(make_page):
    page = make_page(1280, 800, path="/?debug")
    page.wait_for_function("() => window.__terra?.state().ready", timeout=H.APP_READY_TIMEOUT_MS)
    return page


def _act(page, *call) -> dict:
    """Run an action, wait for the camera to settle, and check that no rule broke."""
    state = page.evaluate(
        "async ([name, ...args]) => { await __terra.act(name, ...args); "
        "if (!(await __terra.idle())) throw new Error('the camera never settled'); return __terra.state(); }",
        list(call),
    )
    assert state["broken"] == [], call
    return state


def test_hook_drives_the_app_as_the_hud_does(make_page):
    page = _debug_page(make_page)
    assert [a["name"] for a in page.evaluate("() => __terra.actions()")] == list(ACTIONS)
    assert {"what is selected stays visible", "the camera stays outside the planet"} <= set(page.evaluate("() => __terra.rules()"))

    frozen = page.evaluate("() => __terra.freeze('2026-03-20T12:00:00Z')")
    assert frozen["time"] == {"iso": "2026-03-20T12:00:00.000Z", "live": False, "playing": False, "scale": 1}

    following = _act(page, "selectSatellite", 25544, True)
    assert (following["selection"]["satellite"], following["selection"]["following"]) == (25544, 25544)
    assert following["camera"]["motion"] == "following"
    H.wait_visible(page, H.INSPECTOR)

    hidden = _act(page, "updateLayers", {"satellites": False})
    assert hidden["layers"]["satellites"] is False
    assert (hidden["selection"]["satellite"], hidden["selection"]["following"]) == (None, None)
    assert hidden["camera"]["motion"] == "still"
    H.wait_hidden(page, H.INSPECTOR)

    paris = _act(page, "focusLocation", "paris")
    assert paris["selection"]["surface"]["place"] == "paris"
    assert paris["selection"]["pin"] == {"lat": 48.8566, "lon": pytest.approx(2.3522)}
    H.wait_visible(page, H.INSPECTOR)

    with pytest.raises(Exception, match='Unknown action "teleport"'):
        page.evaluate("() => __terra.act('teleport')")
    assert page.page_errors == []


def test_actions_keep_the_app_controls_in_step(make_page):
    """An action that changes what the app's own controls show runs through the HUD's handler, so the
    Layers drawer and the views menu agree with the globe."""
    page = _debug_page(make_page)

    # Following a satellite that is not selected selects it, which turns its layer on: in the drawer too.
    _act(page, "updateLayers", {"satellites": False})
    following = _act(page, "toggleFollowSatellite", 25544)
    assert (following["layers"]["satellites"], following["selection"]["following"]) == (True, 25544)
    H.click(page, "#toggle-controls-btn")
    H.need(page, H.DRAWER, visible=True)
    page.locator("#tab-layers").click()
    expect(page.locator("#toggle-satellites")).to_have_attribute("aria-checked", "true")

    # A saved view replaces the preset it was flown from, so the views menu stops marking that preset.
    _act(page, "applyCameraPreset", "aurora")
    _act(page, "restoreViewState", {"lat": 48.8566, "lon": 2.3522, "altKm": 3000})
    H.click(page, "#views-menu-btn")
    expect(page.locator("#preset-aurora")).to_have_attribute("aria-pressed", "false")

    # Every step above was checked against this rule too.
    assert "the layer switches show what the globe draws" in page.evaluate("() => __terra.rules()")
    assert page.page_errors == []


def test_a_layer_takes_only_its_own_kind_of_value(make_page):
    """`satellites=off` reaches the hook as the word "off", which the engine would keep, and draw as on."""
    page = _debug_page(make_page)
    with pytest.raises(Exception, match='satellites takes true or false, not "off"'):
        page.evaluate("() => __terra.act('updateLayers', { satellites: 'off' })")
    with pytest.raises(Exception, match='No layer "satelites"'):
        page.evaluate("() => __terra.act('updateLayers', { satelites: false })")
    with pytest.raises(Exception, match="updateLayers takes layer=value words"):
        page.evaluate("() => __terra.act('updateLayers', 'satellites')")
    state = page.evaluate("() => __terra.state()")
    assert (state["layers"]["satellites"], state["broken"]) == (True, [])
