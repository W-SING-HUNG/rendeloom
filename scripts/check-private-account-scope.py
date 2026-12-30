"""Check account-bound private forms and delayed exports with real shared-browser sessions."""
from pathlib import Path
from secrets import token_hex
import runpy
from playwright.sync_api import sync_playwright,expect

service=runpy.run_path(str(Path(__file__).with_name("check-account-entry.py")))
PASSWORD="Cedar Lantern Garden River 45"

def register(ctx,origin,name):
    email=token_hex(8)+"@example.test"
    r=ctx.request.post(origin+"/api/auth/register",headers={"Origin":origin},data={"name":name,"email":email,"password":PASSWORD})
    assert r.ok,r.text()
    return {"email":email,**r.json()["user"]}

def login(ctx,origin,account):
    r=ctx.request.post(origin+"/api/auth/login",headers={"Origin":origin},data={"email":account["email"],"password":PASSWORD})
    assert r.ok,r.text()
    assert r.json()["user"]["id"]==account["id"]

def get(ctx,origin,path):
    r=ctx.request.get(origin+path)
    assert r.ok,(path,r.status,r.text())
    return r.json()

def profile(size,language):
    w,h=size
    return {"viewport":{"width":w,"height":h},"has_touch":w<1024,"is_mobile":w<700,"locale":"zh-CN" if language=="zh" else "en-US","timezone_id":"UTC","reduced_motion":"reduce"}

def run(browser,origin,size,language):
    shared=browser.new_context(**profile(size,language));other=browser.new_context()
    try:
        a=register(shared,origin,"Morning reader");b=register(other,origin,"Evening reader")
        page=shared.new_page();page.set_default_timeout(12000);page.bring_to_front()
        errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
        def open_a(path,selector):
            login(shared,origin,a)
            page.goto(origin+path+"?lang="+language,wait_until="networkidle")
            expect(page.locator(selector)).to_be_visible()
        def stale_save(path,prepare,endpoint,method):
            open_a(path,prepare[0]);button=prepare[1](page)
            # Changing the shared browser cookie through an independent client
            # bypasses cross-tab notifications, so the server precondition is
            # still required even when the stale form remains visible.
            login(shared,origin,b)
            with page.expect_response(lambda r:r.url.endswith(endpoint) and r.request.method==method) as result:
                button.click()
            response=result.value
            assert response.status==409,(path,response.status,response.text())
            assert response.json()["code"]=="account_context_changed",response.text()
            headers=response.request.all_headers()
            assert headers["x-rl-context"]=="1" and headers["x-rl-expected-account"]==a["id"],headers
            # Wait for the actual account-change check to settle before opening
            # the next independent form. The other account never gets the draft.
            expect(page.locator("#head .avatar")).to_have_text(b["name"][0])
            expect(page.locator("#main")).to_have_attribute("aria-busy","false")
        def busy(p):
            p.locator("#new-busy").click();f=p.locator("#busy-form")
            f.locator('input[name=title]').fill("Private reading appointment")
            return f.locator('button[type=submit]')
        def name(p):
            f=p.locator("#profile-edit");expect(f.locator('input[name=name]')).to_have_value(a["name"])
            f.locator('input[name=name]').fill("Another reading name")
            return f.locator('button[type=submit]')
        def team(p):
            f=p.locator("#team-create");f.locator('input[name=name]').fill("Private reading group")
            return f.locator('button[type=submit]')
        def availability(p):
            f=p.locator("#schedule-form");p.locator('[data-schedule-edit="week:1"]').click()
            row=p.locator('[data-week="1"]')
            if not row.locator('.from').count():row.locator('[data-add-window]').click()
            row.locator('.from').first.fill("07:37");row.locator('.to').first.fill("08:37")
            return f.locator('button[type=submit]')
        original_availability=get(other,origin,"/api/availability")
        stale_save("/busy",("#new-busy",busy),"/api/busy-blocks","POST")
        stale_save("/account",("#profile-edit",name),"/api/account/profile","PUT")
        stale_save("/workspaces",("#team-create",team),"/api/workspaces","POST")
        stale_save("/availability",("#schedule-form",availability),"/api/availability","PUT")
        assert get(other,origin,"/api/busy-blocks")["blocks"]==[]
        assert get(other,origin,"/api/me")["user"]["name"]==b["name"]
        assert get(other,origin,"/api/workspaces")["workspaces"]==[]
        assert get(other,origin,"/api/availability")==original_availability
        # A replacement session for the same account is not a different
        # identity. The existing form must still work and save exactly once.
        open_a("/busy","#new-busy");button=busy(page);login(shared,origin,a)
        with page.expect_response(lambda r:r.url.endswith("/api/busy-blocks") and r.request.method=="POST") as result:button.click()
        assert result.value.status==201,result.value.text()
        saved=get(shared,origin,"/api/busy-blocks")["blocks"]
        assert len(saved)==1 and saved[0]["title"]=="Private reading appointment",saved
        assert get(other,origin,"/api/busy-blocks")["blocks"]==[]
        # A legitimate export was already produced while A's session was
        # current. Changing the cookie before the response reaches the browser
        # must not hand A's file to the now-different account.
        open_a("/account","#profile-edit")
        page.locator("details").filter(has=page.locator("#export-account")).locator("summary").click()
        expect(page.locator("#export-account")).to_be_visible()
        held=[];downloads=[];page.on("download",lambda d:downloads.append(d))
        def hold(route):
            response=route.fetch();assert response.ok,response.text()
            assert response.headers["x-rl-account"]==a["id"]
            held.append((route,response))
        page.route("**/api/account/export",hold)
        form=page.locator("#export-account");form.locator('input[name=password]').fill(PASSWORD)
        form.locator('button[type=submit]').click();page.locator('dialog:modal button[value=ok]').click()
        for _ in range(100):
            if held:break
            page.wait_for_timeout(80)
        assert held,"Export request was not produced"
        login(shared,origin,b)
        held[0][0].fulfill(response=held[0][1]);page.unroute("**/api/account/export",hold)
        expect(page.locator("#head .avatar")).to_have_text(b["name"][0])
        expect(page.locator("#main")).to_have_attribute("aria-busy","false")
        expect(page.locator("#profile-edit input[name=name]")).to_have_value(b["name"])
        page.wait_for_timeout(300)
        assert not downloads,"An old account's export was downloaded after the session changed"
        assert get(other,origin,"/api/me")["user"]["id"]==b["id"]
        assert not errors,errors
        print(f"{size[0]}x{size[1]} {language}: four stale private mutations blocked, same-account session replacement saves once, delayed export never downloads after changing account.",flush=True)
    finally:
        shared.close();other.close()

if __name__=="__main__":
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=service["CHROME"])
        for size,lang in [((390,844),"zh"),((834,1194),"en"),((1440,900),"en")]:
            with service["application"]() as origin:run(browser,origin,size,lang)
        browser.close()
