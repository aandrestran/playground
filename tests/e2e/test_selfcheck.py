"""Harness self-check: geometry math, URL policy, server + WebGL2 launch."""
import pytest

import helpers as H

pytestmark = pytest.mark.selfcheck


def test_intersection_math():
    a = {"x": 0, "y": 0, "w": 100, "h": 100}
    assert H.intersection_area(a, {"x": 50, "y": 50, "w": 100, "h": 100}) == 2500
    assert H.intersection_area(a, {"x": 100, "y": 0, "w": 10, "h": 10}) == 0  # touching edge
    assert H.intersection_area(a, {"x": 200, "y": 200, "w": 10, "h": 10}) == 0


def test_image_url_policy():
    ok = "https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/X.jpg/500px-X.jpg"
    assert H.image_url_compliant(ok) is None
    assert H.image_url_compliant("https://flagcdn.com/jp.svg") is None
    assert "width" in H.image_url_compliant(ok.replace("500px", "512px"))
    assert "host" in H.image_url_compliant("https://evil.example/x.png")
    assert "https" in H.image_url_compliant("http://upload.wikimedia.org/x.png")


def test_server_serves_app(api):
    r = api.get("/")
    assert r.status == 200, f"preview server not reachable at {H.BASE_URL}"
    assert "terra-canvas-host" in r.text() or "<div id=\"root\"" in r.text()


@pytest.mark.skipif(not H.OFFLINE, reason="online runs reach the live providers")
def test_api_routes_replay_recorded_providers(api):
    """Offline, the /api/ routes run on the local server against tests/fixtures/providers/ (scripts/localApi.ts)."""
    r = api.get("/api/weather?lat=48.9&lon=2.4", headers={H.PROVIDERS_HEADER: "replay"})
    assert r.headers.get(H.PROVIDERS_HEADER) == "replay", (
        f"{H.BASE_URL} does not replay recorded provider answers, so offline tests would see live data or none."
        " Serve this checkout with npm run e2e, npm run dev or vite preview.")
    assert r.status == 200, r.text()


def test_webgl2_available(make_page):
    page = make_page(load=False)
    page.goto("about:blank")
    assert page.evaluate("!!document.createElement('canvas').getContext('webgl2')"), "SwiftShader WebGL2 missing"


def test_app_boots_and_renders(make_page):
    page = make_page(1440, 900)
    shot_path = H.shot(page, "selfcheck_boot_1440x900")
    assert page.locator("#terra-canvas-host canvas").count() >= 1, "no WebGL canvas mounted"
    assert H.canvas_nonblank(page, png_path=shot_path) is not False, "WebGL canvas rendered blank"
    assert not page.page_errors, f"uncaught page errors: {page.page_errors[:3]}"
