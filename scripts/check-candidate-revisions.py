"""Exercise candidate changes, retained responses, pending votes and conflicts in both poll types."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
from secrets import token_hex
import os, runpy
from playwright.sync_api import sync_playwright, expect

SERVICE = runpy.run_path(str(Path(__file__).with_name("check-account-entry.py")))
def run(browser, origin, width, height, language, series):
    context_options = dict(viewport={"width":width, "height":height}, timezone_id="UTC",
        locale="en-US" if language=="en" else "zh-CN", has_touch=width<1024,
        is_mobile=width<700, reduced_motion="reduce")
    host, guest, other = [browser.new_context(**context_options) for _ in range(3)]
    api = "/api/series" if series else "/api/polls"
    vote = "#series-vote" if series else "#vote"
    kind = "series" if series else "poll"
    try:
        def request(ctx, path, payload, method="post"):
            response=getattr(ctx.request,method)(origin+path,headers={"Origin":origin},data=payload)
            assert response.ok,(response.status,response.text())
            return response.json()
        request(host,"/api/auth/register",{"name":"Studio host","email":token_hex(8)+"@example.test","password":"Harbour Chimes Seven Cedars 43"})
        start=(datetime.now(timezone.utc)+timedelta(days=12)).replace(hour=18,minute=30,second=0,microsecond=0)
        times=[(start+timedelta(days=i)).isoformat().replace("+00:00","Z") for i in range(5)]
        draft=dict(title="Studio reading circle",timezone="UTC",duration=30,slots=times)
        if series:draft["sessionCount"]=2
        created=request(host,api,draft)
        id=created["id"] if series else created["poll"]["id"]
        path=("/s/" if series else "/p/")+id+"?lang="+language
        address=origin+path
        read=lambda context:context.request.get(origin+api+"/"+id).json()
        host_page=host.new_page();guest_page=guest.new_page();other_page=other.new_page()
        errors=[]
        for page in (host_page,guest_page,other_page):
            page.set_default_timeout(10000)
            page.on("pageerror",lambda e:errors.append(str(e)))
        for page,name,value in [(guest_page,"Avery","no"),(other_page,"Morgan","yes")]:
            page.goto(address,wait_until="networkidle")
            assert not page.evaluate("performance.getEntriesByType('resource').some(e=>new URL(e.name).pathname.endsWith('/candidate-edit.js'))")
            page.locator(vote+" input[name=name]").fill(name)
            for radio in page.locator(vote+" input[value="+value+"]").all():radio.check()
            with page.expect_response(lambda r:r.url.endswith("/ballot") and r.request.method=="PUT" and r.ok):
                page.locator(vote+" [type=submit]").click()
        before=read(host);prior=read(guest)
        event=before[kind];old_ids=[x["id"] for x in event["slots"]]
        assert event["responseCount"]==2
        avery=next(x for x in before["people"] if x["name"]=="Avery")
        request(host,api+"/"+id+"/people/"+avery["id"],{"required":True},method="put")
        guest_page.goto(address,wait_until="networkidle")
        # Leave a corrected, unsent vote on the original page.
        guest_page.locator(vote+" input[value=yes]").first.check()
        stale=host.new_page();stale.goto(address,wait_until="networkidle")
        host_page.goto(address,wait_until="networkidle")
        if series:
            assert host_page.locator("#recommend").count()==0
            label="Distribution of confirmed attendance" if language=="en" else "参与场次人数分布"
            expect(host_page.get_by_role("group",name=label)).to_be_visible()
        else:assert host_page.locator(".rank-title .tag").count()==0
        opener=host_page.locator("#edit-candidates")
        assert not host_page.evaluate("performance.getEntriesByType('resource').some(e=>new URL(e.name).pathname.endsWith('/candidate-edit.js'))")
        host_page.route("**/candidate-edit.js",lambda r:r.abort(),times=1)
        opener.click()
        expect(host_page.locator("#toast.show")).to_be_visible()
        expect(opener).to_be_enabled()
        assert not host_page.locator("dialog.candidate-editor").count()
        opener.click()
        editor=host_page.locator("dialog.candidate-editor")
        expect(editor).to_be_visible()
        expect(editor.locator("#candidate-new input[type=date]")).to_be_focused()
        assert editor.evaluate("d => d.scrollWidth<=d.clientWidth+1 && d.getBoundingClientRect().left>=0 && d.getBoundingClientRect().right<=innerWidth+1")
        if width<=480:
            assert editor.locator("#candidate-new input[type=date]").bounding_box()["width"] >= 150
            assert editor.locator("#candidate-new input[type=time]").bounding_box()["width"] >= 150
        editor.locator("#candidate-cancel").click()
        expect(editor).to_have_count(0)
        assert read(host)[kind]["candidateRevision"]==event["candidateRevision"]
        host_page.locator("#edit-candidates").click()
        editor=host_page.locator("dialog.candidate-editor")
        get_date=lambda i:editor.locator("#candidate-new input[type=date]").nth(i)
        get_time=lambda i:editor.locator("#candidate-new input[type=time]").nth(i)
        get_date(0).fill(start.strftime("%Y-%m-%d"));get_time(0).fill("18:30")
        save=editor.locator('[type=submit]')
        save.click()
        expect(editor.locator(".slot-issue")).to_be_visible();expect(get_time(0)).to_be_focused()
        get_date(0).fill((start+timedelta(days=5)).strftime("%Y-%m-%d"))
        editor.locator("#candidate-new-add").click()
        get_date(1).fill((start+timedelta(days=6)).strftime("%Y-%m-%d"));get_time(1).fill("18:30")
        if os.getenv("REVISIONS_SCREENSHOTS"):
            host_page.screenshot(path=str(Path(os.environ["REVISIONS_SCREENSHOTS"])/(f"{kind}-{width}-editor.png")),animations="disabled")
        if width==390:
            # Model a server-side successful write whose acknowledgement is lost.
            def lose_ack(route):
                response=route.fetch();assert response.ok
                route.abort()
            host_page.route("**/candidates",lose_ack,times=1)
            save.click()
            expect(editor.locator("[data-error]")).to_be_visible()
            assert len(read(host)[kind]["slots"])==7
            with host_page.expect_response(lambda r:r.url.endswith("/candidates") and r.status==409):save.click()
        else:
            with host_page.expect_response(lambda r:r.url.endswith("/candidates") and r.ok):save.click()
        expect(editor).to_have_count(0)
        expect(host_page.locator("#copy-candidate-update")).to_be_visible()
        after=read(host);active=after[kind]["slots"];new_ids=[x["id"] for x in active if x["id"] not in old_ids]
        assert len(new_ids)==2 and set(old_ids)<=set(x["id"] for x in active)
        assert after[kind]["responseCount"]==2 and after[kind]["pendingResponseCount"]==2
        assert read(guest)["mine"]==prior["mine"]
        for row in after["ranking"]:
            if row["slotId"] in new_ids:
                assert row["no"]==row["maybe"]==row["yes"]==0 and row["unanswered"]==2 and row["requiredUnanswered"]==1
        # A second manager tab must not confirm a stale candidate list.
        if series:
            for option in stale.locator("#series-finalize input[name=slot]").all()[:2]:option.check()
            stale.locator("#series-finalize [type=submit]").click()
        else:stale.locator(".choose-final").first.click()
        with stale.expect_response(lambda r:r.url.endswith("/finalize") and r.status==409):
            stale.locator("dialog:modal button[value=ok]").click()
        expect(stale.locator("#toast.show")).to_be_visible()
        assert read(host)[kind]["status"]=="open"
        if series:
            expect(stale.locator("#series-finalize input[name=slot]")).to_have_count(7)
            expect(stale.locator("#series-finalize input:checked")).to_have_count(0)
        else:expect(stale.locator(".rank-row")).to_have_count(7)
        stale.close()
        # Submitting the old page must preserve the unsent choice and reveal only new choices.
        with guest_page.expect_response(lambda r:r.url.endswith("/ballot") and r.status==409):
            guest_page.locator(vote+" [type=submit]").click()
        expect(guest_page.locator(".candidate-response-notice")).to_be_visible()
        known=guest_page.locator("#candidate-answered")
        expect(known).not_to_have_attribute("open","")
        assert known.locator(".vote-matrix-row").count()==5
        expect(guest_page.locator(vote+" progress")).to_have_attribute("value","5")
        assert guest_page.locator(vote+" .vote-matrix-row:visible").count()==2
        known.locator("summary").click()
        expect(known.locator("input[value=yes]").first).to_be_checked()
        known.locator("summary").click()
        profile=guest_page.locator("#candidate-profile")
        expect(profile).not_to_have_attribute("open","")
        profile.locator(":scope > summary").click()
        expect(profile.locator("input[name=name]")).to_have_value("Avery")
        expect(profile.locator(".busy-calendar")).to_be_visible()
        profile.locator(":scope > summary").click()
        box=guest_page.locator(vote+" .vote-matrix-row:visible").first.bounding_box()
        hint=guest_page.locator(".candidate-response-notice").bounding_box()
        form_box=guest_page.locator(vote).bounding_box()
        print("FORM-TO-FIRST",kind,width,round(box["y"]-form_box["y"]),"; notice-to-first",round(box["y"]-hint["y"]),flush=True)
        # Language and time zone redraws retain both old edits and new choices.
        guest_page.locator(vote+" .vote-matrix-row:visible").first.locator("input[value=yes]").check()
        guest_page.locator("#language-switch").click()
        guest_page.locator("#series-zone" if series else "#zone").select_option("America/New_York")
        expect(guest_page.locator(vote+" progress")).to_have_attribute("value","6")
        guest_page.locator(vote+" .vote-matrix-row:visible").last.locator("input[value=maybe]").check()
        expect(guest_page.locator(vote+" progress")).to_have_attribute("value","7")
        if os.getenv("REVISIONS_SCREENSHOTS"):
            guest_page.locator(".candidate-response-notice").scroll_into_view_if_needed()
            guest_page.screenshot(path=str(Path(os.environ["REVISIONS_SCREENSHOTS"])/(f"{kind}-{width}-return.png")),animations="disabled")
        with guest_page.expect_response(lambda r:r.url.endswith("/ballot") and r.ok):
            guest_page.locator(vote+" [type=submit]").click()
        expect(guest_page.locator("[data-recorded-response]")).to_be_visible()
        saved=read(guest)["mine"]
        assert saved["id"]==prior["mine"]["id"] and saved["choices"][old_ids[0]]=="yes"
        assert saved["choices"][new_ids[0]]=="yes" and saved["choices"][new_ids[1]]=="maybe"
        # Withdraw one old time, explicit confirmation, rest of ballot survives.
        host_page.goto(address,wait_until="networkidle")
        host_page.locator("#edit-candidates").click();editor=host_page.locator("dialog.candidate-editor")
        editor.locator("#candidate-existing summary").click()
        editor.locator('#candidate-existing input[value="'+old_ids[1]+'"]').check()
        editor.locator("#candidate-new input[type=date]").fill((start+timedelta(days=7)).strftime("%Y-%m-%d"))
        editor.locator("#candidate-new input[type=time]").fill("18:30")
        editor.locator('[type=submit]').click()
        confirmation=host_page.locator("dialog:modal").last
        expect(confirmation.locator('button[value=ok]')).to_be_visible()
        with host_page.expect_response(lambda r:r.url.endswith("/candidates") and r.ok):confirmation.locator('button[value=ok]').click()
        expect(editor).to_have_count(0)
        final=read(host);assert len(final[kind]["slots"])==7
        replacement=[x for x in final[kind]["slots"] if x["id"] not in old_ids+new_ids]
        assert len(replacement)==1 and final[kind]["pendingResponseCount"]==2
        assert [s["id"] for s in final[kind]["withdrawnSlots"]]==[old_ids[1]]
        assert "withdrawnSlots" not in read(guest)[kind]
        assert read(guest)["mine"]["choices"]=={k:v for k,v in saved["choices"].items() if k!=old_ids[1]}
        assert not errors,errors
        for page in (host_page,guest_page):assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        print(f"{kind} {width}×{height} {language}: add, conflict recovery, two new responses, withdraw with history passed.",flush=True)
    finally:
        for ctx in [host,guest,other]:ctx.close()

if __name__=="__main__":
    with SERVICE["application"]() as origin, sync_playwright() as p:
        browser=p.chromium.launch(executable_path=SERVICE["CHROME"])
        for w,h,lang in ((320,800,"en"),(390,844,"zh"),(834,1194,"en"),(1440,900,"zh")):
            for series in (False,True):run(browser,origin,w,h,lang,series)
        browser.close()
