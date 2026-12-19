"""`npm run drive` itself (tests/e2e/drive.py): its exit status says whether it could run, and it keeps its evidence."""
from __future__ import annotations

import datetime
import json
import os
import re
import subprocess
import sys

import pytest

import drive
import helpers as H

pytestmark = pytest.mark.tier1

FROZEN = "2026-03-20T12:00:00Z"
BUG_FORM = H.E2E_DIR.parent.parent / ".github" / "ISSUE_TEMPLATE" / "bug.yml"


def _drive(*args: str, env: dict[str, str] | None = None) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, str(H.E2E_DIR / "drive.py"), *args], capture_output=True, text=True,
                          timeout=300, env={**os.environ, **(env or {})})


@pytest.mark.parametrize(("args", "says"), [
    (["--device", "iphone se"], 'unknown device "iphone se"'),
    (["--act", "teleport"], 'unknown action "teleport"'),
    (["--recipe", "nowhere"], 'no recipe "nowhere"'),
    (["--link", "https://terra.example/"], "it has no view: a share link holds the view after #"),
    (["--link", "https://terra.example/#"], "it is empty after #"),
    (["--wait", "0"], "--wait 0: wait more than 0 and at most 600 seconds"),
    (["--freeze", "March 20"], '--freeze: "March 20" is not an ISO 8601 time'),
])
def test_a_command_it_cannot_run_exits_2_at_the_check(args, says):
    """npm run drive runs this check before it builds, so a typo costs no build."""
    run = _drive("--check", *args)
    assert run.returncode == 2 and says in run.stderr, run.stderr


def test_a_command_it_can_run_passes_the_check():
    run = _drive("--check", "--recipe", "places", "--device", "iPhone SE")
    assert run.returncode == 0, run.stderr


def _form_options(field: str) -> list[str]:
    """A dropdown's options in the bug report form. The test Python has no YAML parser, so this reads the
    form's own layout, one option per line; a form laid out otherwise yields none and fails the test."""
    lines = BUG_FORM.read_text().splitlines()
    start = lines.index(f"    id: {field}")
    options: list[str] = []
    for line in lines[start + 1:]:
        if line.startswith("  - type:"):
            break
        if match := re.fullmatch(r" {8}- (.+)", line):
            options.append(match[1].strip("\"'"))
    return options


def test_drive_takes_each_device_the_bug_report_form_offers():
    """A report's device goes to --device as it is, so the form and drive must name the same devices."""
    options = _form_options("device")
    assert sorted(option.lower() for option in options) == sorted(drive.REPORTED_DEVICES), options
    for option in options:
        run = _drive("--check", "--device", option)
        assert run.returncode == 0, run.stderr


def test_an_unknown_device_exits_2_and_leaves_the_last_run_alone(tmp_path):
    (tmp_path / "state.json").write_text("{}")
    run = _drive("--url", H.BASE_URL, "--device", "iphone se", "--act", "focusLocation paris", "--out", str(tmp_path))
    assert run.returncode == 2 and 'unknown device "iphone se"' in run.stderr, run.stderr
    assert (tmp_path / "state.json").read_text() == "{}"


def test_a_browser_that_cannot_start_exits_2(tmp_path):
    run = _drive("--url", H.BASE_URL, "--act", "focusLocation paris", "--out", str(tmp_path),
                 env={"E2E_CHROMIUM_PATH": str(tmp_path / "no-chromium")})
    assert run.returncode == 2 and "drive: could not run: " in run.stderr, run.stdout + run.stderr


def test_the_video_is_the_app_page_when_a_step_opens_a_popup(tmp_path, _pool):
    _pool.close()  # one WebGL context at a time: SwiftShader renders on the CPU
    run = _drive("--url", H.BASE_URL, "--act", "focusLocation paris", "--click", ".place-attr-link", "--video",
                 "--out", str(tmp_path))
    assert run.returncode == 0, run.stdout + run.stderr
    assert sorted(path.name for path in tmp_path.iterdir()) == ["console.log", "state.json", "video.webm"]
    assert (tmp_path / "video.webm").stat().st_size > 0


def test_a_link_opens_as_the_app_starts_and_each_part_it_cannot_show_fails_once(tmp_path, _pool):
    _pool.close()  # one WebGL context at a time: SwiftShader renders on the CPU
    link = ("https://terra.example/?from=report#lat=20&lon=-40&alt=12000&hide=clouds"
            "&t=2026-03-20T18:00:00Z&paused=1&relief=9")
    run = _drive("--url", H.BASE_URL, "--freeze", FROZEN, "--link", link, "--act", "selectSatellite 25544 true",
                 "--out", str(tmp_path))
    assert run.returncode == 1, run.stdout + run.stderr
    result = json.loads((tmp_path / "state.json").read_text())
    load, follow = result["steps"]
    assert result["link"] == link
    assert load["failures"] == ['part of the link was not shown: relief: "9" is not a number from 0 to 0.06']
    assert "failures" not in follow  # the same link's problem fails one step, not every step after it
    assert load["state"]["link"] == {"opened": 1, "restoring": False,
                                     "problems": ['relief: "9" is not a number from 0 to 0.06']}
    assert load["state"]["layers"]["clouds"] is False
    # --freeze replaces the link's time, and the camera still shows the link's view at that time.
    assert (load["state"]["time"]["iso"], load["state"]["time"]["playing"]) == ("2026-03-20T12:00:00.000Z", False)
    camera = load["state"]["camera"]
    assert (camera["lat"], camera["lon"], camera["altitudeKm"]) == (pytest.approx(20, abs=0.05),
                                                                      pytest.approx(-40, abs=0.05),
                                                                      pytest.approx(12000, rel=0.01))
    assert follow["state"]["selection"]["following"] == 25544
    assert "FAIL: 1 problem(s)" in run.stdout


def test_a_link_the_app_ignores_exits_2(tmp_path, _pool):
    _pool.close()  # one WebGL context at a time: SwiftShader renders on the CPU
    run = _drive("--url", H.BASE_URL, "--link", "#sel=point:1,2", "--out", str(tmp_path))
    assert run.returncode == 2, run.stdout + run.stderr
    assert "could not run: the app ignored --link: a share link needs lat" in run.stdout, run.stdout
    assert json.loads((tmp_path / "state.json").read_text())["steps"] == []


def test_a_wait_step_lets_the_clock_run_and_checks_again(tmp_path, _pool):
    _pool.close()  # one WebGL context at a time: SwiftShader renders on the CPU
    run = _drive("--url", H.BASE_URL, "--wait", "2", "--out", str(tmp_path))
    assert run.returncode == 0, run.stdout + run.stderr
    load, wait = json.loads((tmp_path / "state.json").read_text())["steps"]
    assert wait["step"] == "wait 2"
    elapsed = (datetime.datetime.fromisoformat(wait["state"]["time"]["iso"])
               - datetime.datetime.fromisoformat(load["state"]["time"]["iso"])).total_seconds()
    assert elapsed >= 2, elapsed
