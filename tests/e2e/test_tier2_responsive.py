"""Tier 2 — responsive layout invariants: zero HUD overlaps, viewport containment,
zero horizontal overflow, touch targets, and no idle .altitude-chip at every contract viewport."""
import pytest
from playwright.sync_api import expect

import helpers as H

pytestmark = pytest.mark.tier2

VPS = list(H.VIEWPORTS.items())
VP_IDS = list(H.VIEWPORTS)


def _mk(make_page, wh, fresh=False):
    w, h = wh
    return make_page(w, h, mobile=w < 768, fresh=fresh)


def _assert_clean(page, label, capture: bool = False):
    if capture:
        H.shot(page, f"t2_{label}")
    bad = H.overlaps(page)
    assert not bad, f"[{label}] overlapping HUD surfaces (selector, selector, px²): {bad}"
    off = H.out_of_viewport(page)
    assert not off, f"[{label}] HUD surfaces clipped by viewport: {off}"
    sw, cw = H.has_horizontal_overflow(page)
    assert sw <= cw + 1, f"[{label}] horizontal overflow: scrollWidth={sw} > clientWidth={cw}"


@pytest.mark.parametrize("name,wh", VPS, ids=VP_IDS)
def test_idle_layout(make_page, name, wh):
    page = _mk(make_page, wh, fresh=True)
    assert not H.is_visible(page, ".altitude-chip"), f"[{name}] idle .altitude-chip rendered"
    H.need_all(page, [H.SEARCH_CAPSULE, H.ACTION_PILL, H.TIME_PILL])
    _assert_clean(page, f"idle_{name}")


@pytest.mark.parametrize("name,wh", VPS, ids=VP_IDS)
def test_no_horizontal_scroll(make_page, name, wh):
    page = _mk(make_page, wh)
    sw, cw = H.has_horizontal_overflow(page)
    assert sw <= cw + 1, f"[{name}] horizontal overflow: scrollWidth={sw} > clientWidth={cw}"


@pytest.mark.parametrize("name,wh", VPS, ids=VP_IDS)
def test_views_open_layout(make_page, name, wh):
    page = _mk(make_page, wh)
    H.click(page, "#views-menu-btn")
    H.need(page, "#views-popover", visible=True)
    _assert_clean(page, f"views_{name}")


@pytest.mark.parametrize("name,wh", VPS, ids=VP_IDS)
def test_tools_open_layout(make_page, name, wh):
    page = _mk(make_page, wh)
    H.click(page, "#tools-menu-btn")
    H.need(page, "#tools-popover", visible=True)
    _assert_clean(page, f"tools_{name}")


@pytest.mark.parametrize("name,wh", VPS, ids=VP_IDS)
def test_time_expanded_layout(make_page, name, wh):
    page = _mk(make_page, wh)
    H.click(page, "#time-expand-btn")
    H.need(page, "#time-popover", visible=True)
    _assert_clean(page, f"time_{name}")


def test_popovers_fit_short_landscape_while_measuring(make_page):
    page = make_page(667, 320, mobile=True)
    H.click(page, "#tools-menu-btn")
    H.click(page, "#measure-tool-btn")
    H.wait_visible(page, "#measure-banner")
    for trigger, popover in [
        ("#time-expand-btn", "#time-popover"),
        ("#views-menu-btn", "#views-popover"),
        ("#tools-menu-btn", "#tools-popover"),
    ]:
        H.click(page, trigger)
        expect(page.locator(popover)).to_have_css("opacity", "1")
        _assert_clean(page, f"landscape_measure_{popover}")
        if popover == "#time-popover":
            expect(page.locator("#speed-1")).to_be_in_viewport(ratio=1)
            expect(page.locator(".time-popover-foot")).to_be_in_viewport(ratio=1)
        page.keyboard.press("Escape")
        H.wait_hidden(page, popover)


@pytest.mark.parametrize("name,wh", VPS, ids=VP_IDS)
def test_drawer_open_layout(make_page, name, wh):
    page = _mk(make_page, wh)
    H.click(page, "#toggle-controls-btn")
    H.need(page, H.DRAWER, visible=True)
    _assert_clean(page, f"drawer_{name}", capture=name == "390x844")


@pytest.mark.parametrize("name,wh", VPS, ids=VP_IDS)
def test_search_open_layout(make_page, name, wh):
    page = _mk(make_page, wh)
    H.search(page, "Tokyo")
    page.wait_for_timeout(450)
    _assert_clean(page, f"search_{name}", capture=name == "390x844")


@pytest.mark.parametrize("name,wh", VPS, ids=VP_IDS)
def test_inspector_open_layout(make_page, name, wh):
    page = _mk(make_page, wh)
    H.open_place(page, "Tokyo")
    H.hero_ok(page)
    _assert_clean(page, f"inspector_{name}", capture=name in ("1024x768", "390x844"))


@pytest.mark.parametrize("name,wh", [v for v in VPS if v[1][0] > 1024], ids=[k for k in VP_IDS if H.VIEWPORTS[k][0] > 1024])
def test_drawer_plus_inspector_desktop(make_page, name, wh):
    page = _mk(make_page, wh)
    H.open_place(page, "Paris")
    H.click(page, "#toggle-controls-btn")
    H.need(page, H.DRAWER, visible=True)
    _assert_clean(page, f"drawer_inspector_{name}", capture=name == "1440x900")


@pytest.mark.parametrize("name,wh", [v for v in VPS if v[1][0] < 768], ids=[k for k in VP_IDS if H.VIEWPORTS[k][0] < 768])
def test_mobile_touch_targets(make_page, name, wh):
    page = _mk(make_page, wh)
    H.need_all(page, [H.SEARCH_CAPSULE, H.ACTION_PILL, H.TIME_PILL])
    small = page.evaluate(
        """(sels) => {
            const out = [];
            for (const s of sels) for (const b of document.querySelectorAll(s + ' button')) {
                const r = b.getBoundingClientRect();
                if (r.width > 0 && (r.width < 32 || r.height < 32)) out.push([b.id || b.getAttribute('aria-label') || b.textContent.trim().slice(0, 20), Math.round(r.width), Math.round(r.height)]);
            }
            return out;
        }""",
        [H.SEARCH_CAPSULE, H.ACTION_PILL, H.TIME_PILL],
    )
    assert not small, f"[{name}] touch targets under 32px: {small}"


# Phones keep :hover on a tapped element until the next tap, so a hover style would
# look stuck on. Every :hover rule must sit inside @media (hover: hover).
LOOSE_HOVER_RULES = """() => {
  const loose = [];
  const walk = (rules, guarded) => {
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule) {
        walk(rule.cssRules, guarded || /\\(\\s*hover\\s*:\\s*hover\\s*\\)/.test(rule.media.mediaText));
      } else if (rule instanceof CSSStyleRule) {
        if (!guarded && rule.selectorText.includes(':hover')) loose.push(rule.selectorText);
        if (rule.cssRules && rule.cssRules.length) walk(rule.cssRules, guarded);
      } else if (rule.cssRules) {
        walk(rule.cssRules, guarded);
      }
    }
  };
  for (const sheet of document.styleSheets) {
    let rules;
    try { rules = sheet.cssRules; } catch (e) { continue; }  // cross-origin font CSS
    walk(rules, false);
  }
  return loose;
}"""


def test_hover_styles_only_apply_where_a_pointer_can_hover(make_page):
    page = make_page(1440, 900)
    assert page.evaluate(LOOSE_HOVER_RULES) == []


def test_phones_show_no_hover_highlight(make_page):
    hover_bg = "rgba(255, 255, 255, 0.07)"  # --surface-hover
    desktop = make_page(1440, 900)
    assert desktop.evaluate("matchMedia('(hover: hover)').matches")
    desktop.locator("#views-menu-btn").hover()
    expect(desktop.locator("#views-menu-btn")).to_have_css("background-color", hover_bg)

    phone = make_page(390, 844, mobile=True)
    assert not phone.evaluate("matchMedia('(hover: hover)').matches")
    button = phone.locator("#views-menu-btn")
    rest = button.evaluate("el => getComputedStyle(el).backgroundColor")
    button.hover()
    phone.wait_for_timeout(400)  # longer than the hover transition
    assert button.evaluate("el => getComputedStyle(el).backgroundColor") == rest != hover_bg
