"""`npm run drive` itself (tests/e2e/drive.py): its exit status says whether it could run, and it keeps its evidence."""
from __future__ import annotations

import os
import subprocess
import sys

import pytest

import helpers as H

pytestmark = pytest.mark.tier1


def _drive(*args: str, env: dict[str, str] | None = None) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, str(H.E2E_DIR / "drive.py"), *args], capture_output=True, text=True,
                          timeout=300, env={**os.environ, **(env or {})})


@pytest.mark.parametrize(("args", "says"), [
    (["--device", "iphone se"], 'unknown device "iphone se"'),
    (["--act", "teleport"], 'unknown action "teleport"'),
    (["--recipe", "nowhere"], 'no recipe "nowhere"'),
])
def test_a_command_it_cannot_run_exits_2_at_the_check(args, says):
    """npm run drive runs this check before it builds, so a typo costs no build."""
    run = _drive("--check", *args)
    assert run.returncode == 2 and says in run.stderr, run.stderr


def test_a_command_it_can_run_passes_the_check():
    run = _drive("--check", "--recipe", "places", "--device", "iPhone SE")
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
