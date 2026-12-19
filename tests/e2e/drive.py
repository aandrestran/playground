#!/usr/bin/env python3
"""Drive TERRA in Chromium and record what happens.

`npm run drive` builds the app, serves it, and opens it in headless Chromium with ?debug, and
with a share link if given one. It runs each step through window.__terra (src/debug/terraDebug.ts),
the way the HUD does. After loading and after each step, it waits until the camera holds still or has followed a
satellite steadily for 0.4 s and a link's selection shows, reads the state and checks the app's
rules: the selection rules in src/engine/selectionRules.ts, that the camera stays outside the
planet, and that the layer switches show what the globe draws.

Exit status: 0 nothing broke; 1 a rule broke, part of a share link was not shown, the camera never
settled, the page threw an uncaught error, or an /api/ route broke (answered 500); 2 the run could
not start, the app ignored --link, or a step could not run.
"""
from __future__ import annotations

import argparse
import datetime
import json
import pathlib
import re
import shlex
import shutil
import sys

E2E_DIR = pathlib.Path(__file__).resolve().parent
ROOT = E2E_DIR.parent.parent
ACTIONS = json.loads((ROOT / "src" / "debug" / "actions.json").read_text())["actions"]
FEATURES = json.loads((ROOT / "features.json").read_text())["features"]
DEFAULT_OUT = E2E_DIR / "artifacts" / "drive"
OUTPUTS = ("state.json", "console.log", "video.webm", "step-*.png", "video/*.webm")
FIELD = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
ROUTE = re.compile(r"^/api/[A-Za-z0-9][\w/-]*(\?|$)")  # an /api/ route, not a module such as /api/_lib/http.ts
SIZE = re.compile(r"^(\d{3,4})x(\d{3,4})$")
# The devices a bug report names (.github/ISSUE_TEMPLATE/bug.yml), as drive emulates them.
REPORTED_DEVICES = {"computer": "1440x900", "phone": "Pixel 7", "tablet": "iPad Pro 11"}


class Step(argparse.Action):
    """Keep --act, --click, --key and --wait in the order they were given."""

    def __call__(self, parser, namespace, values, option_string=None):
        namespace.steps = [*(namespace.steps or []), (self.dest, values)]


def build_parser() -> argparse.ArgumentParser:
    actions = "\n".join(f"  {name:<24} {spec['does']}\n  {'':<24} --act \"{spec['example']}\"" for name, spec in ACTIONS.items())
    recipes = "\n".join(f"  {name:<14} {feature['summary']}" for name, feature in FEATURES.items())
    parser = argparse.ArgumentParser(
        prog="npm run drive --",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        description=__doc__.split("\n\n")[1].replace("\n", " "),
        epilog=f"""examples:
  npm run drive -- --freeze 2026-03-20T12:00:00Z --act "selectSatellite 25544 true" --act "updateLayers satellites=false" --shot --video
  npm run drive -- --device "iPhone SE" --freeze 2026-03-20T12:00:00Z --act "focusLocation paris" --shot
  npm run drive -- --recipe satellites
  npm run drive -- --url http://127.0.0.1:4173 --recipe places     # an app you already serve
  npm run drive -- --record --act "focusLocation tokyo" --shot      # save Tokyo's provider answers
  npm run drive -- --link "https://terra.example/#lat=51.5&lon=-0.1&alt=9000&sel=follow:25544" --device phone --wait 10 --shot --video
                                                                     # a bug report's link and device, watched for 10 s

Each run writes state.json, console.log, step-NN.png with --shot and video.webm with --video
to --out, or else to tests/e2e/artifacts/drive/<recipe or time>/. Without --url it first builds
the app and serves it from a folder of its own under tests/e2e/artifacts/runs/, so a test run in the
same checkout is never disturbed; tests/e2e/artifacts/ is ignored by git. Use --freeze for
screenshots that match between runs: while the clock runs, satellites move, and so does a camera
following one. With --link, --freeze replaces the time the link holds.

Offline, as in CI, the app gets only its own files and its /api/ routes, whose providers answer
from the recordings in tests/fixtures/providers/. A provider URL with no recording reads as
unavailable and is listed under missing_recordings. Anything from other hosts, such as place
photos, never loads offline; satellites then fly on the orbits in src/data/satellites.ts. --record
runs the same steps online with its own recording server and saves each provider answer there,
replacing any earlier recording of the same URL, so they work offline afterwards; it lists the
files under recorded, for you to commit. The live event and aurora feeds are never recorded, so
offline they always read as unavailable.

state.json lists every rule checked (rules) and, for each step, what a person sees:
  selection  the open card: satellite, surface (a point or place) or event; following, the
             satellite whose Follow switch is on; measuring; and what the globe draws for them:
             highlight, pin, measured, cameraFollowing, eventLayersShown
  camera     lat, lon, altitudeKm, and motion: flying, approaching (to follow), following, still
  time, layers, feeds, and broken: each rule the step broke, as "rule: what is wrong"
  link       share links: opened, how many the page has opened; restoring, while the last one's
             selection waits for its event feed; problems, each part of it the app could not show
  card       the open card's text, line by line, with what is scrolled out of view
providers (how the /api/ answers got theirs: replay, record or live), missing_recordings and
recorded cover the whole run.

actions for --act (arguments are JSON values; k=v words become one object):
{actions}

recipes (--features lists their files, tests and steps):
{recipes}

exit status: 0 nothing broke; 1 a rule broke, part of a link was not shown, the page threw or an
/api/ route broke (only a 500 counts: a 502, which the live event and aurora feeds give offline,
means a provider was unavailable); 2 could not run, or the app ignored --link.""",
    )
    parser.set_defaults(steps=None)
    parser.add_argument("--act", action=Step, metavar='"NAME ARGS"', help="a step: run an action. Steps (--act, --click, --key, --wait) run in the order given")
    parser.add_argument("--click", action=Step, metavar="SELECTOR", help="click an element, such as #measure-tool-btn")
    parser.add_argument("--key", action=Step, metavar="KEY", help="press a key, such as Escape or h")
    parser.add_argument("--wait", action=Step, type=float, metavar="SEC", help="a step: let SEC seconds of real time pass, then check again; a paused clock stays paused")
    parser.add_argument("--recipe", metavar="NAME", help="run a feature's steps from features.json, then any steps given here")
    parser.add_argument("--link", metavar="LINK", help='open the app with a share link, as a person who follows it does: the whole link or its part from #')
    parser.add_argument("--freeze", metavar="ISO", help="pause the clock at a UTC time first, such as 2026-03-20T12:00:00Z, so runs match")
    parser.add_argument("--device", default="1440x900", help='WIDTHxHEIGHT, a Playwright device such as "iPhone SE", or a bug report\'s Computer (1440x900), Phone (Pixel 7) or Tablet (iPad Pro 11), in any case (default 1440x900)')
    parser.add_argument("--shot", action="store_true", help="screenshot after loading and after each step")
    parser.add_argument("--video", action="store_true", help="record a video of the run; it ends when the last step settles, so end with --wait to watch longer")
    parser.add_argument("--online", action="store_true", help="let the app reach live providers")
    parser.add_argument("--record", action="store_true", help="run online and save every provider answer into tests/fixtures/providers/")
    parser.add_argument("--timeout", type=float, default=30, metavar="SEC", help="how long the camera may take to settle (default 30)")
    parser.add_argument("--url", help="drive an app that is already served here instead of building one")
    parser.add_argument("--out", type=pathlib.Path, metavar="DIR", help="write into DIR itself, replacing only an earlier run's files (default tests/e2e/artifacts/drive/<recipe or time>)")
    parser.add_argument("--features", action="store_true", help="print the feature map and exit")
    parser.add_argument("--actions", action="store_true", help="print the actions and exit")
    parser.add_argument("--check", action="store_true", help="check the arguments and exit; npm run drive does this before it builds")
    return parser


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = build_parser()
    given = list(argv)
    recipe = parser.parse_known_args(argv)[0].recipe
    if recipe is not None:
        if recipe not in FEATURES:
            parser.error(f'no recipe "{recipe}"; recipes: {", ".join(FEATURES)}')
        argv = [*FEATURES[recipe]["drive"], *argv]
    opts = parser.parse_args(argv)
    opts.online = opts.online or opts.record
    opts.given = given
    if opts.freeze is not None:
        try:
            opts.freeze = utc_time(opts.freeze)
        except ValueError as exc:
            parser.error(f"--freeze: {exc}")
    if opts.link is not None:
        try:
            opts.view = link_view(opts.link)
        except ValueError as exc:
            parser.error(f'--link "{opts.link}": {exc}')
        if opts.freeze:
            # The link carries the frozen time, so the app shows its camera at that time: the camera holds
            # still in space while the Earth turns with the clock, so freezing afterwards would move the view.
            opts.view = "&".join([*(part for part in opts.view.split("&") if part.split("=", 1)[0] not in ("t", "paused")),
                                  f"t={opts.freeze}", "paused=1"])
    for kind, value in opts.steps or []:
        if kind == "wait" and not 0 < value <= 600:
            parser.error(f"--wait {value:g}: wait more than 0 and at most 600 seconds")
        if kind == "act":
            try:
                name, _ = parse_act(value)
            except ValueError as exc:
                parser.error(f'--act "{value}": {exc}')
            if name not in ACTIONS:
                parser.error(f'unknown action "{name}"; actions: {", ".join(ACTIONS)}')
    return opts


def utc_time(text: str) -> str:
    """'2026-03-20T12:00:00Z' -> the same, as share links write a time. A time without an offset is UTC,
    as in drive's browser."""
    try:
        moment = datetime.datetime.fromisoformat(text[:-1] + "+00:00" if text.endswith(("Z", "z")) else text)
    except ValueError:
        raise ValueError(f'"{text}" is not an ISO 8601 time, such as 2026-03-20T12:00:00Z') from None
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=datetime.timezone.utc)
    moment = moment.astimezone(datetime.timezone.utc)
    milliseconds = moment.microsecond // 1000
    return moment.strftime("%Y-%m-%dT%H:%M:%S") + (f".{milliseconds:03d}" if milliseconds else "") + "Z"


def link_view(link: str) -> str:
    """What a share link holds after #: 'https://terra.example/#lat=1&lon=2' -> 'lat=1&lon=2'."""
    link = link.strip()
    if "#" in link:
        view = link.split("#", 1)[1]
        if not view:
            raise ValueError("it is empty after #")
        return view
    if "://" in link:
        raise ValueError("it has no view: a share link holds the view after #")
    if not link:
        raise ValueError("it is empty")
    return link


def parse_value(text: str):
    try:
        return json.loads(text)
    except ValueError:
        return text


def parse_act(text: str) -> tuple[str, list]:
    """'updateLayers satellites=false' -> ('updateLayers', [{'satellites': False}])."""
    words = shlex.split(text)
    if not words:
        raise ValueError("name an action")
    args: list = []
    fields: dict | None = None
    for word in words[1:]:
        key, sep, value = word.partition("=")
        if sep and FIELD.match(key):
            if fields is None:
                fields = {}
                args.append(fields)
            fields[key] = parse_value(value)
        else:
            args.append(parse_value(word))
    return words[0], args


def print_features() -> None:
    for name, feature in FEATURES.items():
        print(f"{name}: {feature['summary']}")
        print(f"  files: {', '.join(feature['files'])}")
        print(f"  tests: {', '.join(feature['tests'])}")
        print(f"  drive: npm run drive -- --recipe {name}")
        print(f"         = npm run drive -- {shlex.join(feature['drive'])}\n")


def print_actions() -> None:
    for name, spec in ACTIONS.items():
        print(f"{name} {spec['args']}".rstrip())
        print(f"  {spec['does']}")
        print(f'  --act "{spec["example"]}"\n')


def context_options(pw, device: str) -> dict:
    device = REPORTED_DEVICES.get(device.lower(), device)
    size = SIZE.match(device)
    if size:
        options = {"viewport": {"width": int(size[1]), "height": int(size[2])}, "device_scale_factor": 1}
    elif device in pw.devices:
        options = {k: v for k, v in pw.devices[device].items() if k != "default_browser_type"}
    else:
        raise ValueError(f'unknown device "{device}"; use WIDTHxHEIGHT, a Playwright device name such as "iPhone SE", '
                         f'or a bug report\'s {", ".join(REPORTED_DEVICES)}')
    return {**options, "timezone_id": "UTC", "locale": "en-US"}


def quiet_playwright_exit() -> None:
    """Playwright stopped before it launched a browser leaves asyncio a pending task, which asyncio reports as
    the process exits. Call this once drive has said what went wrong, or checked what it needed."""
    import logging

    logging.getLogger("asyncio").setLevel(logging.CRITICAL)


def check_device(device: str) -> int:
    """--check: 0 when drive knows the device, else 2. A WIDTHxHEIGHT needs no browser; a name asks Playwright."""
    if SIZE.match(REPORTED_DEVICES.get(device.lower(), device)):
        return 0
    from playwright.sync_api import sync_playwright

    quiet_playwright_exit()
    try:
        with sync_playwright() as pw:
            context_options(pw, device)
    except ValueError as exc:
        print(f"drive: {exc}", file=sys.stderr)
        return 2
    return 0


def drive(browser, base_url: str, opts: argparse.Namespace, out: pathlib.Path, options: dict) -> int:
    """Run the steps in a fresh context made with `options` and write the evidence to out. Returns the exit status."""
    url = f"{base_url}/?debug" + (f"#{opts.view}" if opts.link is not None else "")
    out.mkdir(parents=True, exist_ok=True)
    for pattern in OUTPUTS:  # only what an earlier run wrote: --out may name a folder with other files
        for old in out.glob(pattern):
            old.unlink()
    if opts.video:
        options.update(record_video_dir=str(out / "video"), record_video_size=options["viewport"])
    import helpers  # main() put tests/e2e on sys.path

    context = browser.new_context(**options)
    if not opts.online:
        context.route("**/*", helpers.offline_route(base_url))
    page = context.new_page()
    missing = helpers.track_missing_recordings(page, base_url)
    api_modes: dict[str, str] = {}
    server_errors: list = []  # /api/ answers with status 500: a route or the local server broke

    def note_api_mode(response) -> None:
        path = response.url.removeprefix(base_url)
        if ROUTE.match(path):
            api_modes[path] = response.headers.get(helpers.PROVIDERS_HEADER, "live")
            if response.status == 500:
                server_errors.append(response)

    page.on("response", note_api_mode)

    def recording_files() -> dict[str, int]:
        return {str(path.relative_to(helpers.RECORDINGS)): path.stat().st_mtime_ns for path in helpers.RECORDINGS.rglob("*.json")}

    recordings_before = recording_files() if opts.record else {}
    console: list[str] = []
    page_errors: list[str] = []

    def note_console(message) -> None:
        url = (message.location or {}).get("url", "")
        # Chromium names a resource that failed to load only in the message's location.
        where = f" {url}" if url and message.text.startswith("Failed to load resource") else ""
        console.append(f"[{message.type}] {message.text}{where}")

    page.on("console", note_console)
    page.on("requestfailed", lambda request: console.append(f"[request failed] {request.method} {request.url}: {request.failure}"))
    page.on("pageerror", lambda error: (page_errors.append(str(error)), console.append(f"[pageerror] {error}")))

    records: list[dict] = []
    rules: list[str] = []
    status = 0
    problem = ""
    reported_errors = 0
    reported_server_errors = 0
    reported_link = (0, 0)  # (links opened, problems of the last one reported): each problem fails one step

    def observe(label: str) -> None:
        nonlocal status, reported_errors, reported_server_errors, reported_link
        settled = page.evaluate("(ms) => window.__terra.idle(ms)", int(opts.timeout * 1000))
        state = page.evaluate("() => window.__terra.state()")
        card = page.evaluate("(selector) => document.querySelector(selector)?.innerText ?? null", helpers.INSPECTOR)
        lines = None if card is None else [line.strip() for line in card.splitlines() if line.strip()]
        record = {"step": label, "settled": settled, "state": state, "card": lines}
        failures = [*state["broken"]]
        link = state["link"]
        if link["opened"] != reported_link[0]:
            reported_link = (link["opened"], 0)
        failures += [f"part of the link was not shown: {problem}" for problem in link["problems"][reported_link[1]:]]
        reported_link = (link["opened"], len(link["problems"]))
        if not settled:
            camera = state["camera"]
            if link["restoring"]:
                failures.append(f"the link's selection was still waiting for its event feed after {opts.timeout:g} s")
            if camera["framing"] or camera["motion"] not in ("still", "following") or not link["restoring"]:
                failures.append(f"the camera did not settle within {opts.timeout:g} s ({camera['motion']})")
        failures += [f"the page threw: {error}" for error in page_errors[reported_errors:]]
        reported_errors = len(page_errors)
        failures += [server_failure(response, base_url) for response in server_errors[reported_server_errors:]]
        reported_server_errors = len(server_errors)
        if failures:
            record["failures"] = failures
            status = max(status, 1)
        if opts.shot:
            page.evaluate("() => new Promise((resolve) => requestAnimationFrame(() => resolve()))")
            record["shot"] = f"step-{len(records):02d}.png"
            page.screenshot(path=str(out / record["shot"]))
        records.append(record)

    try:
        page.goto(url, wait_until="domcontentloaded", timeout=60_000)
        try:
            page.wait_for_function("() => window.__terra?.state().ready", timeout=120_000)
        except Exception as exc:
            raise RuntimeError(f"the app did not start: no window.__terra after 120 s ({exc.__class__.__name__})") from exc
        rules = page.evaluate("() => window.__terra.rules()")
        # The app opens a link as it starts, before window.__terra exists.
        if opts.link is not None and page.evaluate("() => window.__terra.state().link.opened") == 0:
            raise RuntimeError("the app ignored --link: a share link needs lat (-90 to 90) and lon (-180 to 180) after #")
        if opts.freeze:  # a --link already holds this time; this freezes a link whose t= the app could not read
            page.evaluate("(iso) => window.__terra.freeze(iso)", opts.freeze)
        observe("load")
        for kind, value in opts.steps or []:
            label = f"{kind} {value:g}" if kind == "wait" else f"{kind} {value}"
            try:
                if kind == "act":
                    name, args = parse_act(value)
                    page.evaluate("async ([name, args]) => { await window.__terra.act(name, ...args); }", [name, args])
                elif kind == "click":
                    page.locator(value).first.click(timeout=10_000)
                elif kind == "wait":
                    page.wait_for_timeout(value * 1000)
                else:
                    page.keyboard.press(value)
            except Exception as exc:
                raise RuntimeError(f"step {len(records)} ({label}) could not run: {first_line(exc)}") from exc
            observe(label)
    except Exception as exc:  # the run stops; what it saw so far is still written
        problem = str(exc) if isinstance(exc, RuntimeError) else f"{exc.__class__.__name__}: {first_line(exc)}"
        status = 2
    finally:
        context.close()  # also finishes the video

    want = "record" if opts.record else None if opts.online else "replay"
    stray = sorted(path for path, mode in api_modes.items() if want and mode != want)
    if stray and status < 2:
        how = ("start it with TERRA_PROVIDERS=record, or leave out --url so drive starts one" if opts.record
               else "drive's own server (leave out --url) or npm run dev can replay them")
        problem = f"the server answered {stray[0]} with {api_modes[stray[0]]} providers, not {want}: {how}"
        status = 2

    recorded = sorted(name for name, mtime in recording_files().items() if recordings_before.get(name) != mtime) if opts.record else []
    (out / "console.log").write_text("\n".join(console) + "\n")
    (out / "state.json").write_text(
        json.dumps(
            {
                "url": url,
                "device": opts.device,
                "online": opts.online,
                "providers": sorted(set(api_modes.values())),
                "missing_recordings": {api: sorted(urls) for api, urls in sorted(missing.items())},
                "recorded": recorded,
                "freeze": opts.freeze,
                "link": opts.link,
                "status": status,
                "problem": problem or None,
                "rules": rules,
                "page_errors": page_errors,
                "steps": records,
            },
            indent=2,
        )
        + "\n"
    )
    if page.video:
        # Every page of the context records one, a popup a step opened too: keep the app's own.
        page.video.save_as(out / "video.webm")
        shutil.rmtree(out / "video", ignore_errors=True)
    report(base_url, opts, out, records, status, problem, missing, recorded)
    return status


def server_failure(response, base_url: str) -> str:
    """What an /api/ answer with status 500 says went wrong (scripts/localApi.ts names it in a header)."""
    import helpers

    error = response.headers.get(helpers.SERVER_ERROR_HEADER)
    return f"the server answered {response.url.removeprefix(base_url)} with 500" + (f": {error}" if error else "")


def first_line(exc: Exception) -> str:
    return (str(exc).splitlines() or [""])[0]


def record_command(argv: list[str]) -> str:
    """The command that runs these steps again online and records what the providers answer."""
    kept: list[str] = []
    skip = False
    for arg in argv:
        if skip or arg in ("--online", "--record") or arg.startswith("--url="):
            skip = False
        elif arg == "--url":
            skip = True
        else:
            kept.append(arg)
    return shlex.join(["npm", "run", "drive", "--", "--record", *kept])


def report(base_url, opts, out, records, status, problem, missing, recorded) -> None:
    import helpers

    mode = "online, recording providers" if opts.record else "online" if opts.online else "offline, recorded providers"
    frozen = f"  frozen at {opts.freeze}" if opts.freeze else ""
    device = REPORTED_DEVICES.get(opts.device.lower())
    device = f"{opts.device} ({device})" if device else opts.device
    linked = f"#{opts.view}" if opts.link is not None else ""
    print(f"drive: {base_url}/?debug{linked}  {device}  {mode}{frozen}")
    for index, record in enumerate(records):
        failures = record.get("failures", [])
        print(f"  {index:>2}  {record['step']:<48} {'ok' if not failures else 'FAIL  ' + failures[0]}")
        for failure in failures[1:]:
            print(f"  {'':>2}  {'':<48} FAIL  {failure}")
    if missing:
        print(helpers.missing_recordings_report(missing, record_command(opts.given)))
    if opts.record:
        print(f"saved {len(recorded)} provider recording(s) in tests/fixtures/providers/; commit them:" if recorded else "saved no provider recordings")
        for name in recorded:
            print(f"  {name}")
    if problem:
        print(f"could not run: {problem}")
    broken = sum(len(record.get("failures", [])) for record in records)
    unrecorded = len({url for urls in missing.values() for url in urls})
    verdict = {0: "PASS", 1: f"FAIL: {broken} problem(s)", 2: "ERROR"}[status]
    if status == 0 and unrecorded:
        verdict += f", but {unrecorded} provider URL(s) had no recording (listed above)"
    files = ", ".join(sorted(path.name for path in out.iterdir()))
    print(f"{verdict}. Evidence in {display(out)}/ ({files})")


def display(path: pathlib.Path) -> str:
    try:
        return str(path.resolve().relative_to(pathlib.Path.cwd()))
    except ValueError:
        return str(path)


def main(argv: list[str]) -> int:
    opts = parse_args(argv)
    if opts.features:
        print_features()
        return 0
    if opts.actions:
        print_actions()
        return 0
    if opts.check:
        return check_device(opts.device)
    if not opts.url:
        print("drive: --url is required; `npm run drive` builds and serves the app and passes it", file=sys.stderr)
        return 2
    sys.path.insert(0, str(E2E_DIR))
    from playwright.sync_api import sync_playwright

    import helpers

    name = opts.recipe or datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    out = opts.out or DEFAULT_OUT / name
    try:
        with sync_playwright() as pw:
            options = context_options(pw, opts.device)  # before a browser starts or an earlier run's files go
            browser = helpers.launch_chromium(pw.chromium)
            try:
                return drive(browser, opts.url.rstrip("/"), opts, out, options)
            finally:
                browser.close()
    except Exception as exc:  # the device, Chromium, the browser context or the --out folder: nothing was driven
        print(f"drive: could not run: {first_line(exc)}", file=sys.stderr)
        quiet_playwright_exit()
        return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
