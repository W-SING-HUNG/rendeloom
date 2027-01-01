"""Keep unsent entries within the same page history without persisting private form contents."""
from datetime import datetime,timedelta,timezone
from pathlib import Path
from secrets import token_hex
from urllib.parse import urlsplit
import runpy
from playwright.sync_api import sync_playwright,expect
service=runpy.run_path(str(Path(__file__).with_name("check-account-entry.py")))

def records(page,form):
    return page.locator(form).evaluate("f=>[...new FormData(f).entries()]")
def run(browser,origin,width,height,series):
    opts=dict(viewport={"width":width,"height":height},has_touch=width<1024,is_mobile=width<700,timezone_id="UTC",locale="en-US",reduced_motion="reduce")
    c=browser.new_context(**opts);guest=browser.new_context(**opts)
    api="/api/series" if series else "/api/polls"
    form="#series-create" if series else "#create";row="#series-dates .slot-input" if series else "#date-rows .slot-input"
    add="#series-add" if series else "#addslot";vote="#series-vote" if series else "#vote"
    name="Workshop rehearsal "+token_hex(3);location="Private meeting room";guest_name="River "+token_hex(3)
    def private_not_stored(page,*strings):
        data=page.evaluate("JSON.stringify([localStorage,sessionStorage,history.state])")
        for value in strings:assert value not in data
    def send(ctx,path,payload,method="post"):
        res=getattr(ctx.request,method)(origin+path,headers={"Origin":origin},data=payload)
        assert res.ok,(path,res.status,res.text());return res.json()
    try:
        send(c,"/api/auth/register",{"name":"Riley","email":token_hex(8)+"@example.test","password":"Harbour Chimes Seven Cedars 43"})
        page=c.new_page();route="/series/new" if series else "/new";page.goto(origin+route+"?lang=en",wait_until="networkidle")
        f=page.locator(form);f.locator("[name=title]").fill(name)
        f.locator(".compose-extra").evaluate("e=>e.open=true")
        f.locator("[name=location]").fill(location);f.locator("[name=description]").fill("Bring a notebook and pencil.")
        f.locator("[name=timezone]").select_option("America/New_York");f.locator("[name=duration]").select_option("45")
        if series:f.locator("[name=sessionCount]").select_option("3")
        base=(datetime.now(timezone.utc)+timedelta(days=17)).date()
        rows=page.locator(row)
        for _ in range(12-rows.count()):page.locator(add).click()
        for i in range(12):
            rows.nth(i).locator("[name=date]").fill(str(base+timedelta(days=i)))
            rows.nth(i).locator("[name=time]").fill(f"{9+i:02}:15")
        f.locator("[name=deadlineDate]").evaluate("e=>e.closest('details').open=true")
        f.locator("[name=deadlineDate]").fill(str(base-timedelta(days=2)));f.locator("[name=deadlineTime]").fill("10:00")
        original=records(page,form)
        # Simulate checking one's existing plans and then returning.
        page.locator("#main .crumb a").click();expect(f).to_have_count(0)
        page.go_back();expect(f).to_be_visible();assert records(page,form)==original
        expect(page.locator(".draft-restored")).to_be_visible()
        page.locator("#language-switch").click()
        expect(page.locator("html")).to_have_attribute("lang","zh-CN");assert records(page,form)==original
        assert not page.locator("dialog:modal").count()
        private_not_stored(page,name,location)
        # Clicking a NEW entry starts a new form rather than replaying the old draft.
        page.locator("#main .crumb a").click();page.locator('#main a[href="'+route+'"]').first.click()
        expect(f).to_be_visible();expect(f.locator("[name=title]")).to_have_value("")
        assert rows.count()==(4 if series else 2)
        page.go_back();page.go_back();expect(f).to_be_visible();assert records(page,form)==original
        # Saving consumes the draft; browser Back cannot re-submit the same entries.
        with page.expect_response(lambda r:r.url.endswith(api) and r.request.method=="POST" and r.ok):
            f.locator("[type=submit]").click()
        page.wait_for_url("**/s/*" if series else "**/p/*")
        id=page.url.split("/")[-1].split("?")[0]
        page.go_back();expect(f).to_be_visible();expect(f.locator("[name=title]")).to_have_value("")
        assert rows.count()==(4 if series else 2)
        # Resume an anonymous, partly completed vote after language and navigation.
        g=guest.new_page();path="/s/" if series else "/p/";g.goto(origin+path+id+"?lang=en")
        g.locator(vote+" input[name=name]").fill(guest_name)
        for option in g.locator(vote+" input[value=yes]").all()[:9]:option.check()
        expect(g.locator(vote+" progress")).to_have_attribute("value","9")
        g.locator("#language-switch").click();expect(g.locator("html")).to_have_attribute("lang","zh-CN")
        g.locator("#head .brand").click();expect(g.locator(vote)).to_have_count(0)
        event=c.request.get(origin+api+"/"+id).json()["series" if series else "poll"]
        removed=event["slots"][0]["id"]
        send(c,api+"/"+id+"/candidates",{"revision":event["candidateRevision"],"add":[(datetime.now(timezone.utc)+timedelta(days=60)).replace(microsecond=0).isoformat().replace("+00:00","Z")],"remove":[removed]},"put")
        g.go_back();expect(g.locator(vote)).to_be_visible()
        expect(g.locator(vote+" input[name=name]")).to_have_value(guest_name)
        expect(g.locator(vote+" progress")).to_have_attribute("value","8")
        assert not g.locator(vote+" input[name='"+("choice-" if series else "s:")+removed+"']").count()
        private_not_stored(g,guest_name)
        assert guest.request.get(origin+api+"/"+id).json()["mine"] is None
        print(f"{width}x{height} {api}: exact create draft, language, fresh route, completed cleanup, partial anonymous response with changed candidates, private storage clear.",flush=True)
    finally:c.close();guest.close()

def isolation_changes(browser,origin):
    context=browser.new_context(viewport={"width":390,"height":844},has_touch=True,is_mobile=True,locale="en-US",timezone_id="UTC")
    def send(path,payload,method="post"):
        res=getattr(context.request,method)(origin+path,headers={"Origin":origin},data=payload)
        assert res.ok,(path,res.status);return res.json()
    try:
        send("/api/auth/register",{"name":"First user","email":token_hex(8)+"@example.test","password":"Harbour Chimes Seven Cedars 43"})
        workspace=send("/api/workspaces",{"name":"Private workshop"})["workspace"]
        page=context.new_page();page.goto(origin+"/new?lang=en",wait_until="networkidle")
        name="Private draft "+token_hex(6);f=page.locator("#create")
        f.locator("[name=title]").fill(name);f.locator("[name=workspaceId]").select_option(workspace["id"])
        page.locator("#main .crumb a").click();send("/api/workspaces/"+workspace["id"],{},"delete")
        page.go_back();expect(f).to_be_visible();expect(f.locator("[name=title]")).to_have_value(name)
        space=f.locator("[name=workspaceId]");assert not space.evaluate("e=>e.checkValidity()")
        space.select_option("");assert space.evaluate("e=>e.checkValidity()")
        # Logout clears stored history drafts before another account can use Back.
        page.locator('#head a[href="/account"]').click()
        page.locator("#logout").click();page.wait_for_url(origin+"/")
        page.locator('#head a[href="/login"]').click()
        page.locator('a[href^="/register?next="]').click()
        page.locator("#auth-name").fill("Second user")
        page.locator("#auth-email").fill(token_hex(8)+"@example.test")
        page.locator("#auth-password").fill("Different Harbour Chimes Eight Cedars 53")
        page.locator("#authform [type=submit]").click();expect(page.locator("#saved")).to_be_visible();page.locator("#saved").click()
        page.wait_for_url("**/dashboard")
        found=False
        for _ in range(8):
            page.go_back()
            if page.url.split("?")[0].endswith("/new"):
                expect(f).to_be_visible();found=True;break
        assert found and f.locator("[name=title]").input_value()==""
        assert name not in page.evaluate("JSON.stringify([localStorage,sessionStorage,history.state])")
        print("Removed workspace must be chosen again; logout and another account cannot recover the previous account's draft.",flush=True)
    finally:context.close()

def changed_session_elsewhere(browser,origin):
    context=browser.new_context(viewport={"width":834,"height":1194},locale="en-US")
    def sign_up():
        result=context.request.post(origin+"/api/auth/register",headers={"Origin":origin},data={"name":"Test user","email":token_hex(8)+"@example.test","password":"Harbour Chimes Seven Cedars 43"})
        assert result.ok
    try:
        sign_up()
        page=context.new_page();page.goto(origin+"/new?lang=en",wait_until="networkidle")
        private="Before session change "+token_hex(6)
        page.locator('#create input[name=title]').fill(private)
        page.locator("#main .crumb a").click()
        page.wait_for_url(lambda url:urlsplit(url).path=="/dashboard")
        expect(page.locator(".activity-workbench")).to_be_visible()
        expect(page.locator("main")).to_have_attribute("aria-busy","false")
        page.wait_for_load_state("networkidle")
        # Interrupt exactly the real identity read for the returning form,
        # not a background account verification from the page being left.
        blocked=[];failed=[]
        pattern="**/api/me"
        def fail_return_identity(route):
            req=route.request
            if (not blocked and req.url==origin+"/api/me" and req.method=="GET" and
                req.frame==page.main_frame and urlsplit(req.frame.url).path=="/new" and
                urlsplit(page.url).path=="/new"):
                blocked.append((req,urlsplit(page.url).path))
                route.abort()
            else:route.continue_()
        def record_failure(req):
            if req.url==origin+"/api/me":failed.append(req)
        page.on("requestfailed",record_failure)
        page.route(pattern,fail_return_identity)
        page.go_back()
        expect(page.locator("#again")).to_be_visible()
        assert len(blocked)==1 and blocked[0][1]=="/new"
        assert failed==[blocked[0][0]] and failed[0].failure
        assert urlsplit(page.url).path=="/new"
        expect(page.get_by_text("The current account could not be checked. Your unsent entries are kept. Retry to continue.",exact=True)).to_be_visible()
        assert not page.locator("#create").count()
        assert private not in page.locator("#main").inner_text()
        page.unroute(pattern,fail_return_identity)
        page.remove_listener("requestfailed",record_failure)
        with page.expect_response(lambda response:response.url==origin+"/api/me" and response.request.method=="GET" and response.ok):
            page.locator("#again").click()
        expect(page.locator('#create input[name=title]')).to_have_value(private)
        page.locator("#main .crumb a").click()
        page.locator(".activity-workbench").wait_for()
        page.wait_for_load_state("networkidle")
        # A different tab changes the shared browser session while this
        # document still has its first account in memory.
        result=context.request.post(origin+"/api/auth/logout",headers={"Origin":origin},data={})
        assert result.ok;sign_up()
        page.go_back()
        expect(page.locator('#create input[name=title]')).to_have_value("")
        assert not page.locator(".draft-restored").count()
        assert private not in page.evaluate("JSON.stringify([localStorage,sessionStorage,history.state])")
        print("Account check failure keeps but does not expose draft; retry restores it; a changed session cannot see it.",flush=True)
    finally:context.close()

def anonymous_session_changes(browser,origin):
    host=browser.new_context();guest=browser.new_context(viewport={"width":390,"height":844},has_touch=True,is_mobile=True,locale="en-US")
    def register(ctx,name):
        p=ctx.request.post(origin+"/api/auth/register",headers={"Origin":origin},data={"name":name,"email":token_hex(8)+"@example.test","password":"Harbour Chimes Seven Cedars 43"});assert p.ok
    try:
        register(host,"Host")
        date=(datetime.now(timezone.utc)+timedelta(days=25)).replace(hour=9,minute=0,second=0,microsecond=0)
        r=host.request.post(origin+"/api/polls",headers={"Origin":origin},data={"title":"Team meeting","timezone":"UTC","duration":30,"slots":[(date+timedelta(days=i)).isoformat() for i in range(4)]})
        assert r.ok;slug=r.json()["poll"]["id"]
        page=guest.new_page();page.goto(origin+"/p/"+slug+"?lang=en",wait_until="networkidle")
        private="Anonymous draft "+token_hex(6)
        page.locator("#vote input[name=name]").fill(private)
        page.locator("#vote input[value=yes]").first.check()
        page.locator("#head .brand").click()
        page.locator(".suite-hero").wait_for()
        page.wait_for_load_state("networkidle")
        register(guest,"Different logged-in account")
        page.go_back()
        expect(page.locator("#vote progress")).to_have_attribute("value","0")
        assert page.locator("#vote input[name=name]").input_value()!=private and not page.locator(".draft-restored").count()
        print("Signing in from another tab does not expose an earlier anonymous draft to that account.",flush=True)
    finally:host.close();guest.close()

def delayed_initial_account(browser,origin,series):
    host=browser.new_context()
    api="/api/series" if series else "/api/polls";kind="series" if series else "poll";vote="#series-vote" if series else "#vote"
    def send(ctx,path,data):
        r=ctx.request.post(origin+path,headers={"Origin":origin},data=data)
        assert r.ok,(path,r.status)
        return r.json()
    def register(ctx,name):
        send(ctx,"/api/auth/register",{"name":name,"email":token_hex(8)+"@example.test","password":"Harbour Chimes Seven Cedars 43"})
    try:
        register(host,"Host")
        start=(datetime.now(timezone.utc)+timedelta(days=20)).replace(hour=9,minute=0,second=0,microsecond=0)
        data=dict(title="Garden activity",timezone="UTC",duration=30,slots=[(start+timedelta(days=i)).isoformat() for i in range(4)])
        if series:data["sessionCount"]=2
        r=send(host,api,data);id=r["id"] if series else r["poll"]["id"]
        base=api+"/"+id
        url=origin+("/s/" if series else "/p/")+id+"?lang=en"
        for logged_in in (False,True):
            guest=browser.new_context(viewport={"width":390,"height":844},has_touch=True,is_mobile=True,locale="en-US")
            try:
                if logged_in:register(guest,"Logged-in visitor")
                page=guest.new_page();held=[]
                page.route("**/api/me",lambda route:held.append(route),times=1)
                # Prove the invitation request completes while the initial
                # account check is still held; it must not be made sequential.
                with page.expect_response(lambda response:response.url==origin+base and response.ok):
                    page.goto(url,wait_until="domcontentloaded")
                assert len(held)==1 and not page.locator(vote).count()
                held[0].continue_()
                f=page.locator(vote);expect(f).to_be_visible()
                private="Unfinished response "+token_hex(6)
                f.locator("input[name=name]").fill(private)
                f.locator("input[value=maybe]").first.check()
                page.locator("#head .brand").click();expect(page.locator(".suite-hero")).to_be_visible()
                page.go_back()
                expect(f.locator("input[name=name]")).to_have_value(private)
                expect(f.locator("progress")).to_have_attribute("value","1")
                assert f.locator("input[value=maybe]:checked").count()==1
                assert private not in page.evaluate("JSON.stringify([localStorage,sessionStorage,history.state])")
            finally:guest.close()
        # A public invitation remains usable even if the account lookup alone
        # fails. The independent editor cookie still saves the answer normally.
        guest=browser.new_context(viewport={"width":390,"height":844},has_touch=True,is_mobile=True,locale="en-US")
        try:
            page=guest.new_page();page.route("**/api/me",lambda route:route.abort(),times=1)
            page.goto(url,wait_until="networkidle")
            f=page.locator(vote);expect(f).to_be_visible()
            f.locator("input[name=name]").fill("Guest after failed account check")
            for radio in f.locator("input[value=yes]").all():radio.check()
            with page.expect_response(lambda response:response.url.endswith("/ballot") and response.ok):
                f.locator("[type=submit]").click()
            assert guest.request.get(origin+base).json()["mine"]["name"]=="Guest after failed account check"
            if not series:page.locator("[data-tab=vote]").click()
            expect(f.locator("progress")).to_have_attribute("value","4")
        finally:guest.close()
        print(kind+": delayed account check and invitation read remain parallel; anonymous and signed-in drafts survive Back; an isolated account lookup failure does not block public voting.",flush=True)
    finally:host.close()

if __name__=="__main__":
    with service["application"]() as origin,sync_playwright() as p:
        browser=p.chromium.launch(executable_path=service["CHROME"])
        for w,h in [(390,844),(834,1194),(1440,900)]:
            for series in (False,True):run(browser,origin,w,h,series)
        isolation_changes(browser,origin)
        changed_session_elsewhere(browser,origin)
        anonymous_session_changes(browser,origin)
        browser.close()
    with service["application"]() as origin,sync_playwright() as p:
        browser=p.chromium.launch(executable_path=service["CHROME"])
        for series in (False,True):delayed_initial_account(browser,origin,series)
        browser.close()
