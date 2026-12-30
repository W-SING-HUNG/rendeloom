"""Exercise sensitive results and clipboard delivery with real shared-browser sessions."""
from pathlib import Path
from secrets import token_hex
import runpy
from playwright.sync_api import sync_playwright, expect

service = runpy.run_path(str(Path(__file__).with_name("check-account-entry.py")))
PASSWORD = "Cedar Lantern Garden River 45"
MARKER = "Fixture clipboard placeholder"


def register(ctx, origin, name):
    email = token_hex(8) + "@example.test"
    response = ctx.request.post(origin + "/api/auth/register", headers={"Origin": origin},
                                data={"name": name, "email": email, "password": PASSWORD})
    assert response.ok, "Fixture registration failed"
    return {"email": email, **response.json()["user"]}


def login(ctx, origin, user):
    response = ctx.request.post(origin + "/api/auth/login", headers={"Origin": origin},
                                data={"email": user["email"], "password": PASSWORD})
    assert response.ok and response.json()["user"]["id"] == user["id"], "Fixture login failed"


def read(ctx, origin, path):
    response = ctx.request.get(origin + path)
    assert response.ok, "Fixture state read failed"
    return response.json()


def profile(size, language):
    w,h = size
    return {"viewport": {"width": w, "height": h}, "has_touch": w < 1024,
            "is_mobile": w < 700, "locale": "zh-CN" if language == "zh" else "en-US",
            "timezone_id": "UTC", "reduced_motion": "reduce", "accept_downloads": True}


def settle(page):
    for _ in range(150):
        if not page.locator("#account-check").count() and page.locator("#main").get_attribute("aria-busy")!="true":
            return
        page.wait_for_timeout(60)
    raise AssertionError("Account verification did not settle")


def wait_held(page, held):
    for _ in range(100):
        if held:
            return
        page.wait_for_timeout(60)
    raise AssertionError("The real sensitive request never arrived")


def intercept(page, pattern, method):
    """Complete the genuine server operation, but hold its browser response."""
    held = []
    def handler(route):
        if route.request.method != method:
            route.continue_()
            return
        response = route.fetch()
        assert response.ok, "Authorized fixture operation must actually succeed"
        held.append((route, response))
    page.route(pattern, handler)
    return held, handler


def release(page, pattern, handler, held):
    held[0][0].fulfill(response=held[0][1])
    page.unroute(pattern, handler)


def confirm(page):
    page.locator("dialog:modal button[value=ok]").click()


def open_if_hidden(page, detail, control):
    if not page.locator(control).is_visible():
        page.locator(detail+" > summary").click()
    expect(page.locator(control)).to_be_visible()


def ensure_hidden(page, selector, value):
    # Do not put secret values into assertion messages, browser logs or output.
    loc = page.locator(selector)
    actual = ""
    if loc.count():
        actual = loc.first.evaluate("el => 'value' in el ? el.value : el.textContent")
    assert actual != value, "A result from an earlier account was displayed"
    assert not page.evaluate("(secret)=>document.body.innerText.includes(secret)", value),         "An earlier account credential entered the document"


def clipboard_reset(page):
    page.evaluate("(value)=>navigator.clipboard.writeText(value)", MARKER)


def clipboard_matches(page, value):
    for _ in range(80):
        if value in page.evaluate("navigator.clipboard.readText()"):
            return True
        page.wait_for_timeout(50)
    return False


def clipboard_still_reset(page):
    page.wait_for_timeout(200)
    return page.evaluate("navigator.clipboard.readText()") == MARKER


def run(browser, origin, size, language):
    shared = browser.new_context(**profile(size,language))
    other = browser.new_context()
    try:
        a = register(shared,origin,"Morning reader")
        b = register(other,origin,"Evening reader")
        shared.grant_permissions(["clipboard-read","clipboard-write"],origin=origin)
        page = shared.new_page()
        page.set_default_timeout(12000)
        errors=[]
        page.on("pageerror",lambda error:errors.append(str(error)))
        downloads=[]
        page.on("download",lambda file:downloads.append(file))
        def open_a(path, selector):
            current=read(shared,origin,"/api/me")["user"]
            if not current or current["id"]!=a["id"]:
                login(shared,origin,a)
            page.goto(origin+path+"?lang="+language,wait_until="networkidle")
            expect(page.locator(selector)).to_have_count(1)
        def switch_to_b():
            # Independent authenticated request changes the shared browser's
            # cookie without relying on the first-party tab broadcast.
            login(shared,origin,b)
            assert read(shared,origin,"/api/me")["user"]["id"]==b["id"]
        def calendar_open():
            open_a("/calendar","#calendar-subscription")
            expect(page.locator("#subscription-form")).to_have_count(1)
            open_if_hidden(page,"#calendar-subscription","#subscription-form")
        def download_open():
            open_a("/calendar","#download-calendar")
            open_if_hidden(page,"#calendar-actions","#download-calendar")

        # A's real GET is authorized before the account changes. No file from
        # that request may be delivered afterward, even though the server was
        # correct to return it for A's original cookie.
        download_open()
        pattern="**/api/calendar.ics?*"
        held,handler=intercept(page,pattern,"GET")
        page.locator("#download-calendar").click()
        wait_held(page,held)
        response=held[0][1]
        assert response.headers.get("x-rl-account")==a["id"]
        assert response.headers.get("content-type","").startswith("text/calendar")
        switch_to_b();release(page,pattern,handler,held);settle(page);page.wait_for_timeout(200)
        assert not downloads,"A private calendar was downloaded after the account changed"
        download_open()
        with page.expect_download() as normal:
            page.locator("#download-calendar").click()
        assert normal.value.suggested_filename.endswith(".ics")
        assert "BEGIN:VCALENDAR" in Path(normal.value.path()).read_text(encoding="utf-8")
        assert len(downloads)==1

        # Subscription URLs are bearer credentials; checking only the copy
        # button is not sufficient because the raw value is manually copyable.
        calendar_open()
        pattern="**/api/calendar/subscription"
        held,handler=intercept(page,pattern,"POST")
        page.locator("#subscription-form [type=submit]").click()
        wait_held(page,held)
        response=held[0][1];assert response.headers.get("x-rl-account")==a["id"]
        created=response.json()
        earlier_url=origin+created["path"]
        switch_to_b();release(page,pattern,handler,held);settle(page)
        ensure_hidden(page,"#subscription-url",earlier_url)
        assert read(other,origin,"/api/calendar/subscription")["subscription"] is None
        calendar_open()
        assert read(shared,origin,"/api/calendar/subscription")["subscription"]["revision"]==created["subscription"]["revision"],             "A's successful subscription was incorrectly treated as uncommitted"
        with page.expect_response(lambda r:r.url.endswith("/api/calendar/subscription") and r.request.method=="PUT" and r.ok) as rotation:
            page.locator("#subscription-form [type=submit]").click()
            confirm(page)
        fresh=origin+rotation.value.json()["path"]
        expect(page.locator("#subscription-url")).to_be_visible()
        assert page.locator("#subscription-url").input_value()==fresh
        clipboard_reset(page);page.locator("#copy-subscription").click()
        assert clipboard_matches(page,fresh),"A could not copy A's verified subscription"
        switch_to_b();clipboard_reset(page);page.locator("#copy-subscription").click();settle(page)
        assert clipboard_still_reset(page),"A subscription was copied after changing account"
        ensure_hidden(page,"#subscription-url",fresh)

        def recovery_open():
            open_a("/account","#rotate-recovery")
            form=page.locator("#rotate-recovery")
            if not form.is_visible():
                page.locator("details").filter(has=form).locator("summary").click()
            expect(form).to_be_visible()
            form.locator("input[name=password]").fill(PASSWORD)
            return form
        # The actual credential rotation must occur once, but its response
        # cannot reveal the new secret when B is now the signed-in account.
        form=recovery_open();pattern="**/api/auth/recovery-code"
        held,handler=intercept(page,pattern,"POST")
        form.locator("[type=submit]").click();confirm(page);wait_held(page,held)
        response=held[0][1];assert response.headers.get("x-rl-account")==a["id"]
        earlier_code=response.json()["recoveryCode"]
        switch_to_b();release(page,pattern,handler,held);settle(page)
        ensure_hidden(page,".recovery code",earlier_code)
        assert read(shared,origin,"/api/me")["user"]["id"]==b["id"]

        # A temporary verification failure must reveal nothing. A later check
        # in the same A session reveals the original success, not a new code.
        form=recovery_open()
        generated=[]
        def hold_for_retry(route):
            response=route.fetch()
            assert response.ok and response.headers.get("x-rl-account")==a["id"]
            generated.append(response.json()["recoveryCode"])
            page.route("**/api/me",lambda check:check.abort(),times=1)
            route.fulfill(response=response)
        page.route(pattern,hold_for_retry)
        form.locator("[type=submit]").click();confirm(page)
        expect(page.locator("#receipt-check button")).to_be_visible()
        assert len(generated)==1
        ensure_hidden(page,".recovery code",generated[0])
        page.locator("#receipt-check button").click()
        expect(page.locator(".recovery code")).to_be_visible()
        assert page.locator(".recovery code").inner_text()==generated[0]
        assert len(generated)==1,"Verification retry regenerated the credential"
        page.unroute(pattern,hold_for_retry)
        clipboard_reset(page);page.locator("#copycode").click()
        assert clipboard_matches(page,generated[0]),"A could not copy A's verified recovery code"
        switch_to_b();clipboard_reset(page);page.locator("#copycode").click();settle(page)
        assert clipboard_still_reset(page),"A recovery credential was copied after changing account"
        ensure_hidden(page,".recovery code",generated[0])

        # A workspace invitation exposes a one-time membership capability.
        # Test both an already-completed delayed offer and a displayed offer.
        login(shared,origin,a)
        made=shared.request.post(origin+"/api/workspaces",headers={"Origin":origin},data={"name":"Fixture team"})
        assert made.ok
        team=made.json()["workspace"]["id"]
        team_path="/workspaces/"+team
        open_a(team_path,"#team-invite-form")
        expect(page.locator("#team-invite-form")).to_be_visible()
        pattern="**/api/workspaces/"+team+"/invites"
        held,handler=intercept(page,pattern,"POST")
        page.locator("#team-invite-form [type=submit]").click();wait_held(page,held)
        response=held[0][1];assert response.headers.get("x-rl-account")==a["id"]
        invitation=response.json();earlier_token=invitation["token"]
        switch_to_b();release(page,pattern,handler,held);settle(page)
        assert not page.evaluate("secret=>document.body.innerText.includes(secret) || Array.from(document.querySelectorAll('input')).some(e=>e.value.includes(secret))",earlier_token),             "A delayed invitation was rendered after changing account"
        open_a(team_path,"#team-invite-form")
        member=read(shared,origin,"/api/workspaces/"+team)
        assert any(x["id"]==invitation["invitation"]["id"] for x in member["invites"]),             "A's completed invitation disappeared"
        with page.expect_response(lambda r:r.url.endswith("/invites") and r.request.method=="POST" and r.ok) as legitimate:
            page.locator("#team-invite-form [type=submit]").click()
        token=legitimate.value.json()["token"]
        expect(page.locator("#team-copy")).to_be_visible()
        clipboard_reset(page);page.locator("#team-copy").click()
        assert clipboard_matches(page,token),"A could not copy A's verified invitation"
        switch_to_b();clipboard_reset(page);page.locator("#team-copy").click();settle(page)
        assert clipboard_still_reset(page),"A invitation was copied after changing account"
        assert not errors,"Unexpected page error during sensitive account delivery"
        print(f"{size[0]}x{size[1]} {language}: delayed private file, subscription, recovery, invitation and clipboard protected; same-account verified retry and delivery retained.",flush=True)
    finally:
        shared.close();other.close()


if __name__=="__main__":
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=service["CHROME"])
        for size,language in [((390,844),"zh"),((834,1194),"en"),((1440,900),"en")]:
            with service["application"]() as origin:
                run(browser,origin,size,language)
        browser.close()
