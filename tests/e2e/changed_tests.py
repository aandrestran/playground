"""Name the tests a change adds or edits in one pytest file, for `npm run prove-fix`.

    python3 changed_tests.py NEW_FILE [OLD_FILE]

Prints one test per line as pytest names it within the file (test_x, or TestX::test_y). A test is
printed when it is new, when its code changed (decorators and arguments included), when it uses a
module-level name whose definition changed (a helper, a fixture, a parametrize table), or when its
class changed outside its own tests. With no OLD_FILE, every test is new.
"""

from __future__ import annotations

import ast
import sys


def _source(lines: list[str], node: ast.AST) -> str:
    """The node's lines, decorators included."""
    first = min([d.lineno for d in getattr(node, "decorator_list", [])] + [node.lineno])
    return "".join(lines[first - 1 : node.end_lineno])


def _names_used(node: ast.AST) -> set[str]:
    """Names a test refers to: variables, attributes (self.helper) and arguments (fixtures)."""
    names: set[str] = set()
    for sub in ast.walk(node):
        if isinstance(sub, ast.Name):
            names.add(sub.id)
        elif isinstance(sub, ast.Attribute):
            names.add(sub.attr)
        elif isinstance(sub, ast.arg):
            names.add(sub.arg)
    return names


def _is_test(node: ast.AST) -> bool:
    return isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name.startswith("test")


def _is_test_class(node: ast.AST) -> bool:
    return isinstance(node, ast.ClassDef) and node.name.startswith("Test")


def _module_names(node: ast.stmt) -> list[str]:
    """The names a module-level statement defines."""
    if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
        return [node.name]
    targets: list[ast.expr] = []
    if isinstance(node, ast.Assign):
        targets = node.targets
    elif isinstance(node, (ast.AnnAssign, ast.AugAssign)):
        targets = [node.target]
    return [n.id for t in targets for n in ast.walk(t) if isinstance(n, ast.Name)]


def read(source: str) -> tuple[dict[str, tuple[str, set[str], str]], dict[str, str]]:
    """(tests, definitions).

    tests: name -> (its code, the names it uses, its class's code without its tests, or "").
    definitions: each other module-level name -> the code of the statement that defines it.
    """
    lines = source.splitlines(keepends=True)
    tests: dict[str, tuple[str, set[str], str]] = {}
    definitions: dict[str, str] = {}
    for node in ast.parse(source).body:
        if _is_test(node):
            tests[node.name] = (_source(lines, node), _names_used(node), "")
        elif _is_test_class(node):
            methods = [sub for sub in node.body if _is_test(sub)]
            rest = _source(lines, node)
            for sub in methods:
                rest = rest.replace(_source(lines, sub), "")
            for sub in methods:
                tests[f"{node.name}::{sub.name}"] = (_source(lines, sub), _names_used(sub), rest)
        else:
            for name in _module_names(node):
                definitions[name] = definitions.get(name, "") + _source(lines, node)
    return tests, definitions


def changed(new_source: str, old_source: str | None) -> list[str]:
    """The tests in new_source that are new, edited, or use something that changed."""
    tests, definitions = read(new_source)
    if old_source is None:
        return list(tests)
    old_tests, old_definitions = read(old_source)
    moved = {
        name
        for name in definitions.keys() | old_definitions.keys()
        if definitions.get(name) != old_definitions.get(name)
    }
    out = []
    for name, (code, used, class_rest) in tests.items():
        old = old_tests.get(name)
        if old is None or old[0] != code or old[2] != class_rest or used & moved:
            out.append(name)
    return out


def main(argv: list[str]) -> int:
    if len(argv) not in (2, 3):
        print(__doc__.strip(), file=sys.stderr)
        return 2
    with open(argv[1], encoding="utf-8") as f:
        new_source = f.read()
    old_source = None
    if len(argv) == 3:
        with open(argv[2], encoding="utf-8") as f:
            old_source = f.read()
    for name in changed(new_source, old_source):
        print(name)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
