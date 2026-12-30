"""Real browser checks for account-bound management and independent visitor responses."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
from secrets import token_hex
import json, runpy, struct
from playwright.sync_api import sync_playwright, expect
service=runpy.run_path(str(Path(__file__).with_name("check-account-entry.py")))
PASSWORD="Maple Lantern Harbour River 49"

def profile(size):
    w,h=size
    return dict(viewport={"width":w,"height":h},has_touch=w<1000,is_mobile=w<700,locale="en-US",timezone_id="UTC",reduced_motion="reduce")

def send(c,origin,path,data=None,method="POST"):
    r=c.request.fetch(origin+path,method=method,headers={"Origin":origin},data=data)
    assert r.ok,(path,r.status,r.text())
    return r.json()

def register(c,origin,name):
    credentials={"email":token_hex(9)+"@example.test","password":PASSWORD}
    r=send(c,origin,"/api/auth/register",{"name":name,**credentials})
    return credentials,r["user"]["id"]

def sign_in(c,origin,credentials):
    return send(c,origin,"/api/auth/login",credentials)["user"]["id"]

def create(c,origin,series,workspace_id=None):
    endpoint="/api/series" if series else "/api/polls";kind="series" if series else "poll"
    starts=(datetime.now(timezone.utc)+timedelta(days=30)).replace(hour=10,minute=0,second=0,microsecond=0)
    data=dict(title="Weekend pottery gathering",timezone="UTC",duration=45,slots=[(starts+timedelta(days=i)).isoformat() for i in range(4)])
    if series:data["sessionCount"]=2
    if workspace_id:data["workspaceId"]=workspace_id
    r=send(c,origin,endpoint,data);id=r["id"] if series else r["poll"]["id"]
    return endpoint+"/"+id, ("/s/" if series else "/p/")+id,kind,starts

def reply(c,origin,base,kind,name):
    current=c.request.get(origin+base).json();event=current[kind]
    choices={slot["id"]:"yes" for slot in event["slots"]}
    send(c,origin,base+"/ballot",{"name":name,"choices":choices,"candidateRevision":event["candidateRevision"],"responseId":None},"PUT")

def watch_private(page,word):
    page.add_init_script("""(word=>{window.__sawPrivate=false;const scan=()=>{if(document.querySelector('#edit-candidates')||document.body?.textContent.includes(word))window.__sawPrivate=true};new MutationObserver(scan).observe(document,{childList:true,subtree:true,characterData:true});})("""+json.dumps(word)+")")

# Deliberately compare a manager payload from account A to a newer account B
# identity, then repeat from a known old-account document where cookie changes
# without a browser-level notification.
def initial_and_known(browser,origin,size,series):
    a=browser.new_context();b=browser.new_context();visitor=browser.new_context();ctx=browser.new_context(**profile(size))
    try:
        a_login,a_id=register(a,origin,"Alex");b_login,b_id=register(b,origin,"Bailey")
        base,route,kind,_=create(a,origin,series);other_base,other_route,_,_=create(b,origin,series)
        private_a="Participant "+token_hex(7);private_b="Participant "+token_hex(7)
        reply(visitor,origin,base,kind,private_a);reply(visitor,origin,other_base,kind,private_b)
        assert private_a in str(a.request.get(origin+base).json()["people"])
        assert private_b in str(b.request.get(origin+other_base).json()["people"])
        vote="#series-vote" if series else "#vote"
        sign_in(ctx,origin,a_login)
        page=ctx.new_page();watch_private(page,private_a);held=[];calls=[]
        page.on("request",lambda req:calls.append((req.url,req.method,req.headers.get("x-rl-expected-account"))))
        page.route("**/api/me",lambda r:held.append(r),times=1)
        with page.expect_response(lambda r:r.url==origin+base and r.ok) as observed:
            page.goto(origin+route+"?lang=en",wait_until="domcontentloaded")
        assert observed.value.request.headers["x-rl-expected-account"]=="observe"
        assert observed.value.headers["x-rl-account"]==a_id and observed.value.json()["isOwner"]
        assert len(held)==1 and not page.locator("#edit-candidates").count()
        assert sign_in(ctx,origin,b_login)==b_id;held[0].continue_()
        form=page.locator(vote);expect(form).to_be_visible()
        assert (origin+base,"GET",b_id) in calls and not page.evaluate("window.__sawPrivate")
        assert private_a not in page.locator("#main").inner_text()
        # An ordinary logged-in visitor still acts on the independent browser
        # response, including after a real auth page changes the account.
        form.locator("input[name=name]").fill("Jamie");[r.check() for r in form.locator("input[value=yes]").all()]
        with page.expect_response(lambda r:r.url.endswith("/ballot") and r.ok) as saved:
            form.locator("[type=submit]").click()
        assert saved.value.request.headers["x-rl-expected-account"]=="visitor"
        saved_id=ctx.request.get(origin+base).json()["mine"]["id"]
        second=ctx.new_page();second.goto(origin+"/login?lang=en",wait_until="networkidle")
        second.locator("#auth-email").fill(a_login["email"]);second.locator("#auth-password").fill(a_login["password"])
        second.locator("#authform [type=submit]").click()
        second.wait_for_url("**/dashboard*")
        expect(page.locator("#check-invitation-account")).to_be_visible()
        assert not page.locator("#edit-candidates").count()
        if not series:page.locator("[data-tab=vote]").click()
        form.locator("input[value=maybe]").first.check()
        with page.expect_response(lambda r:r.url.endswith("/ballot") and r.ok) as saved_again:
            form.locator("[type=submit]").click()
        assert saved_again.value.request.headers["x-rl-expected-account"]=="visitor"
        own=ctx.request.get(origin+base).json()["mine"]
        assert own["id"]==saved_id and list(own["choices"].values()).count("maybe")==1
        second.close();page.close()
        # The converse ordering: /me already returned A, but its observed
        # manager response has not arrived yet. A direct B cookie change in
        # that delivery window must still prevent drawing the manager view.
        sign_in(ctx,origin,a_login)
        delayed=ctx.new_page();watch_private(delayed,private_a);responses=[]
        delayed.route("**"+base,lambda r:responses.append((r,r.fetch())),times=1)
        delayed.goto(origin+route+"?lang=en",wait_until="domcontentloaded")
        for _ in range(30):
            if responses:break
            delayed.wait_for_timeout(50)
        assert responses and responses[0][1].headers["x-rl-account"]==a_id
        expect(delayed.locator("#head .avatar")).to_be_visible()
        sign_in(ctx,origin,b_login)
        responses[0][0].fulfill(response=responses[0][1])
        expect(delayed.locator(vote)).to_be_visible()
        assert not delayed.evaluate("window.__sawPrivate")
        assert private_a not in delayed.locator("#main").inner_text()
        delayed.close()
        sign_in(ctx,origin,a_login)
        # A known account must issue a bound read, rather than observing a new
        # account's private data. An account switch without signal is detected
        # by the server and does not disclose even a single manager frame.
        page=ctx.new_page();watch_private(page,private_b);calls=[]
        page.on("request",lambda req:calls.append((req.url,req.method,req.headers.get("x-rl-expected-account"))))
        page.goto(origin+"/?lang=en",wait_until="networkidle");expect(page.locator("#head .avatar")).to_be_visible()
        assert sign_in(ctx,origin,b_login)==b_id
        with page.expect_response(lambda r:r.url==origin+other_base and r.status==409) as refused:
            page.evaluate("path=>import('/ui.js').then(x=>x.go(path))",other_route+"?lang=en")
        assert refused.value.request.headers["x-rl-expected-account"]==a_id
        assert refused.value.json()["code"]=="account_context_changed"
        expect(page.locator(vote)).to_be_visible();expect(page.locator("#check-invitation-account")).to_be_visible()
        assert not page.evaluate("window.__sawPrivate") and private_b not in page.locator("#main").inner_text()
        assert (origin+other_base,"GET","visitor") in calls
        assert not any(u==origin+other_base and m=="GET" and x=="observe" for u,m,x in calls)
        page.locator("#check-invitation-account").click();expect(page.locator("#edit-candidates")).to_be_visible()
        assert page.evaluate("window.__sawPrivate")
        assert (origin+other_base,"GET",b_id) in calls
        print(kind,size,": delayed observe/account mismatch withheld manager data; known stale account server refused; explicit verified management recovery; independent same-ID visitor save across sign-in.",flush=True)
    finally:
        for c in (a,b,visitor,ctx):c.close()

def recheck_modal(browser,origin,size,series):
    c=browser.new_context(**profile(size));other=browser.new_context()
    try:
        login,account=register(c,origin,"Morgan"); other_login,_=register(other,origin,"Taylor")
        base,route,kind,start=create(c,origin,series)
        page=c.new_page();page.goto(origin+route+"?lang=en",wait_until="networkidle")
        page.locator("#edit-candidates").click();modal=page.locator("dialog.candidate-editor");expect(modal).to_be_visible()
        new=(start+timedelta(days=9)).strftime("%Y-%m-%d")
        modal.locator("input[type=date]").first.fill(new);modal.locator("input[type=time]").first.fill("14:30")
        expect(modal.locator("[data-calendar-check-status]")).to_contain_text("No conflicts found")
        # A real same-account session change is announced by another tab. If
        # account discovery fails, private fields stay hidden and the same
        # modal's unsent values are restored by an explicit retry.
        page.route("**/api/me",lambda r:r.abort(),times=1)
        second=c.new_page();second.goto(origin+"/login?lang=en",wait_until="networkidle")
        def login_on_second(credentials):
            second.locator("#auth-email").fill(credentials["email"]);second.locator("#auth-password").fill(credentials["password"])
            second.locator("#authform [type=submit]").click();second.wait_for_url("**/dashboard*")
        login_on_second(login)
        guard=page.locator("#account-check");expect(guard).to_contain_text("Could not check your account")
        expect(guard.locator("button")).to_be_visible();expect(modal.locator("input[type=date]").first).to_be_hidden()
        assert guard.locator("xpath=..").get_attribute("class")=="candidate-editor"
        guard.locator("button").click();expect(guard).to_have_count(0)
        expect(modal.locator("input[type=date]").first).to_have_value(new)
        expect(modal.locator("input[type=time]").first).to_have_value("14:30")
        modal.locator("#candidate-cancel").click();expect(modal).to_have_count(0)
        # Hold an actual manager refresh response, then overlap a second real
        # same-account check. Its late result remains valid after verification.
        held=[];checks=[]
        def hold_data(r):held.append((r,r.fetch()))
        page.route("**"+base,hold_data,times=1)
        page.locator("#series-refresh" if series else "#refresh").click()
        page.wait_for_function("true")
        for _ in range(30):
            if held:break
            page.wait_for_timeout(50)
        assert held and held[0][1].ok
        hold_check=lambda r:checks.append(r)
        page.route("**/api/me",hold_check)
        second.goto(origin+"/login?lang=en",wait_until="networkidle");login_on_second(login)
        expect(guard).to_be_visible()
        # The guard is displayed synchronously, before Playwright dispatches
        # the still-pending identity request to the route callback.
        for _ in range(80):
            assert guard.is_visible() and not page.locator("#edit-candidates").is_visible()
            if checks: break
            page.wait_for_timeout(40)
        assert checks
        assert all(waiting.request.method=="GET" and waiting.request.url==origin+"/api/me" for waiting in checks)
        expect(guard).to_be_visible()
        expect(page.locator("#edit-candidates")).to_be_hidden()
        held[0][0].fulfill(response=held[0][1]);page.wait_for_timeout(250)
        assert guard.is_visible()
        for waiting in list(checks):
            try:waiting.continue_()
            except Exception as error:
                if "already handled" not in str(error):raise
        page.unroute("**/api/me",hold_check)
        expect(guard).to_have_count(0)
        expect(page.locator("#toast")).to_contain_text("Results updated" if series else "Results refreshed")
        expect(page.locator("#edit-candidates")).to_be_visible()
        # A different account then uses the auth UI. Old privileged modal and
        # pending inputs disappear when the new session is verified.
        page.locator("#edit-candidates").click();expect(modal).to_be_visible()
        modal.locator("input[type=date]").first.fill(new)
        second.goto(origin+"/login?lang=en",wait_until="networkidle");login_on_second(other_login)
        expect(modal).to_have_count(0);expect(page.locator("#series-vote" if series else "#vote")).to_be_visible()
        assert not page.locator("#edit-candidates").count()
        assert c.request.get(origin+base).json()["isOwner"] is False
        assert new not in page.locator("#main").inner_text()
        assert len(c.request.get(origin+base).json()[kind]["slots"])==4
        print(kind,size,": same-account failed lookup concealed modal and kept draft; actual in-flight refresh survived same-account recheck; new account closed old modal, did not write data.",flush=True)
    finally:c.close();other.close()

def viewer_scope(browser,origin,series):
    owner=browser.new_context();viewer=browser.new_context(**profile((390,844)));outsider=browser.new_context()
    try:
        register(owner,origin,"Organizer");viewer_login,viewer_id=register(viewer,origin,"Reader")
        other_login,_=register(outsider,origin,"Jamie")
        team_name="Workshop members "+token_hex(5)
        team=send(owner,origin,"/api/workspaces",{"name":team_name})["workspace"]
        workspace="/api/workspaces/"+team["id"]
        member=workspace+"/members/"+viewer_id
        def join():
            invite=send(owner,origin,workspace+"/invites",{"role":"viewer"})
            send(viewer,origin,"/api/workspaces/accept",{"token":invite["token"]})
        join();base,route,kind,_=create(owner,origin,series,team["id"])
        page=viewer.new_page();page.goto(origin+route+"?lang=en",wait_until="networkidle")
        vote="#series-vote" if series else "#vote"
        expect(page.locator("#main")).to_contain_text(team_name)
        assert not page.locator("#edit-candidates").count()
        form=page.locator(vote);expect(form).to_be_visible()
        form.locator("input[name=name]").fill("Reader");[r.check() for r in form.locator("input[value=yes]").all()]
        with page.expect_response(lambda r:r.url.endswith("/ballot") and r.ok) as saved:
            form.locator("[type=submit]").click()
        assert saved.value.request.headers["x-rl-expected-account"]=="visitor"
        saved_id=viewer.request.get(origin+base).json()["mine"]["id"]
        def refresh():
            if not series and page.locator("[data-tab=results]").count():page.locator("[data-tab=results]").click()
            with page.expect_response(lambda r:r.url==origin+base and r.ok) as response:
                page.locator("#series-refresh" if series else "#refresh").click()
                confirm=page.get_by_role("dialog")
                if confirm.count():confirm.get_by_role("button",name="Refresh",exact=True).click()
            return response.value
        send(owner,origin,member,{"role":"editor"},"PUT")
        assert not page.locator("#edit-candidates").count()
        upgraded=refresh();assert upgraded.request.headers["x-rl-expected-account"]==viewer_id and upgraded.json()["isOwner"]
        if series:page.locator("[data-mode=manage]").click()
        expect(page.locator("#edit-candidates")).to_be_visible()
        send(owner,origin,member,{"role":"viewer"},"PUT");downgraded=refresh()
        assert downgraded.request.headers["x-rl-expected-account"]==viewer_id and not downgraded.json()["isOwner"]
        expect(page.locator("#edit-candidates")).to_have_count(0)
        expect(page.locator("#main")).to_contain_text(team_name)
        send(owner,origin,member,{},"DELETE");removed=refresh()
        assert removed.json()["workspace"] is None
        expect(page.locator("#main")).not_to_contain_text(team_name)
        assert viewer.request.get(origin+base).json()["mine"]["id"]==saved_id
        # Re-open after an actual viewer invitation was accepted: the team
        # name is again allowed for this one account, but not the next login.
        join();page.reload(wait_until="networkidle");expect(page.locator("#main")).to_contain_text(team_name)
        second=viewer.new_page();second.goto(origin+"/login?lang=en",wait_until="networkidle")
        second.locator("#auth-email").fill(other_login["email"]);second.locator("#auth-password").fill(other_login["password"])
        second.locator("#authform [type=submit]").click();second.wait_for_url("**/dashboard*")
        expect(page.locator("#main")).not_to_contain_text(team_name)
        assert not page.locator("#edit-candidates").count()
        if not series:page.locator("[data-tab=vote]").click()
        expect(form).to_be_visible();form.locator("input[value=maybe]").first.check()
        with page.expect_response(lambda r:r.url.endswith("/ballot") and r.ok) as changed:
            form.locator("[type=submit]").click()
        assert changed.value.request.headers["x-rl-expected-account"]=="visitor"
        assert viewer.request.get(origin+base).json()["mine"]["id"]==saved_id
        print(kind,": actual viewer team metadata guarded, upgrade/read/downgrade/removal through live permissions, unrelated new account sees no team name and same visitor ballot still editable.",flush=True)
    finally:owner.close();viewer.close();outsider.close()

def assert_guard_layout(page,field):
    # Capture the active page, preserving the actual guard after tab activation.
    page.bring_to_front()
    expect(page.locator("#account-check")).to_be_visible()
    page.wait_for_function("document.visibilityState==='visible'",timeout=3000)
    # Removing visibility alone is insufficient for full-page rendering in
    # some engines. Require the retained private DOM to have no layout boxes.
    assert page.locator("#main").evaluate("e=>getComputedStyle(e).display==='none' && e.inert && !e.getClientRects().length && [...e.querySelectorAll('*')].every(n=>!n.getClientRects().length)")
    assert page.locator("#head").evaluate("e=>getComputedStyle(e).display==='none' && e.inert")
    assert field.evaluate("e=>!e.getClientRects().length")
    viewport=page.evaluate("({height:innerHeight,width:innerWidth,dpr:devicePixelRatio,h:document.documentElement.scrollHeight,w:document.documentElement.scrollWidth})")
    assert viewport["h"]<=viewport["height"]+2 and viewport["w"]<=viewport["width"]+2,viewport
    png=page.screenshot(full_page=True)
    w,h=struct.unpack_from(">II",png,16)
    assert w<=viewport["width"]*viewport["dpr"]+2 and h<=viewport["height"]*viewport["dpr"]+2

def same_account_second(c,origin,login):
    page=c.new_page();page.goto(origin+"/login?lang=en",wait_until="networkidle")
    page.locator("#auth-email").fill(login["email"]);page.locator("#auth-password").fill(login["password"])
    return page

def check_again(page,second):
    fail=lambda route:route.abort();page.route("**/api/me",fail)
    second.locator("#authform [type=submit]").click();second.wait_for_url("**/dashboard*")
    guard=page.locator("#account-check");expect(guard).to_contain_text("Could not check your account")
    return guard,fail

def guard_controls(browser,origin,size,top):
    c=browser.new_context(**profile(size))
    try:
        login,_=register(c,origin,"Morgan")
        _,route,_,_=create(c,origin,False)
        page=c.new_page();page.goto(origin+route+"?lang=en",wait_until="networkidle")
        if top:
            page.locator("#edit-candidates").click();modal=page.locator("dialog.candidate-editor")
            expect(modal).to_be_visible();original_name=modal.get_attribute("aria-labelledby")
            field=modal.locator("input[type=date]").first;field.fill("2099-03-12")
        else:field=page.locator("#edit-candidates")
        field.focus()
        fail=lambda route:route.abort()
        page.route("**/api/me",fail)
        second=c.new_page();second.goto(origin+"/login?lang=en",wait_until="networkidle")
        second.locator("#auth-email").fill(login["email"]);second.locator("#auth-password").fill(login["password"])
        second.locator("#authform [type=submit]").click();second.wait_for_url("**/dashboard*")
        guard=page.locator("#account-check");expect(guard).to_contain_text("Could not check your account")
        expect(page.get_by_role("dialog",name="Could not check your account")).to_be_visible()
        assert_guard_layout(page,field)
        retry=guard.get_by_role("button",name="Check again");home=guard.get_by_role("link",name="Back to home")
        for control in (retry,home):
            box=control.bounding_box()
            assert box and min(box["width"],box["height"])>=44
            assert box["x"]>=0 and box["x"]+box["width"]<=size[0]+1 and box["y"]>=0 and box["y"]+box["height"]<=size[1]+1
        retry.focus();page.keyboard.press("Shift+Tab");assert home.evaluate("e=>document.activeElement===e")
        page.keyboard.press("Tab");assert retry.evaluate("e=>document.activeElement===e")
        page.keyboard.press("Escape");expect(guard).to_be_visible()
        page.unroute("**/api/me",fail);retry.click();expect(guard).to_have_count(0);expect(field).to_be_visible()
        if top:
            assert modal.get_attribute("aria-labelledby")==original_name
            expect(field).to_have_value("2099-03-12")
        print(size,"native dialog" if top else "page",": generic accessible name, complete touch controls, focus cycle, Escape preserves guard, retry restores original UI.",flush=True)
    finally:c.close()

def long_guard_restore(browser,origin,size,offscreen):
    c=browser.new_context(**profile(size))
    try:
        login,_=register(c,origin,"Morgan")
        start=(datetime.now(timezone.utc)+timedelta(days=9)).replace(hour=11,minute=0,second=0,microsecond=0)
        def stamp(value):return value.isoformat(timespec="milliseconds").replace("+00:00","Z")
        for i in range(12):
            begin=start+timedelta(days=i)
            send(c,origin,"/api/busy-blocks",dict(title="Private routine "+str(i),timezone="UTC",start=stamp(begin),end=stamp(begin+timedelta(minutes=30)),repeatWeeks=1,repeatCount=1))
        page=c.new_page();page.goto(origin+"/busy?lang=en",wait_until="networkidle");page.locator("#new-busy").click()
        form=page.locator("#busy-form");name=form.locator("input[name=title]");draft="Routine edit "+token_hex(5);name.fill(draft)
        second=same_account_second(c,origin,login);page.bring_to_front()
        if offscreen:
            name.focus();page.evaluate("window.scrollTo(0,document.documentElement.scrollHeight)");target=name
        else:
            target=form.locator("[name=endTime]");target.scroll_into_view_if_needed();target.focus()
            if page.evaluate("scrollY")<180:
                target=page.locator("[data-edit-busy]").last;target.scroll_into_view_if_needed();target.focus()
        page.wait_for_timeout(80)
        y=page.evaluate("scrollY")
        visible=target.evaluate("e=>{const r=e.getBoundingClientRect();return r.top>=0 && r.bottom<=innerHeight && r.height>0}")
        assert y>180 and visible!=offscreen,(size,y,visible)
        guard,fail=check_again(page,second);assert_guard_layout(page,name)
        page.unroute("**/api/me",fail);guard.get_by_role("button",name="Check again").click();expect(guard).to_have_count(0)
        expect(name).to_have_value(draft);page.wait_for_timeout(180)
        assert abs(page.evaluate("scrollY")-y)<=2,(size,y,page.evaluate("scrollY"))
        if not offscreen:assert target.evaluate("e=>e===document.activeElement")
        print(size,"long private form", "reading position" if offscreen else "visible input focus",": matching account recheck restores original scroll and unsent value.",flush=True)
    finally:c.close()

def dialog_guard_restore(browser,origin,size):
    c=browser.new_context(**profile(size))
    try:
        login,_=register(c,origin,"Morgan")
        start=(datetime.now(timezone.utc)+timedelta(days=30)).replace(hour=10,minute=0,second=0,microsecond=0)
        result=send(c,origin,"/api/polls",dict(title="Book discussion",timezone="UTC",duration=45,slots=[(start+timedelta(days=i)).isoformat() for i in range(18)]))
        route="/p/"+result["poll"]["id"]
        page=c.new_page();page.goto(origin+route+"?lang=en",wait_until="networkidle")
        second=same_account_second(c,origin,login);page.bring_to_front();page.locator("#edit-candidates").click()
        modal=page.locator("dialog.candidate-editor");expect(modal).to_be_visible();old_name=modal.get_attribute("aria-labelledby")
        date=modal.locator("input[type=date]").first;date.fill("2099-03-12")
        details=modal.locator("#candidate-existing");details.evaluate("e=>e.open=true")
        target=details.locator("input[type=checkbox]").last;target.scroll_into_view_if_needed();target.focus();page.wait_for_timeout(100)
        y=modal.evaluate("e=>e.scrollTop");assert y>180,(size,y)
        guard,fail=check_again(page,second);assert_guard_layout(page,date)
        page.unroute("**/api/me",fail);guard.get_by_role("button",name="Check again").click();expect(guard).to_have_count(0)
        expect(date).to_have_value("2099-03-12");assert modal.get_attribute("aria-labelledby")==old_name
        page.wait_for_timeout(180)
        assert abs(modal.evaluate("e=>e.scrollTop")-y)<=2 and target.evaluate("e=>e===document.activeElement")
        print(size,"long native editor: matching account recheck restores original dialog scroll, focus and date.",flush=True)
    finally:c.close()

def confirmation_guard_cancel(browser,origin,size,mode):
    # Ordinary confirmation cancellation only: the synthetic account is never
    # deleted. A verified account change or navigation discards the old prompt.
    c=browser.new_context(**profile(size));other=browser.new_context()
    try:
        login,original_id=register(c,origin,"Morgan")
        next_login,next_id=(register(other,origin,"Taylor") if mode=="switch" else (login,original_id))
        page=c.new_page();page.goto(origin+"/account?lang=en",wait_until="networkidle")
        second=same_account_second(c,origin,next_login);page.bring_to_front()
        page.locator("details.danger > summary").click()
        field=page.locator("#delete input[name=password]");field.fill(login["password"])
        original_field=field.element_handle();submit=page.locator("#delete button[type=submit]")
        submit.focus();submit.press("Enter")
        modal=page.locator("dialog[open]");expect(modal.get_by_role("button",name="Cancel")).to_be_visible()
        assert modal.get_attribute("data-confirm-cancel-safe") is not None
        modal.evaluate("""d=>{window.__nativeCancel=[];d.addEventListener('cancel',e=>setTimeout(()=>window.__nativeCancel.push({trusted:e.isTrusted,prevented:e.defaultPrevented,covered:!!document.querySelector('#account-check')}),0))}""")
        writes=[];page.on("request",lambda r:writes.append((r.method,r.url)) if r.method not in ("GET","HEAD") else None)
        held=[]
        if mode in ("pending","switch"):
            def hold(route):held.append((route,route.fetch()))
            page.route("**/api/me",hold)
            second.locator("#authform [type=submit]").click();second.wait_for_url("**/dashboard*")
            guard=page.locator("#account-check");expect(guard).to_be_visible()
            for _ in range(100):
                if any(response.ok and (response.json().get("user") or {}).get("id")==next_id for _,response in held):break
                page.wait_for_timeout(40)
            assert any(response.ok and (response.json().get("user") or {}).get("id")==next_id for _,response in held)
        else:
            guard,fail=check_again(page,second)
        assert_guard_layout(page,field)
        # Native keyboard Escape is a cancellation, not permission to reveal
        # private content or a way to bypass the running account check.
        guard.focus();page.keyboard.press("Escape")
        for _ in range(80):
            if page.evaluate("()=>window.__nativeCancel.some(e=>e.trusted&&e.prevented&&e.covered)"):break
            page.wait_for_timeout(30)
        assert page.evaluate("()=>window.__nativeCancel.some(e=>e.trusted&&e.prevented&&e.covered)")
        expect(guard).to_be_visible();expect(modal).to_be_visible()
        assert not writes and original_field.evaluate("e=>!e.getClientRects().length")
        if mode in ("pending","switch"):
            for route,response in held:route.fulfill(response=response)
            page.unroute("**/api/me",hold)
        else:
            page.unroute("**/api/me",fail)
            if mode=="leave":guard.get_by_role("link",name="Back to home").click();page.wait_for_url("**/")
            else:
                retry=guard.get_by_role("button",name="Check again");retry.focus();retry.press("Enter")
        expect(guard).to_have_count(0);expect(modal).to_have_count(0)
        if mode in ("pending","retry"):
            expect(field).to_have_value(login["password"]);expect(submit).to_be_enabled()
            assert original_field.evaluate("e=>e.isConnected && e===document.querySelector('#delete input[name=password]')")
            assert submit.evaluate("e=>{const r=e.getBoundingClientRect();return e===document.activeElement&&r.top>=0&&r.bottom<=innerHeight}")
        elif mode=="switch":
            expect(page.locator("#profile-edit input[name=name]")).to_have_value("Taylor")
            assert original_field.evaluate("e=>!e.isConnected")
            # A remains a valid account, B was not affected by the old prompt.
            assert sign_in(other,origin,login)==original_id
        else:expect(page.locator(".suite-hero")).to_be_visible()
        assert not writes,(mode,writes)
        assert c.request.get(origin+"/api/me").json()["user"]["id"]==next_id
        print(size,mode,": native Escape remains covered until account recheck or explicit navigation; old confirmation cancels, original account untouched.",flush=True)
    finally:c.close();other.close()

if __name__=="__main__":
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=service["CHROME"])
        # Real registration and login rate limits stay enabled. Each device
        # and event type gets its own throwaway database, not a limit bypass.
        for size in ((390,844),(834,1194),(1440,900)):
            for series in (False,True):
                with service["application"]() as origin:
                    initial_and_known(browser,origin,size,series)
                    recheck_modal(browser,origin,size,series)
        for series in (False,True):
            with service["application"]() as origin:viewer_scope(browser,origin,series)
        for size in ((320,800),(844,390)):
            with service["application"]() as origin:
                for top in (False,True):guard_controls(browser,origin,size,top)
        for size in ((390,844),(844,390)):
            with service["application"]() as origin:
                for offscreen in (False,True):long_guard_restore(browser,origin,size,offscreen)
                dialog_guard_restore(browser,origin,size)
        for mode in ("pending","retry","switch","leave"):
            with service["application"]() as origin:confirmation_guard_cancel(browser,origin,(390,844),mode)
        browser.close()
