"""Compare TERRA startup across builds using fresh contexts and only bundled data."""
import argparse
import json
import statistics

from playwright.sync_api import sync_playwright

import helpers as H


# TERRA renders the scene offscreen and submits one final pass to the canvas.
# Count all commands in each frame, including the work done on intermediate targets.
INSTRUMENT_WEBGL = """
(() => {
  // Pin live UTC while preserving the browser's native performance timeline.
  Date.now = () => Date.UTC(2026, 2, 20, 12);
  const gl = WebGL2RenderingContext.prototype;
  const frames = window.terraBenchmarkFrames = [];
  let draws = 0, screen = true;
  const bind = gl.bindFramebuffer;
  gl.bindFramebuffer = function(target, fb) {
    if (target !== this.READ_FRAMEBUFFER) screen = fb === null;
    return bind.call(this, target, fb);
  };
  for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
    const draw = gl[name];
    gl[name] = function(...args) {
      const result = draw.apply(this, args);
      draws++;
      if (screen) {
        frames.push({ms: performance.now(), draws});
        draws = 0;
      }
      return result;
    };
  }
})();
"""


def bundled_only(route):
    url = route.request.url
    if url.startswith(H.BASE_URL + "/") and "/api/" not in url:
        route.continue_()
    else:
        route.abort()


def sample(browser, width, height, touch):
    context = browser.new_context(
        viewport={"width": width, "height": height},
        device_scale_factor=3 if touch else 1,
        is_mobile=touch, has_touch=touch, locale="en-US", timezone_id="UTC",
    )
    try:
        page = context.new_page()
        page.route("**/*", bundled_only)
        page.add_init_script(INSTRUMENT_WEBGL)
        page.goto(H.BASE_URL, wait_until="domcontentloaded")
        page.wait_for_function("() => window.terraBenchmarkFrames.length >= 36", timeout=H.APP_READY_TIMEOUT_MS)
        frames = page.evaluate("window.terraBenchmarkFrames.slice(0, 36)")
        sizes = page.evaluate("""() => performance.getEntriesByType('resource')
            .filter(e => e.name.includes('/textures/')).map(e => e.encodedBodySize)""")
        if not sizes or any(size == 0 for size in sizes):
            raise RuntimeError(f"Incomplete resource timing data for textures: {sizes}")
        return {
            "first_submission_ms": round(frames[0]["ms"]),
            "texture_bytes": sum(sizes),
            "draws_per_frame": statistics.median(frame["draws"] for frame in frames[-10:]),
            "frame_interval_ms": round(statistics.median(
                b["ms"] - a["ms"] for a, b in zip(frames[-11:-1], frames[-10:])
            ), 1),
        }
    finally:
        context.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", choices=("chromium", "webkit"), default="chromium")
    parser.add_argument("--runs", type=int, default=3)
    parser.add_argument("--executable-path")
    args = parser.parse_args()
    if args.runs < 1:
        parser.error("--runs must be positive")
    with sync_playwright() as pw:
        browser = getattr(pw, args.browser).launch(
            args=H.LAUNCH_ARGS if args.browser == "chromium" else [],
            executable_path=args.executable_path,
        )
        for width, height, touch in [(390, 844, True), (1280, 800, False)]:
            samples = [sample(browser, width, height, touch) for _ in range(args.runs)]
            medians = {key: statistics.median(row[key] for row in samples) for key in samples[0]}
            print(json.dumps({"browser": args.browser, "width": width, "height": height,
                              "samples": samples, "medians": medians}), flush=True)
        browser.close()


if __name__ == "__main__":
    main()
