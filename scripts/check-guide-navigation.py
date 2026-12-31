"""Check native reading links, responsive chapter navigation and language continuity."""
from pathlib import Path
import os
import runpy
import shutil
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
application = runpy.run_path(str(ROOT / "scripts/check-account-entry.py"))["application"]

def check(browser, origin, w, h, lang):
    paths = ("/guide", "/en/guide") if lang == "zh" else ("/en/guide", "/guide")
    ctx = browser.new_context(viewport={"width":w,"height":h}, reduced_motion="reduce")
    page = ctx.new_page()
    page.set_default_timeout(5000)
    problems = []
    page.on("pageerror",lambda e:problems.append(str(e)))
    try:
        page.goto(origin + paths[0])
        page.locator(".jump.enhanced").wait_for()
        assert page.locator(".chapter").count() == 8
        toggle = page.locator(".guide-toggle")
        def open_menu():
            if toggle.is_visible() and toggle.get_attribute("aria-expanded") != "true":
                toggle.click()
        def current(section):
            page.wait_for_function("(s)=>document.querySelector('.jump ol a[aria-current=location]')?.hash === '#'+s", arg=section)
        if w < 768:
            assert toggle.is_visible() and not page.locator("#guide-links").is_visible()
            toggle.focus(); page.keyboard.press("Space")
            page.keyboard.press("Tab")
            assert page.locator(".jump ol a").first.evaluate("e=>e===document.activeElement")
            page.keyboard.press("Escape")
            assert toggle.evaluate("e=>e===document.activeElement") and not page.locator("#guide-links").is_visible()
        open_menu()
        link = page.locator('.jump ol a[href="#calendar"]')
        link.focus()
        page.keyboard.press("Enter")
        page.wait_for_url(origin + paths[0] + "#calendar")
        current("calendar")
        assert page.locator("#calendar").evaluate("e=>e===document.activeElement")
        assert page.locator("#calendar h2").bounding_box()["y"] >= 0
        if w < 768:
            assert not page.locator("#guide-links").is_visible()
        open_menu()
        localized = page.locator(".guide-lang")
        assert localized.get_attribute("href") == paths[1] + "#calendar"
        localized.click()
        page.wait_for_url(origin + paths[1] + "#calendar")
        current("calendar")
        assert 0 <= page.locator("#calendar h2").bounding_box()["y"] < h/2
        page.go_back()
        page.wait_for_url(origin + paths[0] + "#calendar")
        current("calendar")
        # A paragraph reached by scrolling, without changing the old fragment,
        # should determine the language destination.
        page.locator("#series").evaluate("e=>e.scrollIntoView({block:'start',behavior:'instant'})")
        current("series")
        assert page.locator("header [hreflang]").get_attribute("href") == paths[1] + "#series"
        # An individual answer opens in both languages, including on a fresh load.
        page.goto(origin + paths[0] + "#account-recovery")
        assert page.locator("#account-recovery").evaluate("e=>e.open")
        open_menu()
        assert localized.get_attribute("href") == paths[1] + "#account-recovery"
        localized.click()
        page.wait_for_url(origin + paths[1] + "#account-recovery")
        assert page.locator("#account-recovery").evaluate("e=>e.open")
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        assert not problems,problems
    finally:
        ctx.close()
    ctx=browser.new_context(viewport={"width":w,"height":h},java_script_enabled=False)
    try:
        p=ctx.new_page()
        p.goto(origin+paths[0])
        assert p.locator(".jump ol a").count()==8 and p.locator(".chapter").count()==8
        p.locator('.jump a[href="#appointments"]').click()
        assert p.url.endswith("#appointments")
        assert p.locator("#appointments h2").is_visible()
    finally:
        ctx.close()
    print(f"{lang}: {w}x{h} chapter menu, keyboard, language, browser history, direct answer and no-script reading passed",flush=True)

if __name__=="__main__":
    chrome=os.getenv("CHROME_BIN") or shutil.which("google-chrome") or shutil.which("chromium")
    with application() as origin, sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=chrome)
        try:
            for w,h in [(320,800),(390,844),(834,1194),(1440,900)]:
                for lang in ("zh","en"):
                    check(browser,origin,w,h,lang)
        finally:
            browser.close()
