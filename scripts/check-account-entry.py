"""Exercise accessible account entry and the recovery-code lifecycle locally."""
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import quote
from urllib.request import urlopen
from secrets import token_hex
import os, shutil, socket, subprocess, time
from playwright.sync_api import sync_playwright, expect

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
    clipboard_test = w == 390 and browser.browser_type.name == "chromium"
    if clipboard_test:
        context.grant_permissions(["clipboard-read", "clipboard-write"], origin=origin)
    pasted = "Synthetic pasted passphrase 48"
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
    def hold_auth(mode):
        form = page.locator("#authform")
        fields = form.locator("input[name]").all()
        submitted = {field.get_attribute("name"): field.input_value() for field in fields}
        pattern = "**/api/auth/" + mode
        held = []
        def capture(route):
            assert route.request.method == "POST"
            held.append(route)
        page.route(pattern, capture)
        page.locator("#auth-password").press("Enter")
        for _ in range(100):
            if held:
                break
            page.wait_for_timeout(30)
        assert len(held) == 1, "Expected a real authentication request"
        assert held[0].request.post_data_json == submitted
        return form, fields, submitted, pattern, held, capture
    def pending_submit(mode, response_status, programmatic_change=False, disconnect=False):
        form, fields, submitted, pattern, held, capture = hold_auth(mode)
        button = form.locator("button[type=submit]")
        status = page.locator("#authform + [data-form-status]")
        labels = {"login": ("正在登录…", "Signing in…"),
                  "register": ("正在创建账户…", "Creating account…"),
                  "recover": ("正在更新密码…", "Updating password…")}
        waiting = labels[mode][lang == "en"]
        expect(form).to_have_attribute("aria-busy", "true")
        expect(button).to_be_disabled()
        expect(button).to_have_text(waiting)
        expect(status).to_have_text(waiting)
        expect(status).to_have_attribute("role", "status")
        expect(status).to_have_attribute("aria-live", "polite")
        assert status.evaluate("e => !e.closest('[aria-busy=true]')")
        assert password.evaluate("e=>e===document.activeElement"), "Pending submission displaced keyboard focus"
        for field in fields:
            expect(field).to_be_enabled()
            assert field.evaluate("e=>e.readOnly") and not field.is_editable(), "Submitted field is still editable"
            field.focus()
            assert field.evaluate("e=>e===document.activeElement"), "Read-only credential lost focusability"
            field.press("End")
            page.keyboard.insert_text("X")
            assert field.input_value() == submitted[field.get_attribute("name")], "Typing changed an in-flight credential"
        password.focus()
        if clipboard_test:
            page.evaluate("(value)=>navigator.clipboard.writeText(value)", pasted)
            page.keyboard.press("Control+V")
            assert password.input_value() == submitted["password"], "Pasting changed an in-flight credential"
        page.keyboard.press("Tab")
        toggle = page.locator(".pw-toggle")
        assert toggle.evaluate("e=>e===document.activeElement")
        page.keyboard.press("Enter")
        assert password.get_attribute("type") == "text" and password.evaluate("e=>e.readOnly")
        assert password.input_value() == submitted["password"]
        assert toggle.get_attribute("aria-label") == ("隐藏密码" if lang=="zh" else "Hide password")
        page.keyboard.press("Enter")
        assert password.get_attribute("type") == "password" and password.evaluate("e=>e.readOnly")
        # Neither a repeated Enter nor a requestSubmit call can duplicate
        # the authentication request while its first result is pending.
        password.press("Enter");form.evaluate("f=>f.requestSubmit()")
        page.wait_for_timeout(100)
        assert len(held) == 1
        if programmatic_change:
            # An extension/password manager can bypass native interaction.
            # A failed response still belongs to the original submission.
            form.evaluate("""f => {
                f.elements.email.value='different@example.test';
                f.elements.password.value='Different synthetic credential 48';
            }""")
            assert password.input_value() != submitted["password"]
        try:
            if disconnect:
                held[0].abort()
            else:
                with page.expect_response(lambda r: r.url.endswith("/api/auth/"+mode) and r.status==response_status):
                    held[0].continue_()
        finally:
            page.unroute(pattern, capture)
        if disconnect or response_status >= 400:
            error = form.locator("[data-error]")
            expect(error).to_be_visible()
            expect(button).to_be_enabled()
            expect(form).not_to_have_attribute("aria-busy","true")
            expect(status).to_have_text("")
            assert error.evaluate("e=>e===document.activeElement"), "Failure did not restore error focus"
            for field in fields:
                expect(field).to_be_editable()
                assert field.input_value() == submitted[field.get_attribute("name")], "Failure showed different credentials"
            if clipboard_test:
                password.focus();page.keyboard.press("Control+A");page.keyboard.press("Control+V")
                expect(password).to_have_value(pasted)
                password.fill(submitted["password"])
        print(f"{w}x{h} {lang}: {mode} {'network interruption' if disconnect else response_status} holds submitted fields, supports password visibility and restores the correct state.",flush=True)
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
        assert password.get_attribute("autocomplete")=="new-password"
        fill_email(username);fill_password(old)
        # The browser permits a non-empty whitespace name; the actual
        # service rejects it. The failure must unlock all three fields.
        page.locator("#auth-name").fill("   ")
        pending_submit("register",400)
        page.locator("#auth-name").fill("Reader")
        pending_submit("register",201)
        code=dismiss_receipt();logout()
        goto("/login")
        fill_email(username);fill_password("An-Incorrect-Passphrase-44")
        pending_submit("login",401,programmatic_change=True)
        page.locator("[role=alert][data-error]").wait_for()
        assert email.input_value()==username
        if w==390:
            pending_submit("login",0,disconnect=True)
        # Leaving a waiting request must not put its error, input state
        # or stale focus into another authentication mode.
        form, fields, submitted, pattern, held, capture=hold_auth("login")
        old_form=form.element_handle()
        page.locator(".auth-forgot").click()
        page.locator("#auth-code").wait_for()
        assert not page.locator("#auth-email").input_value()
        assert not page.locator("#auth-password").input_value()
        with page.expect_response(lambda r:r.url.endswith("/api/auth/login") and r.status==401):
            held[0].continue_()
        page.unroute(pattern,capture)
        page.wait_for_function("f=>!f.isConnected&&!f.hasAttribute('aria-busy')",arg=old_form)
        expect(page.locator("#authform [data-error]")).to_be_hidden()
        expect(page.locator("#auth-email")).to_be_editable()
        expect(page.locator("#auth-password")).to_be_editable()
        fill_email(username);page.locator("#auth-code").fill("00000-00000-00000-00000-00000-00000-00000-00000");fill_password(new)
        pending_submit("recover",401)
        page.locator("#auth-code").fill(code)
        pending_submit("recover",200)
        updated=dismiss_receipt()
        assert updated!=code
        logout();goto("/login")
        fill_email(username);fill_password(old);submit()
        page.locator("[role=alert][data-error]").wait_for()
        fill_password(new);pending_submit("login",200);page.wait_for_url("**/calendar?lang="+lang)
        if w==390:
            # A successful response can arrive after leaving the sign-in
            # route. The browser must reconcile its session without
            # navigating back to the abandoned destination.
            logout();goto("/login")
            fill_email(username);fill_password(new)
            form, fields, submitted, pattern, held, capture=hold_auth("login")
            old_form=form.element_handle()
            page.locator("#head .brand").click()
            page.wait_for_function("location.pathname==='/'")
            with page.expect_response(lambda r:r.url.endswith("/api/auth/login") and r.ok):
                held[0].continue_()
            page.unroute(pattern,capture)
            page.wait_for_function("f=>!f.isConnected&&!f.hasAttribute('aria-busy')",arg=old_form)
            assert page.evaluate("location.pathname==='/'")
            current=context.request.get(origin+"/api/me").json()["user"]
            assert current["email"]==username
            expect(page.locator("#head .avatar")).to_be_visible()
            assert not page.locator("#authform").count()
            print(f"{w}x{h} {lang}: late successful sign-in reconciled session without reopening the abandoned route.",flush=True)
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
