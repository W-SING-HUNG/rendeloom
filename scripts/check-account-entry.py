"""Exercise accessible account entry and the recovery-code lifecycle locally."""
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import quote
from urllib.request import urlopen
from secrets import token_hex
import os, shutil, socket, subprocess, time
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
CHROME = os.getenv("CHROME_BIN") or shutil.which("google-chrome") or shutil.which("chromium")

@contextmanager
def application():
    with TemporaryDirectory(prefix="rendeloom-account-") as temporary:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        origin = f"http://127.0.0.1:{port}"
        server = subprocess.Popen(["node", "server/start.mjs"], cwd=ROOT, env={
            **os.environ, "HOST": "127.0.0.1", "PORT": str(port), "PUBLIC_ORIGIN": origin,
            "DATABASE_PATH": str(Path(temporary) / "account.sqlite")
        })
        try:
            for _ in range(100):
                try:
                    if urlopen(origin + "/healthz", timeout=1).status == 200:
                        break
                except OSError:
                    time.sleep(.1)
            yield origin
        finally:
            server.terminate()
            server.wait(timeout=8)

def run(browser, origin, w, h, touch, lang):
    context = browser.new_context(viewport={"width":w,"height":h}, has_touch=touch,
                                  locale="en-US" if lang=="en" else "zh-CN",
                                  reduced_motion="reduce")
    page=context.new_page()
    page.set_default_timeout(6500)
    page_errors=[]
    page.on("pageerror", lambda e: page_errors.append(str(e)))
    dest="/calendar?lang="+lang
    suffix="?lang="+lang+"&next="+quote(dest,safe="")
    def goto(route):
        assert page.goto(origin+route+suffix).ok
        page.locator("#authform").wait_for()
    def fill_email(value):
        page.locator("#auth-email").fill(value)
    def fill_password(value):
        page.locator("#auth-password").fill(value)
    def submit():
        page.locator("#authform button[type=submit]").click()
    def dismiss_receipt():
        code=page.locator(".recovery code").inner_text()
        assert code and page.locator("main h1").evaluate("e=>e===document.activeElement")
        page.locator("#saved").click()
        page.wait_for_url("**/calendar?lang="+lang)
        return code
    def logout():
        assert page.goto(origin+"/account?lang="+lang).ok
        page.locator("#logout").click()
        page.locator("header a[href='/login']").wait_for()
    try:
        goto("/login")
        email=page.locator("#auth-email");password=page.locator("#auth-password")
        assert email.get_attribute("autocomplete")=="username"
        assert password.get_attribute("autocomplete")=="current-password"
        assert password.evaluate("e=>e.labels.length===1 && !e.labels[0].querySelector('button,input,a')")
        for locator in (email,password,page.locator(".auth-submit")):
            r=locator.bounding_box()
            assert 44<=r["height"] and r["width"]<=337 and 0<=r["x"]<w
        assert page.evaluate("document.documentElement.scrollWidth")<=w
        assert page.locator(".identity-form header p").inner_text() == ("登录后，查看你的日历。" if lang=="zh" else "Sign in to see your calendar.")
        assert page.locator("header .nav-start").is_hidden()
        assert page.locator(".auth-print").is_visible()==(w>=750)
        password.focus();page.keyboard.press("Tab")
        assert page.locator(".pw-toggle").evaluate("e=>e===document.activeElement")
        page.keyboard.press("Enter");assert password.get_attribute("type")=="text"
        page.keyboard.press("Enter");assert password.get_attribute("type")=="password"
        unique=token_hex(5)
        username=f"account-{unique}@example.test"
        old="Tulip-River-"+unique+"-Moss"
        new="Silver-Bay-"+unique+"-Cedar"
        page.locator(".auth-alternate a").click()
        page.locator("#auth-name").fill("Reader")
        assert password.get_attribute("autocomplete")=="new-password"
        fill_email(username);fill_password(old);submit()
        code=dismiss_receipt();logout()
        goto("/login")
        fill_email(username);fill_password("An-Incorrect-Passphrase-44");submit()
        page.locator("[role=alert][data-error]").wait_for()
        assert email.input_value()==username
        page.locator(".auth-forgot").click()
        page.locator("#auth-code").wait_for()
        fill_email(username);page.locator("#auth-code").fill(code);fill_password(new);submit()
        updated=dismiss_receipt()
        assert updated!=code
        logout();goto("/login")
        fill_email(username);fill_password(old);submit()
        page.locator("[role=alert][data-error]").wait_for()
        fill_password(new);submit();page.wait_for_url("**/calendar?lang="+lang)
        assert not page_errors,page_errors
        print(f"{w}x{h} {lang}: account creation, keyboard, error, recovery, rotated password, return route passed.",flush=True)
    finally:
        context.close()

if __name__=="__main__":
    if not CHROME: raise SystemExit("Set CHROME_BIN to a Chromium executable.")
    with application() as origin, sync_playwright() as p:
        browser=p.chromium.launch(executable_path=CHROME)
        for size in [(320,760,True,"en"),(390,844,True,"zh"),(768,1024,True,"en"),(1440,900,False,"zh")]:
            run(browser,origin,*size)
        browser.close()
