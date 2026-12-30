"""Verify organizer calendar checks and intentional handling of conflicts."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
from secrets import token_hex
import json,os,runpy
from playwright.sync_api import sync_playwright,expect
service=runpy.run_path(str(Path(__file__).with_name("check-account-entry.py")))

def profile(size):
    w,h=size
    return dict(viewport={"width":w,"height":h},has_touch=w<1024,is_mobile=w<700,locale="en-US",timezone_id="UTC",reduced_motion="reduce")

def send(ctx,origin,path,data,method="post",status=None):
    response=getattr(ctx.request,method)(origin+path,headers={"Origin":origin},data=data)
    assert response.ok if status is None else response.status==status,(path,response.status,response.text())
    return response.json()

def register(ctx,origin,name="Organizer"):
    return send(ctx,origin,"/api/auth/register",{"name":name,"email":token_hex(8)+"@example.test","password":"Garden Lantern Cedar River 45"})

def block(ctx,origin,start,duration=60):
    return send(ctx,origin,"/api/busy-blocks",{
        "title":"Private calendar entry","timezone":"UTC","start":start.isoformat(timespec="milliseconds").replace("+00:00","Z"),"end":(start+timedelta(minutes=duration)).isoformat(timespec="milliseconds").replace("+00:00","Z"),
        "repeatWeeks":1,"repeatCount":1})

def dates(form,rows,slots):
    for row,start in zip(rows.locator(".slot-input").all(),slots):
        row.locator("input[type=date]").fill(start.strftime("%Y-%m-%d"))
        row.locator("input[type=time]").fill(start.strftime("%H:%M"))

def starts_in(form,rows):
    return [(row.locator("input[type=date]").input_value(),row.locator("input[type=time]").input_value()) for row in rows.locator(".slot-input").all()]

def main_flow(browser,origin,series,size,language=None):
    lang=language or ("zh" if size[0]==834 else "en")
    zh=lang=="zh"
    tr=lambda cn,en:cn if zh else en
    c=browser.new_context(**profile(size))
    try:
        register(c,origin)
        start=(datetime.now(timezone.utc)+timedelta(days=20)).replace(hour=10,minute=0,second=0,microsecond=0)
        if series:
            # Two apparently available options overlap, leaving room for one
            # of three sessions. Total proposed times still fit structurally.
            slots=[start,start+timedelta(days=1),start+timedelta(days=1,minutes=30),start+timedelta(days=2)]
            for s in (slots[0],slots[3]):block(c,origin,s)
        else:
            slots=[start,start+timedelta(days=1)]
            for s in slots:block(c,origin,s)
        kind="series" if series else "poll";endpoint="/api/series" if series else "/api/polls";form_id="#series-create" if series else "#create"
        page=c.new_page();page.set_default_timeout(12500)
        previews=[];creates=[]
        page.on("request",lambda r:previews.append(r.post_data_json) if r.url.endswith("/api/calendar/conflicts") else creates.append(r.post_data_json) if r.url.endswith(endpoint) and r.method=="POST" else None)
        page.goto(origin+("/series/new" if series else "/new")+"?lang="+lang,wait_until="networkidle")
        form=page.locator(form_id);rows=page.locator("#series-dates" if series else "#date-rows");summary=form.locator("[data-calendar-check-status]")
        expect(summary).to_contain_text(tr("未发现冲突","No conflicts found"))
        if size[0]<=340:
            fields=rows.locator(".slot-input").first.evaluate("""row=>{
              const [date,time,remove]=[...row.querySelectorAll("input,button")].map(el=>el.getBoundingClientRect());
              return {widths:[date.width,time.width,remove.width],heights:[date.height,time.height,remove.height],
                      separate:time.top>=date.bottom,rowHeight:row.getBoundingClientRect().height};
            }""")
            assert min(fields["widths"][:2])>=170 and min(fields["heights"])>=44 and fields["widths"][2]>=44 and fields["separate"],fields
            print(kind,size,"narrow inputs:",fields,flush=True)
        title=tr("周末读书会","Weekend book club")
        form.locator("input[name=title]").fill(title)
        if series:form.locator("select[name=sessionCount]").select_option("3")
        dates(form,rows,slots)
        expect(summary).to_contain_text(tr("已查看 "+str(len(slots))+" 个时段，2 个有冲突","2 of "+str(len(slots))+" checked times"))
        if series:expect(summary).to_contain_text(tr("最多可排 1 场","Up to 1 non-overlapping session"))
        expect(rows.locator(".candidate-calendar-conflict")).to_have_count(2)
        assert all("expectedAccount" in p and len(p["expectedAccount"])==32 for p in previews)
        assert summary.evaluate("e=>e.parentElement.parentElement.scrollWidth<=e.parentElement.parentElement.clientWidth+1")
        marker=rows.locator(".candidate-calendar-conflict").first
        assert marker.evaluate("e=>{const row=e.closest('.slot-input');return [...row.querySelectorAll('input')].every(input=>input.getAttribute('aria-describedby').split(' ').includes(e.id));}")
        if os.getenv("CANDIDATE_SCREENSHOTS"):
            page.evaluate("document.activeElement?.blur()")
            summary.scroll_into_view_if_needed()
            page.screenshot(path=str(Path(os.environ["CANDIDATE_SCREENSHOTS"])/(f"{kind}-{size[0]}-{lang}-calendar.png")),animations="disabled")
            print("SUMMARY",kind,size,lang,summary.evaluate("e=>e.closest('.candidate-calendar-check').getBoundingClientRect().height"),"px",flush=True)
        snapshot=starts_in(form,rows)
        form.locator("[type=submit]").focus()
        page.keyboard.press("Enter")
        dialog=page.locator("dialog:modal");expect(dialog).to_contain_text(tr("调整候选时间？","Adjust candidate times?"))
        if series:expect(dialog).to_contain_text(tr("少于计划的 3 场","fewer than the 3 planned"))
        else:expect(dialog).to_contain_text(tr("与所有候选时段都有冲突","conflicts with every candidate"))
        assert not creates
        if size[0]<=340 or size[0]>=1024:page.keyboard.press("Escape")
        else:dialog.locator("button[value=cancel]").click()
        expect(dialog).to_have_count(0)
        expect(form).not_to_have_attribute("aria-busy","true")
        assert form.evaluate("f=>f.contains(document.activeElement)&&document.activeElement.matches('input,select,textarea,button')&&!document.activeElement.disabled")
        assert starts_in(form,rows)==snapshot and not creates
        expect(form.locator("input[name=title]")).to_have_value(title)
        # Deliberately keep the times after seeing the conflict notice.
        form.locator("[type=submit]").click();expect(dialog).to_be_visible()
        with page.expect_response(lambda r:r.url.endswith(endpoint) and r.request.method=="POST" and r.ok):
            dialog.locator("button[value=ok]").click()
        page.wait_for_url("**/s/*" if series else "**/p/*")
        event_id=page.url.rsplit("/",1)[-1].split("?")[0];base=endpoint+"/"+event_id
        data=c.request.get(origin+base).json()
        assert [s["start"] for s in data[kind]["slots"]]==[s.isoformat(timespec="milliseconds").replace("+00:00","Z") for s in slots]
        assert data[kind]["status"]=="open"
        # Even explicit creation of conflicting options cannot bypass the
        # final atomic schedule checks, regardless of participant votes.
        guest=browser.new_context()
        try:
            guest.request.get(origin+base)
            event=data[kind]
            send(guest,origin,base+"/ballot",{"name":"Alex","choices":{s["id"]:"yes" for s in event["slots"]},"responseId":None,"candidateRevision":event["candidateRevision"]},"put")
            if series:
                ids=[event["slots"][i]["id"] for i in (0,1,3)]
                final={"candidateRevision":event["candidateRevision"],"revision":c.request.get(origin+base).json()[kind]["revision"],"slotIds":ids}
            else:final={"candidateRevision":event["candidateRevision"],"slotId":event["slots"][0]["id"]}
            refusal=send(c,origin,base+"/finalize",final,status=409)
            assert refusal["code"]=="schedule_conflict",refusal
            assert c.request.get(origin+base).json()[kind]["status"]=="open"
            assert len(guest.request.get(origin+base).json()["mine"]["choices"])==len(slots)
        finally:guest.close()
        page.locator("#edit-candidates").click();editor=page.locator("dialog.candidate-editor")
        expect(editor.locator("[data-calendar-check-status]")).to_contain_text(tr("已查看 "+str(len(slots))+" 个时段，2 个有冲突","2 of "+str(len(slots))+" checked times"))
        editor.locator("#candidate-existing summary").click()
        expect(editor.locator(".candidate-calendar-conflict")).to_have_count(2)
        # Add a known-free date. Existing entries remain unmodified.
        future=start+timedelta(days=7)
        extra_conflict=not series and size[0]<=340
        if extra_conflict:block(c,origin,future)
        dates(editor,editor.locator("#candidate-new"),[future])
        n=3 if extra_conflict else 2
        expect(editor.locator("[data-calendar-check-status]")).to_contain_text(tr("已查看 "+str(len(slots)+1)+" 个时段，"+str(n)+" 个有冲突",str(n)+" of "+str(len(slots)+1)+" checked times"))
        if series:expect(editor.locator("[data-calendar-check-status]")).to_contain_text(tr("最多可排 2 场","Up to 2 non-overlapping sessions"))
        if os.getenv("CANDIDATE_SCREENSHOTS"):
            page.evaluate("document.activeElement?.blur()")
            page.screenshot(path=str(Path(os.environ["CANDIDATE_SCREENSHOTS"])/(f"{kind}-{size[0]}-{lang}-editor.png")),animations="disabled")
        editor.locator("[type=submit]").focus()
        page.keyboard.press("Enter")
        if series or extra_conflict:
            confirm=page.locator("dialog:modal").last;expect(confirm).to_contain_text(tr("调整候选时间？","Adjust candidate times?"))
            if size[0]<=340 or size[0]>=1024:page.keyboard.press("Escape")
            else:confirm.locator("button[value=cancel]").click()
            expect(editor.locator("form#candidate-editor-form")).not_to_have_attribute("aria-busy","true")
            expect(editor.locator("input[type=date]").first).to_have_value(future.strftime("%Y-%m-%d"))
            assert editor.evaluate("d=>d.contains(document.activeElement)&&document.activeElement.matches('input,select,textarea,button,summary')&&!document.activeElement.disabled")
            editor.locator("[type=submit]").click();expect(confirm).to_contain_text(tr("调整候选时间？","Adjust candidate times?"))
            confirm.locator("button[value=ok]").click()
        expect(editor).to_have_count(0)
        updated=c.request.get(origin+base).json()[kind]
        assert len(updated["slots"])==len(slots)+1 and updated["id"]==event_id
        print(kind,size,": real occupied times, exact maximum non-overlapping sessions, cancel preserves form, informed creation, owner candidate edit keeps link and dates.",flush=True)
    finally:c.close()

def isolated_reads(browser,origin,series):
    c=browser.new_context(**profile((390,844)))
    try:
        register(c,origin);start=(datetime.now(timezone.utc)+timedelta(days=30)).replace(hour=12,minute=0,second=0,microsecond=0)
        block(c,origin,start)
        page=c.new_page();page.set_default_timeout(12000);endpoint="/api/series" if series else "/api/polls"
        page.goto(origin+("/series/new" if series else "/new")+"?lang=en",wait_until="networkidle")
        form=page.locator("#series-create" if series else "#create");rows=page.locator("#series-dates" if series else "#date-rows")
        summary=form.locator("[data-calendar-check-status]");expect(summary).to_contain_text("No conflicts found")
        delayed=[];requests=[]
        def hold(route):
            requests.append(route.request.post_data_json)
            if not delayed:
                response=route.fetch();assert response.ok
                delayed.append((route,response))
            else:route.continue_()
        page.route("**/api/calendar/conflicts",hold)
        form.locator("input[name=title]").fill("Recovery test")
        old=[start+timedelta(days=i) for i in range(rows.locator(".slot-input").count())]
        dates(form,rows,old)
        expect(summary).to_contain_text("Checking")
        # Let the first batched request start and hold its real response.
        for _ in range(50):
            if delayed:break
            page.wait_for_timeout(50)
        assert len(delayed)==1
        new=[s+timedelta(days=7) for s in old]
        dates(form,rows,new)
        expect(summary).to_contain_text("No conflicts found")
        delayed[0][0].fulfill(response=delayed[0][1])
        page.wait_for_timeout(150)
        assert not rows.locator(".candidate-calendar-conflict").count()
        assert len(requests)==2,requests
        page.unroute("**/api/calendar/conflicts")
        previous=starts_in(form,rows)
        page.locator("#language-switch").click()
        expect(page.locator("html")).to_have_attribute("lang","zh-CN")
        expect(summary).to_contain_text("未发现冲突")
        assert starts_in(form,rows)==previous
        page.locator("#language-switch").click()
        expect(page.locator("html")).to_have_attribute("lang","en")
        expect(summary).to_contain_text("No conflicts found")
        # Account lookup failure is different from account mismatch. A network
        # outage of the optional calendar read does not block an invitation.
        page.route("**/api/calendar/conflicts",lambda route:route.abort())
        dates(form,rows,old)
        form.locator(".calendar-check-again").click()
        expect(summary).to_contain_text("could not be checked")
        with page.expect_response(lambda r:r.url.endswith(endpoint) and r.request.method=="POST" and r.ok):
            form.locator("[type=submit]").click()
        page.wait_for_url("**/s/*" if series else "**/p/*")
        print(("series" if series else "poll")+": inputs debounced; real stale response ignored; unavailable calendar does not block creation.",flush=True)
    finally:c.close()

def permission_and_identity(browser,origin,series):
    owner=browser.new_context();editor=browser.new_context(**profile((390,844)))
    try:
        register(owner,origin,"Owner")
        editor_login={"email":token_hex(8)+"@example.test","password":"Garden Lantern Cedar River 45"}
        send(editor,origin,"/api/auth/register",{"name":"Editor",**editor_login})
        team=send(owner,origin,"/api/workspaces",{"name":"Workshop"})["workspace"]
        invitation=send(owner,origin,"/api/workspaces/"+team["id"]+"/invites",{"role":"editor"})
        send(editor,origin,"/api/workspaces/accept",{"token":invitation["token"]})
        start=(datetime.now(timezone.utc)+timedelta(days=40)).replace(hour=10,minute=0,second=0,microsecond=0)
        draft={"title":"Workshop session","timezone":"UTC","duration":60,"workspaceId":team["id"],"slots":[(start+timedelta(days=i)).isoformat(timespec="milliseconds").replace("+00:00","Z") for i in range(4)]}
        kind="series" if series else "poll";endpoint="/api/series" if series else "/api/polls"
        if series:draft["sessionCount"]=2
        output=send(owner,origin,endpoint,draft);id=output["id"] if series else output[kind]["id"]
        page=editor.new_page();calls=[]
        page.on("request",lambda r:calls.append(r.url) if r.url.endswith("/api/calendar/conflicts") else None)
        page.goto(origin+("/s/" if series else "/p/")+id+"?lang=en",wait_until="networkidle")
        page.locator("#edit-candidates").click();modal=page.locator("dialog.candidate-editor")
        expect(modal).to_be_visible();assert not modal.locator("[data-calendar-check-status]").count()
        dates(modal,modal.locator("#candidate-new"),[start+timedelta(days=8)])
        page.wait_for_timeout(750);assert not calls
        with page.expect_response(lambda r:r.url.endswith("/candidates") and r.ok):
            modal.locator("[type=submit]").click()
        expect(modal).to_have_count(0);assert not calls
        owner_page=owner.new_page()
        owner_page.route("**/api/me",lambda route:route.abort(),times=2)
        owner_page.goto(origin+("/s/" if series else "/p/")+id+"?lang=en",wait_until="networkidle")
        # A failed identity read may leave the invitation usable as a guest,
        # but must not expose any manager controls or private data.
        ambiguous=owner_page.locator("#series-vote" if series else "#vote")
        expect(ambiguous).to_be_visible()
        assert not owner_page.locator("#edit-candidates").count()
        ambiguous.locator("input[name=name]").fill("Unverified account choices")
        ambiguous.locator("input[value=maybe]").first.check()
        check=owner_page.locator("#check-invitation-account")
        expect(check).to_be_visible();check.click()
        expect(owner_page.locator("#toast")).to_contain_text("Could not check your account")
        assert not owner_page.locator("#edit-candidates").count()
        expect(ambiguous.locator("input[name=name]")).to_have_value("Unverified account choices")
        check.click()
        expect(owner_page.locator("#edit-candidates")).to_be_visible()
        owner_page.locator("#edit-candidates").click()
        owner_modal=owner_page.locator("dialog.candidate-editor")
        expect(owner_modal.locator("[data-calendar-check-status]")).to_contain_text("No conflicts found")
        owner_modal.locator("#candidate-cancel").click();expect(owner_modal).to_have_count(0)
        # The recovered account must also bind subsequent participant drafts
        # to the right identity, not to an earlier unknown account.
        owner_page.locator("[data-mode=vote]" if series else "[data-tab=vote]").click()
        own_vote=owner_page.locator("#series-vote" if series else "#vote")
        expect(own_vote.locator("progress")).to_have_attribute("value","0")
        assert own_vote.locator("input[name=name]").input_value()!="Unverified account choices"
        expect(owner_page.locator("#response-changed-notice")).to_contain_text("not retained")
        own_vote.locator("input[name=name]").fill("Organizer unfinished response")
        own_vote.locator("input[value=maybe]").first.check()
        owner_page.locator("#head .brand").click()
        expect(owner_page.locator(".suite-hero")).to_be_visible()
        owner_page.go_back()
        expect(own_vote.locator("input[name=name]")).to_have_value("Organizer unfinished response")
        expect(own_vote.locator("progress")).to_have_attribute("value","1")
        owner_page.locator("[data-mode=manage]" if series else "[data-tab=results]").click()
        owner_page.locator("#edit-candidates").click()
        expect(owner_modal.locator("[data-calendar-check-status]")).to_contain_text("No conflicts found")
        future=start+timedelta(days=9)
        dates(owner_modal,owner_modal.locator("#candidate-new"),[future])
        owner_page.route("**/api/calendar/conflicts",lambda route:route.abort())
        send(owner,origin,"/api/auth/logout",{})
        send(owner,origin,"/api/auth/login",editor_login)
        access=owner.request.get(origin+endpoint+"/"+id).json()
        assert access["isOwner"] and not access["canMove"]
        previous=access[kind]["slots"]
        with owner_page.expect_response(lambda r:r.url.endswith("/candidates") and r.status==409) as rejected:
            owner_modal.locator("[type=submit]").click()
        assert rejected.value.json()["code"]=="account_context_changed"
        expect(owner_modal).to_have_count(0)
        # The new account has its own edit permissions, not the old owner's draft.
        expect(owner_page.locator("#edit-candidates")).to_be_visible()
        owner_page.locator("#edit-candidates").click();expect(owner_modal).to_be_visible()
        assert future.strftime("%Y-%m-%d") not in owner_modal.locator("input[type=date]").evaluate_all("es=>es.map(e=>e.value)")
        owner_modal.locator("#candidate-cancel").click()
        assert owner.request.get(origin+endpoint+"/"+id).json()[kind]["slots"]==previous
        owner_page.close()
        # A different account takes over this browser's session while a draft
        # is open. Never show their calendar or save the old draft under them.
        page.goto(origin+("/series/new" if series else "/new")+"?lang=en",wait_until="networkidle")
        form=page.locator("#series-create" if series else "#create")
        summary=form.locator("[data-calendar-check-status]");expect(summary).to_contain_text("No conflicts found")
        form.locator("input[name=title]").fill("Previous account draft")
        send(editor,origin,"/api/auth/logout",{})
        register(editor,origin,"Another user")
        cstart=start+timedelta(days=10);block(editor,origin,cstart)
        with page.expect_response(lambda r:r.url.endswith("/api/calendar/conflicts") and r.status==409) as changed:
            form.locator("input[type=date]").first.fill(cstart.strftime("%Y-%m-%d"))
        assert changed.value.json()["code"]=="account_context_changed"
        expect(form.locator("input[name=title]")).to_have_value("")
        assert "Previous account draft" not in page.locator("#main").inner_text()
        assert not any(x["title"]=="Previous account draft" for x in editor.request.get(origin+endpoint).json()["series" if series else "polls"])
        # Simulate a new account change with the optional calendar unavailable:
        # the actual guarded create must refuse even without a preview.
        form.locator("input[name=title]").fill("Another unsent account draft")
        page.route("**/api/calendar/conflicts",lambda route:route.abort())
        send(editor,origin,"/api/auth/logout",{})
        register(editor,origin,"Third user")
        writes=[];page.on("request",lambda r:writes.append(r.url) if r.url.endswith(endpoint) and r.method=="POST" else None)
        with page.expect_response(lambda r:r.url.endswith(endpoint) and r.request.method=="POST" and r.status==409) as refused:
            form.locator("[type=submit]").click()
        assert refused.value.json()["code"]=="account_context_changed"
        expect(form.locator("input[name=title]")).to_have_value("")
        assert "Another unsent account draft" not in page.locator("#main").inner_text()
        assert len(writes)==1
        assert not any(x["title"]=="Another unsent account draft" for x in editor.request.get(origin+endpoint).json()["series" if series else "polls"])
        print(kind+": delegated editor never queries calendar; changed account cannot read another calendar or write a stale create/edit form, even with preview offline.",flush=True)
    finally:owner.close();editor.close()

def optional_module_failure(browser,origin,series):
    c=browser.new_context(**profile((390,844)))
    try:
        register(c,origin)
        page=c.new_page();endpoint="/api/series" if series else "/api/polls"
        failed=[]
        def abort_module(route):
            failed.append(route.request.url);route.abort()
        page.route("**/calendar-candidate-check.js*",abort_module,times=1)
        page.goto(origin+("/series/new" if series else "/new")+"?lang=en",wait_until="networkidle")
        form=page.locator("#series-create" if series else "#create")
        summary=form.locator("[data-calendar-check-status]")
        expect(summary).to_contain_text("could not be checked")
        assert len(failed)==1
        form.locator("input[name=title]").fill("Weekend book club")
        with page.expect_response(lambda r:r.url.endswith(endpoint) and r.request.method=="POST" and r.ok):
            form.locator("[type=submit]").click()
        page.wait_for_url("**/s/*" if series else "**/p/*")
        # The next optional mount retries the module and recovers normally.
        page.locator("#edit-candidates").click();editor=page.locator("dialog.candidate-editor")
        expect(editor.locator("[data-calendar-check-status]")).to_contain_text("No conflicts found")
        editor.locator("#candidate-cancel").click();expect(editor).to_have_count(0)
        # A fresh document can encounter an independent module failure. It
        # still opens the privileged editor and performs the guarded save.
        url=page.url
        page.goto(url,wait_until="networkidle")
        page.route("**/calendar-candidate-check.js*",abort_module,times=1)
        page.locator("#edit-candidates").click();expect(editor).to_be_visible()
        expect(editor.locator("[data-calendar-check-status]")).to_contain_text("could not be checked")
        assert len(failed)==2
        future=(datetime.now(timezone.utc)+timedelta(days=25)).replace(hour=18,minute=0,second=0,microsecond=0)
        dates(editor,editor.locator("#candidate-new"),[future])
        with page.expect_response(lambda r:r.url.endswith("/candidates") and r.ok):
            editor.locator("[type=submit]").click()
        expect(editor).to_have_count(0)
        page.locator("#edit-candidates").click()
        expect(editor.locator("[data-calendar-check-status]")).to_contain_text("No conflicts found")
        editor.locator("#candidate-cancel").click()
        # Explicit in-form Retry resumes the feature without a page reload or
        # erasing the user's in-progress candidate input.
        page.route("**/calendar-candidate-check.js*",abort_module,times=1)
        page.goto(origin+("/series/new" if series else "/new")+"?lang=en",wait_until="networkidle")
        form=page.locator("#series-create" if series else "#create")
        summary=form.locator("[data-calendar-check-status]")
        expect(summary).to_contain_text("could not be checked")
        form.locator("input[name=title]").fill("Sunday book club")
        rows=form.locator("#series-dates" if series else "#date-rows")
        dates(form,rows,[future+timedelta(days=1)])
        original=starts_in(form,rows)
        retry=form.locator(".calendar-check-again")
        retry.focus();page.keyboard.press("Enter")
        expect(summary).to_contain_text("No conflicts found")
        expect(retry).to_be_focused()
        # Rechecking a loaded module should likewise keep the keyboard user's
        # place. If input focus moves during the read, it must not be stolen.
        retry.focus();page.keyboard.press("Enter")
        expect(summary).to_contain_text("No conflicts found")
        expect(retry).to_be_focused()
        held=[]
        page.route("**/api/calendar/conflicts",lambda route:held.append(route),times=1)
        retry.focus();page.keyboard.press("Enter")
        expect(summary).to_contain_text("Checking")
        for _ in range(50):
            if held:break
            page.wait_for_timeout(50)
        assert len(held)==1
        title=form.locator("input[name=title]");title.focus()
        held[0].continue_()
        expect(summary).to_contain_text("No conflicts found")
        expect(title).to_be_focused()
        expect(form.locator("input[name=title]")).to_have_value("Sunday book club")
        assert starts_in(form,rows)==original
        assert len(failed)==3
        print(("series" if series else "poll")+": missing optional script cannot stop creation or editing; in-form retry restores calendar check without losing the draft.",flush=True)
    finally:c.close()

if __name__=="__main__":
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=service["CHROME"])
        for size in [(320,800),(390,844),(834,1194),(1440,900)]:
            with service["application"]() as origin:
                for series in (False,True):main_flow(browser,origin,series,size)
        with service["application"]() as origin:
            for series in (False,True):
                isolated_reads(browser,origin,series)
                permission_and_identity(browser,origin,series)
        with service["application"]() as origin:
            for series in (False,True):optional_module_failure(browser,origin,series)
        browser.close()
