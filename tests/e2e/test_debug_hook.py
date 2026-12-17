"""The debug hook (src/debug/terraDebug.ts) that `npm run drive` uses to drive the app and read it."""
from __future__ import annotations

import json

import pytest

import helpers as H

pytestmark = pytest.mark.tier1

ACTIONS = json.loads((H.E2E_DIR.parent.parent / "src" / "debug" / "actions.json").read_text())["actions"]


def test_only_debug_urls_load_the_hook(page):
    assert page.evaluate("() => typeof window.__terra") == "undefined"
    loaded = page.evaluate("() => performance.getEntriesByType('resource').map((e) => e.name)")
    assert [url for url in loaded if "terraDebug" in url] == []


def test_hook_drives_the_app_as_the_hud_does(make_page):
    page = make_page(1280, 800, path="/?debug")
    page.wait_for_function("() => window.__terra?.state().ready", timeout=H.APP_READY_TIMEOUT_MS)
    assert [a["name"] for a in page.evaluate("() => __terra.actions()")] == list(ACTIONS)
    assert {"what is selected stays visible", "the camera stays outside the planet"} <= set(page.evaluate("() => __terra.rules()"))

    frozen = page.evaluate("() => __terra.freeze('2026-03-20T12:00:00Z')")
    assert frozen["time"] == {"iso": "2026-03-20T12:00:00.000Z", "live": False, "playing": False, "scale": 1}

    def act(*call) -> dict:
        state = page.evaluate(
            "async ([name, ...args]) => { await __terra.act(name, ...args); "
            "if (!(await __terra.idle())) throw new Error('the camera never settled'); return __terra.state(); }",
            list(call),
        )
        assert state["broken"] == [], call
        return state

    following = act("selectSatellite", 25544, True)
    assert (following["selection"]["satellite"], following["selection"]["following"]) == (25544, 25544)
    assert following["camera"]["motion"] == "following"
    H.wait_visible(page, H.INSPECTOR)

    hidden = act("updateLayers", {"satellites": False})
    assert hidden["layers"]["satellites"] is False
    assert (hidden["selection"]["satellite"], hidden["selection"]["following"]) == (None, None)
    assert hidden["camera"]["motion"] == "still"
    H.wait_hidden(page, H.INSPECTOR)

    paris = act("focusLocation", "paris")
    assert paris["selection"]["surface"]["place"] == "paris"
    assert paris["selection"]["pin"] == {"lat": 48.8566, "lon": pytest.approx(2.3522)}
    H.wait_visible(page, H.INSPECTOR)

    with pytest.raises(Exception, match='Unknown action "teleport"'):
        page.evaluate("() => __terra.act('teleport')")
    assert page.page_errors == []
