"""Exercise the optional signed-in comparison on genuine poll and series ballots."""
from datetime import datetime,timedelta,timezone
from pathlib import Path
import os,runpy
from playwright.sync_api import sync_playwright,expect
helpers=runpy.run_path(str(Path(__file__).with_name('check-invitation-account-scope.py')))
service=helpers["service"]

def run(browser,origin,size,series,lang):
    tr=lambda cn,en:cn if lang=="zh" else en
    nickname=tr("小林","Alex")
    organizer=browser.new_context();person=browser.new_context(**helpers["profile"](size));guest=browser.new_context()
    try:
        org_login,org_id=helpers["register"](organizer,origin,"Organizer")
        login,person_id=helpers["register"](person,origin,"Riley")
        base,path,kind,first=helpers["create"](organizer,origin,series)
        busy=helpers["send"](person,origin,"/api/busy-blocks",{"title":"Confidential reservation #72","timezone":"UTC",
            "start":first.isoformat(timespec="milliseconds").replace("+00:00","Z"),"end":(first+timedelta(minutes=30)).isoformat(timespec="milliseconds").replace("+00:00","Z"),"repeatWeeks":1,"repeatCount":1})
        visitor=guest.new_page();visitor.goto(origin+path+"?lang="+lang);expect(visitor.locator("#series-vote" if series else "#vote")).to_be_visible()
        expect(visitor.locator("[data-compare]")).to_have_count(0);visitor.close()
        p=person.new_page();p.set_default_timeout(7500);calls=[];errors=[]
        p.on("request",lambda req:calls.append((req.method,req.url,req.headers.get("x-rl-expected-account"))))
        p.on("pageerror",lambda e:errors.append(str(e)))
        p.goto(origin+path+"?lang="+lang)
        vote=p.locator("#series-vote" if series else "#vote");button=vote.locator("[data-compare]");msg=vote.locator("rl-personal-comparison [role=status]")
        expect(button).to_be_visible();assert not any("/calendar/invitations/" in url for _,url,_ in calls)
        vote.locator("input[name=name]").fill(nickname);chosen=vote.locator("input[value=maybe]").first;chosen.check()
        button.focus();p.keyboard.press("Enter");marker=vote.locator(".personal-overlap");expect(marker).to_have_count(1);expect(chosen).to_be_checked()
        assert all(account==person_id and method=="GET" for method,url,account in calls if "/calendar/invitations/" in url)
        assert "Confidential reservation #72" not in p.locator("main").inner_text()
        assert not any(url.endswith("/ballot") and m=="PUT" for m,url,_ in calls)
        assert marker.evaluate("el=>el.closest('fieldset').getAttribute('aria-describedby').split(' ').includes(el.id)")
        assert p.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
        assert button.evaluate("e=>e.getBoundingClientRect().height>=44")
        if os.getenv("INVITATION_CALENDAR_SCREENSHOTS"):
            button.scroll_into_view_if_needed();p.screenshot(path=str(Path(os.environ["INVITATION_CALENDAR_SCREENSHOTS"])/(f"{kind}-{size[0]}-{lang}.png")))
        clear=vote.locator("[data-clear]");clear.focus();p.keyboard.press("Enter");expect(button).to_be_focused();expect(marker).to_have_count(0)
        # One failed comparison leaves the unsaved ballot usable and retryable.
        p.route("**/api/calendar/invitations/**",lambda r:r.fulfill(status=503,content_type="application/json",body='{"error":"Unavailable"}'),times=1)
        button.click();expect(msg).to_contain_text(tr("暂时无法核对日程","could not be checked"));expect(chosen).to_be_checked();expect(vote.locator("input[name=name]")).to_have_value(nickname)
        button.click();expect(marker).to_have_count(1)
        # Hold a successful authenticated response, then revoke the session;
        # the browser must never display the old account's conflict.
        saved=[];p.route("**/api/calendar/invitations/**",lambda r:saved.append(r),times=1)
        button.click();expect(button).to_have_attribute("aria-busy","true")
        for _ in range(100):
            if saved:break
            p.wait_for_timeout(25)
        assert len(saved)==1
        old_response=saved[0].fetch();assert old_response.ok
        p.evaluate("""()=>{window.oldResultShown=false;new MutationObserver(()=>{if(document.querySelector('.personal-overlap'))window.oldResultShown=true}).observe(document,{subtree:true,childList:true})}""")
        if lang=="zh":helpers["send"](person,origin,"/api/auth/logout",{})
        else:assert helpers["sign_in"](person,origin,org_login)==org_id
        with p.expect_response(lambda r:r.url.endswith("/api/me") and r.ok) as verified:
            saved[0].fulfill(response=old_response)
        now=verified.value.json()["user"]
        assert (now is None) if lang=="zh" else (now and now["id"]==org_id)
        expect(p.locator("[data-compare][aria-busy=true]")).to_have_count(0)
        expect(marker).to_have_count(0);assert not p.evaluate("window.oldResultShown")
        assert not any(url.endswith("/ballot") and m=="PUT" for m,url,_ in calls)
        if size[0]==390:
            helpers["sign_in"](person,origin,login)
            p.goto(origin+path+"?lang="+lang);expect(button).to_be_visible()
            vote.locator("input[name=name]").fill(nickname);chosen.check()
            block=busy["block"]
            helpers["send"](person,origin,"/api/busy-blocks/"+block["id"],{"version":block["version"]},"DELETE")
            button.click();expect(msg).to_contain_text(tr("没有重叠","None of these times overlap"))
            expect(marker).to_have_count(0);expect(chosen).to_be_checked()
            expect(vote.locator("input[type=radio]:checked")).to_have_count(1)
            changed=(first+timedelta(days=6)).isoformat()
            helpers["send"](organizer,origin,base+"/candidates",{"revision":1,"add":[changed],"remove":[]},"PUT")
            button.click();expect(msg).to_contain_text(tr("邀约已变更","The invitation changed"))
            expect(chosen).to_be_checked();expect(vote.locator("input[name=name]")).to_have_value(nickname)
            expect(marker).to_have_count(0)
            p.goto(origin+path+"?lang="+lang);expect(button).to_be_visible()
            pending=[];p.route("**/api/calendar/invitations/**",lambda r:pending.append(r),times=1)
            button.click()
            for _ in range(100):
                if pending:break
                p.wait_for_timeout(25)
            assert len(pending)==1
            old=pending[0].fetch();assert old.ok
            p.locator("header a.brand").click();expect(vote).to_have_count(0)
            pending[0].fulfill(response=old);expect(p.locator(".personal-overlap")).to_have_count(0)
        assert not errors,errors
        print(kind,size,lang,": explicit private check, keyboard, mobile layout, hide/retry, draft intact, no stale disclosure after logout/account switch",flush=True)
    finally: organizer.close();person.close();guest.close()


def folded(browser,origin,size,series,lang,partial):
    tr=lambda cn,en:cn if lang=="zh" else en
    organizer=browser.new_context();person=browser.new_context(**helpers["profile"](size))
    try:
        org_login,org_id=helpers["register"](organizer,origin,"Organizer")
        login,account=helpers["register"](person,origin,"Riley")
        first=(datetime.now(timezone.utc)+timedelta(days=20)).replace(hour=10,minute=0,second=0,microsecond=0)
        fmt=lambda d:d.isoformat(timespec="milliseconds").replace("+00:00","Z")
        kind="series" if series else "poll";api="/api/series" if series else "/api/polls"
        payload={"title":tr("周末读书会","Weekend book club"),"timezone":"UTC","duration":30,"slots":[fmt(first+timedelta(days=i)) for i in range(12)]}
        if series:payload["sessionCount"]=2
        created=helpers["send"](organizer,origin,api,payload)
        event_id=created["id"] if series else created["poll"]["id"]
        base=api+"/"+event_id;address=origin+("/s/" if series else "/p/")+event_id+"?lang="+lang
        # Genuine committed busy interval covers the first six earlier
        # options but, depending on placement, zero or one new option.
        helpers["send"](person,origin,"/api/busy-blocks",{"title":"Private hours","timezone":"UTC",
            "start":fmt(first-timedelta(minutes=10)),"end":fmt(first+timedelta(days=5,hours=3)),"repeatWeeks":1,"repeatCount":1})
        page=person.new_page();page.set_default_timeout(10000)
        errors=[];calls=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        page.on("request",lambda req:calls.append((req.method,req.url,req.headers.get("x-rl-expected-account"))))
        page.goto(address,wait_until="networkidle")
        vote=page.locator("#series-vote" if series else "#vote")
        expect(vote).to_be_visible();vote.locator("input[name=name]").fill(tr("小林","Alex"))
        for row in vote.locator(".vote-matrix-row").all():row.locator("input[value=maybe]").check()
        with page.expect_response(lambda r:r.url.endswith("/ballot") and r.request.method=="PUT" and r.ok):
            vote.locator("button[type=submit]").click()
        saved=person.request.get(origin+base).json()["mine"]
        assert len(saved["choices"])==12 and set(saved["choices"].values())=={"maybe"}
        new=fmt(first+(timedelta(hours=2) if partial else timedelta(days=12)))
        helpers["send"](organizer,origin,base+"/candidates",{"revision":1,"add":[new],"remove":[]},"PUT")
        page.goto(address,wait_until="networkidle");expect(vote).to_be_visible()
        previous=vote.locator("#candidate-answered");summary=previous.locator("summary")
        button=vote.locator("[data-compare]");review=vote.locator("[data-compare-earlier]")
        clear=vote.locator("[data-clear]");badge=summary.locator(".personal-overlap-count")
        marker=vote.locator(".personal-overlap");status=vote.locator("rl-personal-comparison [role=status]")
        snapshot=lambda:vote.locator("input[type=radio]:checked").evaluate_all("els=>Object.fromEntries(els.map(e=>[e.name,e.value]))")
        before=snapshot();assert len(before)==12
        expect(previous).not_to_have_attribute("open","");expect(review).to_be_hidden()
        button.focus();page.keyboard.press("Enter")
        expect(button).to_be_focused();expect(marker).to_have_count(7 if partial else 6)
        expect(previous).not_to_have_attribute("open","")
        expect(badge).to_have_text(tr("6 个日程冲突","6 calendar conflicts"));expect(review).to_be_visible()
        expect(status).to_contain_text(tr("其中 6 个在折叠的已回应时段","6 are in your collapsed earlier responses"))
        assert vote.locator(".personal-overlap:visible").count()==int(partial)
        assert snapshot()==before
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
        assert review.evaluate("e=>{const r=e.getBoundingClientRect();return r.height>=44 && r.left>=0 && r.right<=innerWidth}")
        if os.getenv("INVITATION_CALENDAR_SCREENSHOTS"):
            button.scroll_into_view_if_needed()
            page.screenshot(path=str(Path(os.environ["INVITATION_CALENDAR_SCREENSHOTS"])/(f"folded-{kind}-{size[0]}-{lang}-{'mixed' if partial else 'all'}.png")))
        # Native details stays keyboard-operable, and the shortcut locates
        # the first overlap instead of merely opening an unrelated panel.
        summary.focus();page.keyboard.press("Enter");expect(previous).to_have_attribute("open","")
        expect(badge).to_be_visible()
        expect(status).to_contain_text(tr("其中 6 个在已回应时段","6 are among your earlier responses"))
        summary.focus();page.keyboard.press("Enter");expect(previous).not_to_have_attribute("open","")
        expect(status).to_contain_text(tr("折叠的已回应时段","collapsed earlier responses"))
        if os.getenv("INVITATION_CALENDAR_SCREENSHOTS"):
            summary.scroll_into_view_if_needed()
            page.screenshot(path=str(Path(os.environ["INVITATION_CALENDAR_SCREENSHOTS"])/(f"summary-{kind}-{size[0]}-{lang}-{'mixed' if partial else 'all'}.png")))
        review.focus();page.keyboard.press("Enter");expect(previous).to_have_attribute("open","")
        first_marker=previous.locator(".personal-overlap").first
        assert first_marker.evaluate("e=>e.closest('fieldset').querySelector('input:checked')===document.activeElement")
        assert first_marker.evaluate("e=>{const r=e.getBoundingClientRect();return r.bottom>0&&r.top<innerHeight}")
        assert snapshot()==before
        clear.focus();page.keyboard.press("Enter");expect(button).to_be_focused()
        expect(marker).to_have_count(0);expect(badge).to_have_count(0);expect(review).to_be_hidden()
        expect(previous).to_have_attribute("open","");assert snapshot()==before
        summary.focus();page.keyboard.press("Enter")
        expect(previous).not_to_have_attribute("open","")
        # A successful earlier query may be in-flight as the account changes.
        # No old conflict rows, badges or shortcut may be briefly reinserted.
        held=[];page.route("**/api/calendar/invitations/**",lambda r:held.append(r),times=1)
        button.click()
        for _ in range(100):
            if held:break
            page.wait_for_timeout(25)
        assert len(held)==1;old=held[0].fetch();assert old.ok
        page.evaluate("""()=>{window.oldConflictShown=false;new MutationObserver(()=>{
          if(document.querySelector('.personal-overlap,.personal-overlap-count')||document.querySelector('[data-compare-earlier]:not([hidden])'))window.oldConflictShown=true
        }).observe(document,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden']})}""")
        if lang=="zh":helpers["send"](person,origin,"/api/auth/logout",{})
        else:assert helpers["sign_in"](person,origin,org_login)==org_id
        with page.expect_response(lambda r:r.url.endswith("/api/me") and r.ok) as verified:
            held[0].fulfill(response=old)
        latest=verified.value.json()["user"]
        assert (latest is None) if lang=="zh" else (latest and latest["id"]==org_id)
        expect(page.locator("[data-compare][aria-busy=true]")).to_have_count(0)
        expect(marker).to_have_count(0);expect(badge).to_have_count(0)
        assert not page.evaluate("window.oldConflictShown")
        after=person.request.get(origin+base,headers={"X-RL-Expected-Account":"visitor","X-RL-Context":"1"}).json()["mine"]
        assert after==saved, (after,saved)
        assert len([url for method,url,_ in calls if method=="PUT" and url.endswith("/ballot")])==1
        if size[0]==320:
            # The original account can reopen the still-current invitation.
            # A subsequent held response must not follow an off-page route.
            helpers["sign_in"](person,origin,login)
            page.goto(address,wait_until="networkidle");expect(button).to_be_visible()
            pending=[];page.route("**/api/calendar/invitations/**",lambda r:pending.append(r),times=1)
            button.click()
            for _ in range(100):
                if pending:break
                page.wait_for_timeout(25)
            assert len(pending)==1;late=pending[0].fetch();assert late.ok
            page.locator("header a.brand").click();expect(vote).to_have_count(0)
            pending[0].fulfill(response=late)
            expect(page.locator(".personal-overlap,.personal-overlap-count,[data-compare-earlier]:not([hidden])")).to_have_count(0)
        assert not errors,errors
        print("folded",kind,size,lang,"mixed" if partial else "all hidden",": correct totals; keyboard review; retained choices; private stale-result removal",flush=True)
    finally:organizer.close();person.close()

if __name__=="__main__":
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=service["CHROME"])
        for size in ((320,720),(390,844),(834,1194),(1440,900)):
            for series in (False,True):
                for lang in ("zh","en"):
                    with service["application"]() as origin:run(browser,origin,size,series,lang)
        for size in ((320,720),(834,1194),(1440,900)):
            for series in (False,True):
                for lang in ("zh","en"):
                    for partial in ((False,True) if size[0]==320 else (False,)):
                        with service["application"]() as origin:folded(browser,origin,size,series,lang,partial)
        browser.close()
