"""npm run prove-fix on small git repos made for each test, and how it picks the browser tests a change edits.

Each repo has one bug: total() skips the first number. A test proves a fix when it passes with the fix
and fails without it; the tests below check that prove-fix says so, names the test, and refuses the
tests that cannot show the bug.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

pytestmark = pytest.mark.tier1

ROOT = Path(__file__).resolve().parents[2]
TOOL = ROOT / "scripts" / "proveFix.ts"
sys.path.insert(0, str(Path(__file__).parent))
import changed_tests  # noqa: E402  (the module under test sits beside this file, not on sys.path)

BUGGY = "export function total(xs: number[]): number {\n  return xs.slice(1).reduce((a, b) => a + b, 0);\n}\n"
FIXED = "export function total(xs: number[]): number {\n  return xs.reduce((a, b) => a + b, 0);\n}\n"
OLD_TEST = """import { expect, it } from 'vitest';
import { total } from '../sum.ts';

it('totals nothing as 0', () => {
  expect(total([])).toBe(0);
});
"""
PROVING = """
it('counts the first number', () => {
  expect(total([1, 2])).toBe(3);
});
"""
# sum() is new with the fix: without it, this test fails whatever it checks.
ALIAS_TEST = """import { expect, it } from 'vitest';
import { sum } from '../sum.ts';

it('sums 1 and 2', () => {
  expect(sum([1, 2])).toBe(3);
});
"""
TSCONFIG = {
    "compilerOptions": {
        "strict": True,
        "module": "ESNext",
        "moduleResolution": "bundler",
        "target": "ES2022",
        "noEmit": True,
        "allowImportingTsExtensions": True,
        "skipLibCheck": True,
    },
    "include": ["src"],
}


def _git(repo: Path, *args: str) -> str:
    return subprocess.run(["git", *args], cwd=repo, check=True, capture_output=True, text=True).stdout


def _write(repo: Path, file: str, text: str) -> None:
    path = repo / file
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)


@pytest.fixture
def repo(tmp_path: Path) -> Path:
    """A repo with the bug committed on main, using this checkout's node_modules."""
    _git(tmp_path, "init", "-q", "-b", "main")
    _git(tmp_path, "config", "user.email", "test@example.com")
    _git(tmp_path, "config", "user.name", "test")
    _write(tmp_path, "package.json", '{"name": "demo", "private": true, "type": "module"}\n')
    _write(tmp_path, "tsconfig.json", json.dumps(TSCONFIG))
    _write(tmp_path, ".gitignore", "node_modules\n")
    (tmp_path / "node_modules").symlink_to(ROOT / "node_modules")
    _write(tmp_path, "src/sum.ts", BUGGY)
    _write(tmp_path, "src/__tests__/sum.test.ts", OLD_TEST)
    _git(tmp_path, "add", "-A")
    _git(tmp_path, "commit", "-qm", "the bug")
    return tmp_path


def _prove(repo: Path, *args: str, env: dict[str, str] | None = None) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["node", str(TOOL), *args],
        cwd=repo,
        capture_output=True,
        text=True,
        timeout=180,
        env={**os.environ, **(env or {})},
    )


def test_a_test_that_fails_without_the_fix_proves_it(repo: Path) -> None:
    _write(repo, "src/sum.ts", FIXED)
    _write(repo, "src/__tests__/sum.test.ts", OLD_TEST + PROVING)
    r = _prove(repo, "--base", "main")
    assert r.returncode == 0, r.stdout + r.stderr
    assert "**Yes.** 1 test passes with the fix and fails without it" in r.stdout
    assert "`src/__tests__/sum.test.ts` › counts the first number" in r.stdout
    assert "expected 2 to be 3" in r.stdout
    assert "Not committed yet: `src/__tests__/sum.test.ts`; `src/sum.ts`. CI checks only what you commit and push." in r.stdout
    # The copy without the fix is gone, and git no longer lists it.
    assert _git(repo, "worktree", "list").count("\n") == 1


def test_a_test_that_passes_either_way_does_not(repo: Path) -> None:
    _write(repo, "src/sum.ts", FIXED)
    _write(repo, "src/__tests__/sum.test.ts", OLD_TEST + "\nit('totals 0 and 5', () => {\n  expect(total([0, 5])).toBe(5);\n});\n")
    r = _prove(repo, "--base", "main")
    assert r.returncode == 1, r.stdout + r.stderr
    assert "**No.**" in r.stdout
    assert (
        "- 1 test this change adds or edits passes without the fix too, so it does not check the bug: "
        "`src/__tests__/sum.test.ts` › totals 0 and 5." in r.stdout
    )
    assert "- 1 more test in those files, which the change does not edit, passes without the fix too." in r.stdout


def test_a_line_added_inside_a_test_makes_it_one_the_change_edits(repo: Path) -> None:
    _write(repo, "src/sum.ts", FIXED)
    _write(repo, "src/__tests__/sum.test.ts", OLD_TEST.replace("toBe(0);\n", "toBe(0);\n  expect(total([0, 5])).toBe(5);\n"))
    r = _prove(repo, "--base", "main")
    assert r.returncode == 1, r.stdout + r.stderr
    assert "adds or edits passes without the fix too, so it does not check the bug: `src/__tests__/sum.test.ts` › totals nothing as 0." in r.stdout


def test_a_fix_without_a_test_does_not(repo: Path) -> None:
    _write(repo, "src/sum.ts", FIXED)
    r = _prove(repo, "--base", "main")
    assert r.returncode == 1, r.stdout + r.stderr
    assert "This change edits code (1 file) but adds or edits no test." in r.stdout


def test_a_test_that_uses_code_only_the_fix_adds_does_not_count(repo: Path) -> None:
    _write(repo, "src/sum.ts", FIXED + "export const sum = total;\n")
    _write(repo, "src/__tests__/alias.test.ts", ALIAS_TEST)
    r = _prove(repo, "--base", "main")
    assert r.returncode == 1, r.stdout + r.stderr
    assert "`src/__tests__/alias.test.ts` cannot count: does not compile against the code before the fix (line 2:" in r.stdout
    assert "has no exported member 'sum'" in r.stdout


def test_a_test_helper_that_uses_code_only_the_fix_adds_rules_out_the_tests_that_import_it(repo: Path) -> None:
    _write(repo, "src/sum.ts", FIXED + "export const sum = total;\n")
    _write(repo, "src/__tests__/helper.ts", "import { sum } from '../sum.ts';\n\nexport const twice = (xs: number[]) => 2 * sum(xs);\n")
    _write(
        repo,
        "src/__tests__/twice.test.ts",
        "import { expect, it } from 'vitest';\nimport { twice } from './helper.ts';\n\nit('doubles 1 and 2', () => {\n  expect(twice([1, 2])).toBe(6);\n});\n",
    )
    r = _prove(repo, "--base", "main")
    assert r.returncode == 1, r.stdout + r.stderr
    assert "in src/__tests__/helper.ts, which it imports" in r.stdout


def test_one_proving_test_is_enough_beside_one_that_cannot_count(repo: Path) -> None:
    _write(repo, "src/sum.ts", FIXED + "export const sum = total;\n")
    _write(repo, "src/__tests__/sum.test.ts", OLD_TEST + PROVING)
    _write(repo, "src/__tests__/alias.test.ts", ALIAS_TEST)
    r = _prove(repo, "--base", "main")
    assert r.returncode == 0, r.stdout + r.stderr
    assert "| `src/__tests__/alias.test.ts` › sums 1 and 2 (not counted) |" in r.stdout


def test_a_change_without_code_has_nothing_to_prove(repo: Path) -> None:
    _write(repo, "README.md", "# Demo\n")
    r = _prove(repo, "--base", "main")
    assert r.returncode == 0, r.stdout + r.stderr
    assert "**No fix to prove.**" in r.stdout


def test_commits_on_a_branch_and_uncommitted_edits_are_both_the_change(repo: Path) -> None:
    _git(repo, "checkout", "-qb", "fix-total")
    _write(repo, "src/sum.ts", FIXED)
    _git(repo, "commit", "-qam", "fix: count the first number")
    _write(repo, "src/__tests__/sum.test.ts", OLD_TEST + PROVING)
    r = _prove(repo)  # the base defaults to where the branch left main
    assert r.returncode == 0, r.stdout + r.stderr
    assert "counts the first number" in r.stdout
    assert "Not committed yet: `src/__tests__/sum.test.ts`. CI" in r.stdout  # the fix itself is committed


# Stands in for TERRA's runner, which type-checks (npm run build) before it runs any browser test.
RUNNER = """#!/usr/bin/env bash
cd "$(dirname "$0")/../.." || exit 2
node_modules/.bin/tsc --noEmit -p . || { echo "[e2e] ERROR: the type check failed"; exit 2; }
mkdir -p tests/e2e/artifacts && cd tests/e2e || exit 2
"$PYTHON" -m pytest -q -p no:cacheprovider --junitxml=artifacts/junit.xml "$@"
"""
BROWSER_TEST = """import subprocess
from pathlib import Path


def test_total_counts_the_first_number() -> None:
    script = "import { total } from './src/sum.ts'; console.log(total([1, 2]));"
    root = Path(__file__).resolve().parents[2]
    run = subprocess.run(["node", "--input-type=module", "-e", script], cwd=root, capture_output=True, text=True, check=True)
    assert run.stdout.strip() == "3"
"""


def test_a_browser_test_proves_the_fix_when_a_unit_test_cannot_compile_without_it(repo: Path) -> None:
    _write(repo, "tests/e2e/run.sh", RUNNER)
    (repo / "tests/e2e/run.sh").chmod(0o755)
    _git(repo, "add", "-A")
    _git(repo, "commit", "-qm", "a runner that type-checks first")
    _write(repo, "src/sum.ts", FIXED + "export const sum = total;\n")
    _write(repo, "src/__tests__/alias.test.ts", ALIAS_TEST)
    _write(repo, "tests/e2e/test_sum.py", BROWSER_TEST)
    r = _prove(repo, "--base", "main", env={"PYTHON": sys.executable})
    # The code before the fix still builds: the unit test that needs the fix is not in its type check.
    assert r.returncode == 0, r.stdout + r.stderr
    assert "**Yes.** 1 test passes with the fix and fails without it" in r.stdout
    assert "`tests/e2e/test_sum.py` › test_total_counts_the_first_number" in r.stdout
    assert "assert '2' == '3'" in r.stdout
    assert "| `src/__tests__/alias.test.ts` › sums 1 and 2 (not counted) |" in r.stdout


def test_links_to_the_shared_folders_are_not_part_of_the_change(repo: Path, tmp_path_factory: pytest.TempPathFactory) -> None:
    # As in a worktree of this repository: .gitignore names folders, and a link to one is not a folder.
    _write(repo, ".gitignore", "node_modules/\n")
    _write(repo, "tests/e2e/.gitignore", ".venv/\n")
    _git(repo, "add", ".gitignore", "tests/e2e/.gitignore")
    _git(repo, "commit", "-qm", "ignore folders")
    (repo / "tests/e2e/.venv").symlink_to(tmp_path_factory.mktemp("venv"), target_is_directory=True)
    assert _git(repo, "ls-files", "--others", "--exclude-standard").split() == ["node_modules", "tests/e2e/.venv"]
    _write(repo, "src/sum.ts", FIXED)
    _write(repo, "src/__tests__/sum.test.ts", OLD_TEST + PROVING)
    r = _prove(repo, "--base", "main")
    assert r.returncode == 0, r.stdout + r.stderr
    assert "plus 1 test file," in r.stderr


def test_a_copy_that_cannot_be_made_leaves_nothing_behind(repo: Path, tmp_path_factory: pytest.TempPathFactory) -> None:
    tmp = tmp_path_factory.mktemp("tmpdir")
    # git keeps a worktree's records in .git/worktrees, so a file there makes `git worktree add` fail.
    (repo / ".git" / "worktrees").write_text("in the way\n")
    _write(repo, "src/sum.ts", FIXED)
    _write(repo, "src/__tests__/sum.test.ts", OLD_TEST + PROVING)
    r = _prove(repo, "--base", "main", env={"TMPDIR": str(tmp)})
    assert r.returncode == 2, r.stdout + r.stderr
    assert "git worktree add" in r.stderr
    assert list(tmp.glob("prove-fix-*")) == []


def test_a_linked_test_folder_is_copied_as_a_link(repo: Path, tmp_path_factory: pytest.TempPathFactory) -> None:
    tmp = tmp_path_factory.mktemp("tmpdir")
    _write(repo, "data/numbers.json", "[1, 2]\n")
    _git(repo, "add", "data/numbers.json")
    _git(repo, "commit", "-qm", "data")
    (repo / "src/__tests__/data").symlink_to("../../data", target_is_directory=True)
    _write(repo, "src/sum.ts", FIXED)
    _write(repo, "src/__tests__/sum.test.ts", OLD_TEST + PROVING)
    r = _prove(repo, "--base", "main", env={"TMPDIR": str(tmp)})
    assert r.returncode == 0, r.stdout + r.stderr
    assert "plus 2 test files," in r.stderr
    assert list(tmp.glob("prove-fix-*")) == []
    assert _git(repo, "worktree", "list").count("\n") == 1


def test_a_base_that_is_not_a_commit_exits_2(repo: Path) -> None:
    r = _prove(repo, "--base", "no-such-branch")
    assert r.returncode == 2
    assert "--base no-such-branch is not a commit in this repository" in r.stderr


def test_the_report_also_goes_to_the_summary_file(repo: Path, tmp_path_factory: pytest.TempPathFactory) -> None:
    summary = tmp_path_factory.mktemp("ci") / "step_summary"
    _write(repo, "src/sum.ts", FIXED)
    _write(repo, "src/__tests__/sum.test.ts", OLD_TEST + PROVING)
    r = _prove(repo, "--base", "main", "--summary", str(summary))
    assert r.returncode == 0, r.stdout + r.stderr
    assert summary.read_text().startswith("## Does a test fail without the fix?")


@pytest.mark.parametrize(
    ("title", "body", "labels", "fix"),
    [
        ("fix: count the first number", "", "", True),
        ("fix(sum)!: count the first number", "", "", True),
        ("Count the first number", "Fixes #7", "bug\n", True),
        ("Count the first number", "Fixes #7", "enhancement\n", False),
        ("feat: totals", "Mentions #7 but closes nothing", "bug\n", False),
        ("prefix: not a fix", None, "", False),
    ],
)
def test_ci_asks_for_proof_only_from_fixes(
    repo: Path, tmp_path_factory: pytest.TempPathFactory, title: str, body: str | None, labels: str, fix: bool
) -> None:
    ci = tmp_path_factory.mktemp("ci")
    event = ci / "event.json"
    event.write_text(json.dumps({"pull_request": {"title": title, "body": body}, "repository": {"full_name": "o/r"}}))
    # A stand-in for the GitHub CLI: issue 7's labels.
    gh = ci / "bin" / "gh"
    gh.parent.mkdir()
    gh.write_text(f"#!/bin/sh\n[ \"$2\" = repos/o/r/issues/7 ] && printf '{labels}' && exit 0\nexit 1\n")
    gh.chmod(0o755)
    _write(repo, "tests/e2e/test_x.py", "def test_x():\n    pass\n")
    output = ci / "output"
    r = _prove(
        repo,
        "--base",
        "main",
        "--decide",
        str(event),
        env={"GITHUB_OUTPUT": str(output), "GITHUB_REPOSITORY": "o/r", "PATH": f"{gh.parent}:{os.environ['PATH']}"},
    )
    assert r.returncode == 0, r.stdout + r.stderr
    assert output.read_text() == f"fix={'true' if fix else 'false'}\nbrowser={'true' if fix else 'false'}\n"
    assert ("is a fix" in r.stdout) == fix


# Which browser tests count as changed ----------------------------------------------------------

OLD_E2E = '''import pytest

ZOOMS = [1, 2]


def helper(page):
    return page


@pytest.fixture
def chart():
    return "chart"


def test_plain(page):
    helper(page)


@pytest.mark.parametrize("zoom", ZOOMS)
def test_zoom(page, zoom):
    pass


def test_chart(chart):
    pass


class TestPanel:
    width = 300

    def test_opens(self, page):
        pass

    def test_closes(self, page):
        pass
'''


@pytest.mark.parametrize(
    ("old", "new", "expected"),
    [
        (OLD_E2E, OLD_E2E, []),
        (None, OLD_E2E, ["test_plain", "test_zoom", "test_chart", "TestPanel::test_opens", "TestPanel::test_closes"]),
        (OLD_E2E, OLD_E2E + "\n\ndef test_new(page):\n    pass\n", ["test_new"]),
        (OLD_E2E, OLD_E2E.replace("    helper(page)\n", "    helper(page)\n    assert page\n"), ["test_plain"]),
        (OLD_E2E, OLD_E2E.replace("    return page\n", "    return page.main_frame\n"), ["test_plain"]),
        (OLD_E2E, OLD_E2E.replace("ZOOMS = [1, 2]", "ZOOMS = [1, 2, 3]"), ["test_zoom"]),
        (OLD_E2E, OLD_E2E.replace('return "chart"', 'return "pie"'), ["test_chart"]),
        (OLD_E2E, OLD_E2E.replace("width = 300", "width = 320"), ["TestPanel::test_opens", "TestPanel::test_closes"]),
        (OLD_E2E, OLD_E2E.replace('@pytest.mark.parametrize("zoom", ZOOMS)\n', '@pytest.mark.parametrize("zoom", [4])\n'), ["test_zoom"]),
        (OLD_E2E, "# a comment\n" + OLD_E2E, []),
    ],
    ids=["same", "new file", "new test", "edited test", "edited helper", "edited table", "edited fixture", "edited class", "edited decorator", "comment"],
)
def test_changed_browser_tests(old: str | None, new: str, expected: list[str]) -> None:
    assert changed_tests.changed(new, old) == expected
