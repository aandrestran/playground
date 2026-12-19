"""Every recipe in features.json runs through `npm run drive` without breaking a rule."""
from __future__ import annotations

import json
import subprocess
import sys

import pytest

import helpers as H

pytestmark = pytest.mark.tier1

FEATURES = json.loads((H.E2E_DIR.parent.parent / "features.json").read_text())["features"]


@pytest.mark.parametrize("feature", list(FEATURES))
def test_recipe_runs_clean(feature, _pool):
    _pool.close()  # one WebGL context at a time: SwiftShader renders on the CPU
    out = H.ARTIFACTS / "recipes" / feature  # npm run drive -- --recipe <feature> writes drive/<feature>
    run = subprocess.run(
        [sys.executable, str(H.E2E_DIR / "drive.py"), "--url", H.BASE_URL, "--recipe", feature, "--out", str(out)],
        capture_output=True,
        text=True,
        timeout=300,
    )
    assert run.returncode == 0, run.stdout + run.stderr
    steps = json.loads((out / "state.json").read_text())["steps"]
    assert [step for step in steps if step.get("failures")] == []
    assert len(steps) == 1 + sum(flag in ("--act", "--click", "--key", "--wait") for flag in FEATURES[feature]["drive"])
