"""Verify real browser session changes, delayed revocation and cooperating-tab serialization."""
from pathlib import Path
from secrets import token_hex
import runpy
from playwright.sync_api import sync_playwright,expect

service=runpy.run_path(str(Path(__file__).with_name("check-account-entry.py")))
PASSWORD="River Cedar Lantern Garden 45"
NEW_PASSWORD="New Orchard Ocean Forest Lantern 71"

def register(ctx,origin,name):
    email=token_hex(8)+"@example.test"
    r=ctx.request.post(origin+"/api/auth/register",headers={"Origin":origin},data={"name":name,"email":email,"password":PASSWORD})
    assert r.ok,r.text();return {"email":email,**r.json()["user"]}

def login(ctx,origin,account,password=PASSWORD):
    r=ctx.request.post(origin+"/api/auth/login",headers={"Origin":origin},data={"email":account["email"],"password":password})
    assert r.ok,r.text()
    assert r.json()["user"]["id"]==account["id"]

def who(ctx,origin):
    r=ctx.request.get(origin+"/api/me");assert r.ok,r.text();return r.json()["user"]

def profile(size,lang):
    w,h=size
    return {"viewport":{"width":w,"height":h},"has_touch":w<1024,"is_mobile":w<700,"locale":"zh-CN" if lang=="zh" else "en-US","timezone_id":"UTC","reduced_motion":"reduce"}

def wait_held(page,held):
    for _ in range(150):
        if held:return
        page.wait_for_timeout(60)
    raise AssertionError("The real session request did not reach the response boundary")

def late_revocation(browser,origin,size,lang,action,same=False):
    shared=browser.new_context(**profile(size,lang));other=browser.new_context();stale=browser.new_context()
    try:
        a=register(shared,origin,"Morning reader");b=register(other,origin,"Evening reader")
        stale.add_cookies(shared.cookies())
        page=shared.new_page();page.set_default_timeout(15000);page.goto(origin+"/account?lang="+lang,wait_until="networkidle")
        expect(page.locator("#profile-edit input[name=name]")).to_have_value(a["name"])
        if action=="logout":path="/api/auth/logout";method="POST"
        elif action=="delete":path="/api/auth/account";method="DELETE"
        else:
            sessions=shared.request.get(origin+"/api/account/sessions").json()["sessions"]
            current=next(s for s in sessions if s["current"]);path="/api/account/sessions/"+current["id"];method="DELETE"
        held=[]
        def hold(route):
            assert route.request.method==method
            assert route.request.all_headers()["x-rl-expected-account"]==a["id"]
            response=route.fetch();assert response.ok,response.text()
            assert "set-cookie" not in response.headers,"A revocation response cannot clear a later browser session"
            held.append((route,response))
        page.route("**"+path,hold)
        if action=="logout":page.locator("#logout").click()
        elif action=="delete":
            page.locator("details").filter(has=page.locator("#delete")).locator("summary").click()
            page.locator('#delete input[name=password]').fill(PASSWORD)
            page.locator('#delete button[type=submit]').click();page.locator('dialog:modal button[value=ok]').click()
        else:
            page.locator('[data-revoke="'+current["id"]+'"]').click();page.locator('dialog:modal button[value=ok]').click()
        wait_held(page,held)
        assert who(stale,origin) is None,"The original session was not revoked"
        # Simulate an older or non-cooperating client starting a new cookie
        # while the real revocation response is waiting in the browser.
        new=a if same else b;login(shared,origin,new)
        held[0][0].fulfill(response=held[0][1]);page.unroute("**"+path,hold)
        expect(page.locator("#profile-edit input[name=name]")).to_have_value(new["name"],timeout=15000)
        expect(page.locator("#main")).to_have_attribute("aria-busy","false")
        assert who(shared,origin)["id"]==new["id"]
        assert who(stale,origin) is None
        assert who(other,origin)["id"]==b["id"]
        print(f"{size[0]} {lang}: delayed {action} leaves the {'new session for the same account' if same else 'new account session'} intact and revokes the original session.",flush=True)
    finally:shared.close();other.close();stale.close()

def serialized_login(browser,origin,size,lang):
    shared=browser.new_context(**profile(size,lang));other=browser.new_context();stale=browser.new_context()
    try:
        a=register(shared,origin,"Morning reader");b=register(other,origin,"Evening reader")
        stale.add_cookies(shared.cookies())
        first=shared.new_page();first.set_default_timeout(15000);first.goto(origin+"/account?lang="+lang,wait_until="networkidle")
        assert first.evaluate("!!navigator.locks"),"This scenario expects the native Web Locks API"
        second=shared.new_page();second.set_default_timeout(15000);second.goto(origin+"/login?lang="+lang+"&next=%2Faccount",wait_until="networkidle")
        second.locator("#auth-email").fill(b["email"]);second.locator("#auth-password").fill(PASSWORD)
        first.bring_to_front();expect(first.locator("#changepw")).to_be_visible()
        held=[];sent=[]
        def hold(route):
            response=route.fetch();assert response.ok,response.text()
            assert "set-cookie" in response.headers,"Password rotation should issue its new session credential"
            held.append((route,response))
        first.route("**/api/auth/password",hold)
        second.on("request",lambda req:sent.append(req) if req.url.endswith("/api/auth/login") and req.method=="POST" else None)
        first.locator('#changepw input[name=currentPassword]').fill(PASSWORD)
        first.locator('#changepw input[name=password]').fill(NEW_PASSWORD)
        first.locator('#changepw button[type=submit]').click();wait_held(first,held)
        second.bring_to_front();second.locator('#authform button[type=submit]').click()
        second.wait_for_timeout(250)
        assert not sent,"A second tab sent a session-changing request before the first finished"
        held[0][0].fulfill(response=held[0][1]);first.unroute("**/api/auth/password",hold)
        expect(second.locator("#profile-edit input[name=name]")).to_have_value(b["name"],timeout=20000)
        assert len(sent)==1,len(sent)
        assert who(shared,origin)["id"]==b["id"]
        assert who(stale,origin) is None,"Password rotation did not revoke the previous session"
        login(stale,origin,a,NEW_PASSWORD)
        assert who(stale,origin)["id"]==a["id"]
        print(f"{size[0]} {lang}: two actual tabs serialize password rotation and sign-in; no early second request, both legitimate operations complete, newer account stays current.",flush=True)
    finally:shared.close();other.close();stale.close()

if __name__=="__main__":
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=service["CHROME"])
        for size,lang in [((390,844),"zh"),((834,1194),"en"),((1440,900),"en")]:
            for action in ("logout","delete","revoke"):
                with service["application"]() as origin:late_revocation(browser,origin,size,lang,action)
            with service["application"]() as origin:late_revocation(browser,origin,size,lang,"logout",same=True)
            with service["application"]() as origin:serialized_login(browser,origin,size,lang)
        browser.close()
