"""Check localized planning paths, result summaries, and keyboard disclosures."""
import os
from pathlib import Path
from shutil import which
import socket
import subprocess
from tempfile import TemporaryDirectory
import time
from urllib.request import urlopen

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
CHROME = os.environ.get("CHROME_BIN") or which("chromium") or which("google-chrome")
if not CHROME:
    raise SystemExit("Set CHROME_BIN to an installed Chromium browser.")

def check_entry_loading(browser, origin):
    # Each entry should function without loading unrelated product routes.
    group = {"home.js", "auth-ui.js", "organizer.js", "poll-ui.js", "series-ui.js", "candidate-fields.js", "candidate-edit.js"}
    for path, selector, expected in [
        ("/", "#hero-start", "home.js"),
        ("/login", 'input[type="password"]', "auth-ui.js"),
        ("/new", 'input[type="password"]', "auth-ui.js"),
        ("/demo", "#vote", "poll-ui.js"),
    ]:
        with browser.new_context() as context:
            page = context.new_page()
            page.goto(f"{origin}{path}?lang=en")
            page.locator(selector).wait_for()
            modules = page.evaluate("""() => performance.getEntriesByType('resource')
                .map(entry => new URL(entry.name).pathname.split('/').pop())""")
            assert group.intersection(modules) == {expected}, (path, modules)

    with browser.new_context() as context:
        page = context.new_page()
        held = []
        page.route("**/poll-ui.js", lambda route: held.append(route))
        page.goto(origin + "/?lang=en")
        page.locator("#hero-explore").click()
        # Keep the demo module in flight until a later navigation finishes.
        page.wait_for_url("**/demo")
        page.locator('#head a[href="/login"]').click()
        page.locator('input[type="password"]').wait_for()
        assert len(held) == 1, held
        with page.expect_response(lambda response: response.url.endswith("/poll-ui.js")):
            held[0].continue_()
        page.wait_for_load_state("networkidle")
        assert page.url.endswith("/login") and page.locator('input[type="password"]').is_visible()
        assert page.locator("#vote").count() == 0
        page.unroute("**/poll-ui.js")
        page.go_back()
        page.locator("#vote").wait_for()

    with browser.new_context() as context:
        page = context.new_page()
        page.route("**/auth-ui.js", lambda route: route.abort())
        page.goto(origin + "/new?lang=en")
        page.locator("#again").wait_for()
        assert "http" not in page.locator("#main p").inner_text()
        page.unroute("**/auth-ui.js")
        page.locator("#again").click()
        page.locator('input[type="password"]').wait_for()
    print("Cold entries, interrupted navigation and failed-load recovery passed.", flush=True)

def check_page(page, origin, lang, width, height, touch):
    page.goto(f"{origin}/?lang={lang}")
    page.locator("#hero-start").wait_for()
    page.evaluate("document.fonts.ready")
    result = page.locator(".result-lead")
    if width <= 390:
        box = result.bounding_box()
        assert box and box["y"] + box["height"] <= height, (lang, width, box)
    # Time labels refer to actual positions on the four-hour diagram.
    marks = page.locator(".weave-axis span")
    track = page.locator(".weave-track").first.bounding_box()
    for i in (1, 2, 3):
        box = marks.nth(i).bounding_box()
        assert abs(box["x"] + box["width"]/2 - (track["x"] + i*track["width"]/4)) < 1
    assert page.locator(".team-story a").get_attribute("href") == "/demo"
    team = page.locator(".suite-bottom a")
    assert team.get_attribute("href") == "/workspaces"
    team.click()
    page.locator("#authform").wait_for()
    assert page.locator(".identity-form header p").inner_text() == (
        "登录后，进入你的团队空间。" if lang == "zh" else "Sign in to open your team spaces.")
    page.go_back(); page.locator("#hero-start").wait_for()
    guide = "/en/guide" if lang == "en" else "/guide"
    steps = page.locator(".planning-steps a")
    assert steps.count() == 3
    for i, fragment in enumerate(("invite", "respond", "decide")):
        step = steps.nth(i)
        assert step.get_attribute("href") == guide + "#" + fragment
        assert step.bounding_box()["height"] >= 44
    # The destination includes a real chapter in the reader's selected language.
    steps.nth(1).focus()
    page.keyboard.press("Enter")
    page.wait_for_url("**" + guide + "#respond")
    page.locator("#respond h2").wait_for()
    page.go_back(); page.locator("#hero-start").wait_for()
    buttons = page.locator("[data-suite]")
    for btn in buttons.all():
        hit = btn.bounding_box()
        assert hit and hit["height"] >= 43.99 and hit["width"] >= 43.99, (lang, width, btn.inner_text(), hit)
    assert page.locator("html").evaluate("(el) => el.scrollWidth") == width

    for idx, path, fragment in [(0, "/new", None), (1, "/series/new", "series"), (2, "/appointment-types", "appointments")]:
        page.locator(f'[data-suite="{idx}"]').focus()
        page.keyboard.press("Space")
        assert page.locator(f'[data-suite="{idx}"]').get_attribute("aria-pressed") == "true"
        assert page.locator("#hero-start").get_attribute("href") == path
        secondary = page.locator("#hero-explore")
        if fragment:
            guide = ("/en/guide" if lang == "en" else "/guide") + "#" + fragment
            assert secondary.get_attribute("href") == guide
            secondary.click()
            assert page.url.endswith(guide)
            heading = page.locator("#" + fragment + " h2")
            assert heading.is_visible()
            page.go_back()
            page.locator("#preview").wait_for()
        else:
            assert secondary.get_attribute("href") == "/demo"

    page.locator('[data-suite="0"]').click()
    for scene, expected in enumerate(([2, 4, 2], [4, 2, 1], [2, 1, 4])):
        button = page.locator(f'[data-scene="{scene}"]')
        assert button.bounding_box()["height"] >= 44
        button.tap() if touch else button.click()
        assert button.get_attribute("aria-pressed") == "true"
        rows = page.locator(".agreement-list li")
        assert [row.locator(".filled").count() for row in rows.all()] == list(expected)
        winning_time = rows.nth(expected.index(4)).locator(".agreement-date").inner_text()
        assert winning_time == result.locator("strong").inner_text()
        summary = page.locator(".sample-breakdown summary")
        summary.focus()
        page.keyboard.press("Enter")
        assert page.locator(".preview-table").is_visible()
        counts = page.locator(".preview-table tbody tr").first.locator(".matrix-count")
        assert [int(c.inner_text()) for c in counts.all()] == list(expected)
        assert page.locator("html").evaluate("(el) => el.scrollWidth") == width
        page.keyboard.press("Space")
        assert not page.locator(".preview-table").is_visible()

with TemporaryDirectory(prefix="rendeloom-planning-") as tmp:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    server = subprocess.Popen(["node", "server/start.mjs"], cwd=ROOT, stdout=subprocess.DEVNULL,
        env={**os.environ, "HOST": "127.0.0.1", "PORT": str(port),
             "PUBLIC_ORIGIN": origin, "DATABASE_PATH": str(Path(tmp) / "local.sqlite")})
    try:
        for _ in range(100):
            try:
                if urlopen(origin + "/healthz", timeout=.5).status == 200:
                    break
            except OSError:
                time.sleep(.1)
        else:
            raise RuntimeError("Local app did not become ready.")
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=CHROME)
            check_entry_loading(browser, origin)
            for lang in ("zh", "en"):
                for width, height in [(320, 800), (390, 844), (834, 1194), (1440, 900)]:
                    touch = width < 1000
                    ctx = browser.new_context(viewport={"width": width, "height": height},
                        is_mobile=touch, has_touch=touch, reduced_motion="reduce", locale="en-US" if lang == "en" else "zh-CN")
                    try:
                        page = ctx.new_page()
                        errors = []
                        page.on("pageerror", lambda e: errors.append(str(e)))
                        check_page(page, origin, lang, width, height, touch)
                        assert not errors, errors
                        print(f"{lang} {width}×{height}: choices, breakdown and destinations passed.", flush=True)
                    finally:
                        ctx.close()
            browser.close()
    finally:
        server.terminate()
        server.wait()
