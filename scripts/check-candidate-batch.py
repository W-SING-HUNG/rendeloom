"""Exercise bulk candidate selection, compact review and published edits."""
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from secrets import token_hex
import os,runpy
from playwright.sync_api import sync_playwright,expect
service=runpy.run_path(str(Path(__file__).with_name("check-account-entry.py")))

def profile(size,lang="en"):
    w,h=size
    return dict(viewport={"width":w,"height":h},has_touch=w<1024,is_mobile=w<700,locale="zh-CN" if lang=="zh" else "en-US",timezone_id="UTC",reduced_motion="reduce")

def send(ctx,origin,path,data,method="post",status=None):
    r=getattr(ctx.request,method)(origin+path,headers={"Origin":origin},data=data)
    assert r.ok if status is None else r.status==status,(path,r.status,r.text())
    return r.json()

def register(ctx,origin):
    return send(ctx,origin,"/api/auth/register",{"name":"Reader","email":token_hex(8)+"@example.test","password":"Garden Cedar River Lantern 45"})

def next_month():
    today=date.today()
    return (today.replace(day=28)+timedelta(days=4)).replace(day=1)

def iso(day,time):
    return day+"T"+time+":00.000Z"

def rows_value(rows):
    return [(row.locator("input[type=date]").input_value(),row.locator("input[type=time]").input_value()) for row in rows.locator(".slot-input").all()]

def choose_date(dialog,day):
    btn=dialog.locator('[data-batch-date="'+day+'"]')
    clicks=0
    while not btn.count():
        current=dialog.locator("[data-batch-date]").first.get_attribute("data-batch-date")[:7]
        nav=dialog.locator("#batch-next" if day[:7]>current else "#batch-prev")
        assert nav.is_enabled(),(day,current)
        nav.click();clicks+=1;assert clicks<24,(day,current)
    btn.click();return clicks+1

def choose(dialog,dates,times):
    operations=0
    for day in dates:operations+=choose_date(dialog,day)
    dialog.locator("#batch-time-rows input").first.fill(times[0]);operations+=1
    for time in times[1:]:
        dialog.locator("#batch-add-time").click();operations+=1
        dialog.locator("#batch-time-rows input").last.fill(time);operations+=1
    return operations

def main_flow(browser,origin,series,size):
    lang="zh" if size[0]==834 else "en"
    tr=lambda zh,en:zh if lang=="zh" else en
    ctx=browser.new_context(**profile(size,lang))
    try:
        register(ctx,origin)
        start=next_month()+timedelta(days=3)
        dates=[(start+timedelta(days=2*n)).isoformat() for n in range(9)]
        times=["10:00","15:30"]
        expected=[(d,t) for d in dates for t in times]
        send(ctx,origin,"/api/busy-blocks",{"title":"Private appointment","timezone":"UTC","start":iso(dates[0],times[1]),"end":iso(dates[0],"16:30"),"repeatWeeks":1,"repeatCount":1})
        kind="series" if series else "poll";endpoint="/api/series" if series else "/api/polls"
        page=ctx.new_page();page.set_default_timeout(12000)
        errors=[];page.on("pageerror",lambda error:errors.append(str(error)))
        requests=[];writes=[]
        page.on("request",lambda r:requests.append(r.post_data_json) if r.url.endswith("/api/calendar/conflicts") else writes.append(r.post_data_json) if r.url.endswith(endpoint) and r.method=="POST" else None)
        page.goto(origin+("/series/new" if series else "/new")+"?lang="+lang,wait_until="networkidle")
        form=page.locator("#series-create" if series else "#create");rows=form.locator("#series-dates" if series else "#date-rows")
        summary=form.locator("[data-calendar-check-status]")
        expect(summary).to_contain_text(tr("未发现冲突","No conflicts found"))
        form.locator("input[name=title]").fill(tr("周末读书会","Weekend book club"))
        before=rows_value(rows);base_requests=len(requests)
        assert len(before)==(4 if series else 2)
        batch=form.locator(".candidate-batch-trigger");batch.click();operations=1
        dialog=page.locator(".candidate-batch-dialog");expect(dialog).to_be_visible()
        expect(dialog.locator("#batch-mode")).to_have_value("replace")
        operations+=choose(dialog,dates,times)
        expect(dialog.locator("#batch-plan-summary")).to_contain_text(tr("共 18 项","18 total"))
        expect(dialog.locator("#batch-apply")).to_contain_text(tr("替换 "+str(len(before))+" 项为 18 项","Replace "+str(len(before))+" with 18 times"))
        assert len(requests)==base_requests and not writes
        assert dialog.evaluate("""d=>{const r=d.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&d.scrollWidth<=d.clientWidth+1;}""")
        cell=dialog.locator("[data-batch-date]:not([disabled])").first
        measured=cell.evaluate("e=>({width:e.getBoundingClientRect().width,height:e.getBoundingClientRect().height})")
        assert measured["width"]>=24 and measured["height"]>=44,measured
        if os.getenv("BATCH_SCREENSHOTS"):
            page.evaluate("document.activeElement?.blur()")
            page.screenshot(path=str(Path(os.environ["BATCH_SCREENSHOTS"])/(f"{kind}-{size[0]}-{lang}-batch.png")),animations="disabled")
        dialog.locator("#batch-apply").click();operations+=1
        expect(dialog).to_have_count(0)
        compact=form.locator(".candidate-compact");expect(compact.locator(".candidate-compact-days")).to_be_visible()
        expect(compact.locator(".candidate-list-toggle")).to_be_focused()
        assert operations<=18,operations
        assert rows_value(rows)==expected
        height=compact.evaluate("e=>e.getBoundingClientRect().height")
        if size[0]==390:assert height<=520,height
        assert rows.evaluate("e=>e.hidden")
        # All actual raw rows are still in the original native FormData.
        assert form.evaluate("f=>new FormData(f).getAll('date').length")==18
        expect(summary).to_contain_text(tr("1 个有冲突","1 of 18 checked times"))
        assert len(requests)==base_requests+1,(base_requests,len(requests))
        expect(compact.locator(".candidate-compact-times small")).to_have_count(1)
        if os.getenv("BATCH_SCREENSHOTS"):
            compact.scroll_into_view_if_needed()
            page.evaluate("document.activeElement?.blur()")
            page.screenshot(path=str(Path(os.environ["BATCH_SCREENSHOTS"])/(f"{kind}-{size[0]}-{lang}-compact.png")),animations="disabled")
        # Undo is local, exactly restores the default suggestions and prior
        # presentation, and cannot mutate any saved event.
        form.locator(".candidate-batch-feedback button").click()
        assert rows_value(rows)==before and not rows.evaluate("e=>e.hidden")
        expect(form.locator(".candidate-batch-feedback")).not_to_be_visible()
        batch.click();expect(dialog.locator("#batch-mode")).to_have_value("replace")
        choose(dialog,dates,times);dialog.locator("#batch-apply").click()
        expect(dialog).to_have_count(0)
        expect(compact.locator(".candidate-compact-days")).to_be_visible()
        expect(summary).to_contain_text(tr("1 个有冲突","1 of 18 checked times"))
        # Clicking the conflicted day reveals the genuine, conflicting row
        # and focuses that exact candidate (the second time on that day).
        compact.locator(".candidate-compact-day").filter(has=page.locator("small")).click()
        expect(rows).to_be_visible()
        conflict=rows.locator(".slot-input").nth(1)
        expect(conflict.locator("input[type=date]")).to_be_focused()
        expect(conflict.locator(".candidate-calendar-conflict")).to_be_visible()
        compact.locator(".candidate-list-toggle").click();expect(compact.locator(".candidate-compact-days")).to_be_visible()
        # A native invalid event on a hidden required input expands the rows
        # before browser focus. This also protects restored incomplete inputs.
        page.evaluate("()=>{document.querySelectorAll('.compose input[type=time][name=time]')[4].value='';}")
        form.locator("[type=submit]").click()
        expect(rows).to_be_visible()
        expect(rows.locator(".slot-input").nth(4).locator("input[type=time]")).to_be_focused()
        assert not writes
        rows.locator(".slot-input").nth(4).locator("input[type=time]").fill(times[0])
        expect(form.locator(".candidate-batch-feedback")).not_to_be_visible()
        compact.locator(".candidate-list-toggle").click();expect(compact.locator(".candidate-compact-days")).to_be_visible()
        # Locale changes and browser Back preserve every raw time and review
        # mode; switching presentation never duplicates the native fields.
        page.locator("#language-switch").click()
        expect(page.locator("html")).to_have_attribute("lang","en" if lang=="zh" else "zh-CN")
        expect(compact.locator(".candidate-compact-days")).to_be_visible()
        assert rows_value(rows)==expected
        page.locator("#head .brand").click();expect(page.locator(".suite-hero")).to_be_visible()
        page.go_back();expect(compact.locator(".candidate-compact-days")).to_be_visible()
        assert rows_value(rows)==expected
        with page.expect_response(lambda r:r.url.endswith(endpoint) and r.request.method=="POST" and r.ok):
            form.locator("[type=submit]").click()
        page.wait_for_url("**/s/*" if series else "**/p/*")
        id=page.url.rsplit("/",1)[-1].split("?")[0]
        result=ctx.request.get(origin+endpoint+"/"+id).json()[kind]
        assert [slot["start"] for slot in result["slots"]]==[iso(d,t) for d,t in expected]
        assert len(writes)==1 and not errors,errors
        print(kind,size,lang,": 18 genuine saved times, "+str(operations)+" logical actions, "+str(round(height,1))+"px compact list; conflict reveal, undo, invalid focus, language/history passed.",flush=True)
    finally:ctx.close()

def manual_and_calendar(browser,origin,series):
    ctx=browser.new_context(**profile((390,844)))
    try:
        register(ctx,origin)
        page=ctx.new_page();page.goto(origin+("/series/new" if series else "/new")+"?lang=en",wait_until="networkidle")
        form=page.locator("#series-create" if series else "#create");rows=form.locator("#series-dates" if series else "#date-rows")
        first=(next_month()+timedelta(days=4)).isoformat()
        rows.locator(".slot-input").first.locator("input[type=date]").fill(first)
        rows.locator(".slot-input").first.locator("input[type=time]").fill("10:25")
        # Leave an incomplete optional deadline. Batch editing must still work
        # and must not clear the existing deadline date.
        deadline=form.locator("input[name=deadlineDate]")
        deadline.locator("xpath=ancestor::details/summary").click()
        deadline.fill(first)
        before=rows_value(rows)
        batch=form.locator(".candidate-batch-trigger");batch.click();dialog=page.locator(".candidate-batch-dialog")
        expect(dialog.locator("#batch-mode")).to_have_value("append")
        choose(dialog,[first,(date.fromisoformat(first)+timedelta(days=1)).isoformat()],["10:25"])
        expect(dialog.locator("#batch-plan-summary")).to_contain_text("1 already present")
        expect(dialog.locator("#batch-apply")).to_have_text("Add 1 time")
        dialog.locator("#batch-apply").click();expect(dialog).to_have_count(0)
        assert rows_value(rows)[:len(before)]==before and rows.locator(".slot-input").count()==len(before)+1
        expect(deadline).to_have_value(first)
        form.locator(".candidate-batch-feedback button").click();assert rows_value(rows)==before
        # A new manual edit invalidates undo; partial inputs survive append.
        rows.locator(".slot-input").last.locator("input[type=time]").fill("")
        before=rows_value(rows)
        batch.click();expect(dialog.locator("#batch-mode")).to_have_value("append")
        second=(date.fromisoformat(first)+timedelta(days=7)).isoformat()
        choose(dialog,[second],["10:47"])
        dialog.locator("#batch-apply").click();expect(dialog).to_have_count(0)
        assert rows_value(rows)[:len(before)]==before
        rows.locator(".slot-input").last.locator("input[type=time]").fill("11:47")
        expect(form.locator(".candidate-batch-feedback")).not_to_be_visible()
        # Explicit replace, not default, when the user has edited rows.
        batch.click();expect(dialog.locator("#batch-mode")).to_have_value("append")
        dialog.locator("#batch-mode").select_option("replace")
        count=3 if series else 2
        selected=[(date.fromisoformat(second)+timedelta(days=i*2)).isoformat() for i in range(count)]
        choose(dialog,selected[:1],["10:47"])
        expect(dialog.locator("#batch-problem")).to_contain_text("Keep at least "+str(count))
        assert dialog.locator("#batch-apply").is_disabled()
        for day in selected[1:]:choose_date(dialog,day)
        expect(dialog.locator("#batch-apply")).to_contain_text("Replace")
        dialog.locator("#batch-apply").click();expect(dialog).to_have_count(0)
        assert rows_value(rows)==[(d,"10:47") for d in selected]
        # Cap is visible and never truncates the selected dates/times.
        batch.click();dialog.locator("#batch-mode").select_option("replace")
        max_count=18 if series else 32
        too_many=max_count//2+1
        ds=[(next_month()+timedelta(days=i)).isoformat() for i in range(too_many)]
        choose(dialog,ds,["10:00","11:00"])
        expect(dialog.locator("#batch-problem")).to_contain_text("At most "+str(max_count))
        assert dialog.locator("#batch-apply").is_disabled()
        dialog.locator("#batch-cancel").click();expect(dialog).to_have_count(0)
        assert rows_value(rows)==[(d,"10:47") for d in selected]
        expect(batch).to_be_focused()
        print(("series" if series else "poll")+": duplicate count, manual append/explicit replace, incomplete fields/deadline, limit, undo and cancellation preserve exact choices.",flush=True)
    finally:ctx.close()

def keyboard_and_dst(browser,origin):
    ctx=browser.new_context(**profile((320,800)))
    try:
        register(ctx,origin)
        page=ctx.new_page();page.goto(origin+"/new?lang=en",wait_until="networkidle")
        form=page.locator("#create");rows=form.locator("#date-rows");before=rows_value(rows)
        batch=form.locator(".candidate-batch-trigger");batch.focus();page.keyboard.press("Enter")
        dialog=page.locator(".candidate-batch-dialog");expect(dialog).to_be_visible()
        initial=page.evaluate("document.activeElement.dataset.batchDate")
        assert initial
        page.keyboard.press("ArrowRight")
        second=page.evaluate("document.activeElement.dataset.batchDate");assert second!=initial
        assert not dialog.locator("[aria-pressed=true][data-batch-date]").count()
        page.keyboard.press("Space");expect(dialog.locator('[data-batch-date="'+second+'"]')).to_have_attribute("aria-pressed","true")
        page.keyboard.press("PageDown")
        third=page.evaluate("document.activeElement.dataset.batchDate");assert third[:7]!=second[:7]
        page.keyboard.press("Enter")
        expect(dialog.locator("#batch-selected summary small")).to_have_text("2")
        page.keyboard.press("Escape");expect(dialog).to_have_count(0)
        expect(batch).to_be_focused();assert rows_value(rows)==before
        # The date selection must use the chosen wall time. A nonexistent
        # spring-forward slot and an ambiguous fall-back slot both fail.
        form.locator("select[name=timezone]").select_option("America/New_York")
        year=datetime.now(timezone.utc).year+1
        march=date(year,3,1);spring=march+timedelta(days=(6-march.weekday())%7+7)
        nov=date(year,11,1);fall=nov+timedelta(days=(6-nov.weekday())%7)
        for day,time,message in [(spring,"02:30","does not exist"),(fall,"01:30","occurs twice")]:
            batch.click();expect(dialog).to_be_visible()
            dialog.locator("#batch-month").click();dialog.locator("#batch-jump-date").fill(day.isoformat());dialog.locator("#batch-jump-go").click()
            dialog.locator('[data-batch-date="'+day.isoformat()+'"]').click()
            dialog.locator("#batch-time-rows input").first.fill(time)
            expect(dialog.locator("#batch-problem")).to_contain_text(message)
            assert dialog.locator("#batch-apply").is_disabled()
            page.keyboard.press("Escape");expect(dialog).to_have_count(0)
            assert rows_value(rows)==before
        print("320 keyboard: roving focus independent of selected dates, preserves selections across months; DST nonexistent/ambiguous blocked without modifying the form.",flush=True)
    finally:ctx.close()

def published_edit(browser,origin,series):
    owner=browser.new_context(**profile((390,844)));guest=browser.new_context()
    try:
        register(owner,origin)
        first=next_month()+timedelta(days=4)
        dates=[(first+timedelta(days=i)).isoformat() for i in range(4)]
        endpoint="/api/series" if series else "/api/polls";kind="series" if series else "poll"
        data={"title":"Weekend book club","timezone":"UTC","duration":60,"slots":[iso(d,"10:00") for d in dates]}
        if series:data["sessionCount"]=3
        created=send(owner,origin,endpoint,data);id=created["id"] if series else created["poll"]["id"]
        base=endpoint+"/"+id;event=owner.request.get(origin+base).json()[kind];old_slots=event["slots"]
        guest.request.get(origin+base)
        send(guest,origin,base+"/ballot",{"name":"Reader","choices":{slot["id"]:"yes" for slot in old_slots},"responseId":None,"candidateRevision":event["candidateRevision"]},"put")
        old=guest.request.get(origin+base).json()["mine"]
        page=owner.new_page();page.goto(origin+("/s/" if series else "/p/")+id+"?lang=en",wait_until="networkidle")
        page.locator("#edit-candidates").click();editor=page.locator("dialog.candidate-editor");expect(editor).to_be_visible()
        editor.locator("#candidate-existing summary").click()
        editor.locator("#candidate-existing-items input").first.check()
        batch=editor.locator(".candidate-batch-trigger");batch.click();dialog=page.locator(".candidate-batch-dialog")
        assert not dialog.locator("#batch-mode").count()
        newday=(first+timedelta(days=12)).isoformat()
        choose(dialog,[dates[0],newday],["10:00"])
        expect(dialog.locator("#batch-apply")).to_have_text("Add 2 times")
        dialog.locator("#batch-apply").click();expect(dialog).to_have_count(0)
        newrows=editor.locator("#candidate-new")
        assert rows_value(newrows)==[(dates[0],"10:00"),(newday,"10:00")]
        # Undo restores the blank draft only, not the explicit withdrawal.
        editor.locator(".candidate-batch-feedback button").click()
        assert rows_value(newrows)==[("","")]
        assert editor.locator("#candidate-existing-items input").first.is_checked()
        partial=(first+timedelta(days=15)).isoformat()
        newrows.locator("input[type=date]").first.fill(partial)
        batch.click();choose(dialog,[dates[0],newday],["10:00"])
        dialog.locator("#batch-apply").click();expect(dialog).to_have_count(0)
        assert rows_value(newrows)==[(partial,""),(dates[0],"10:00"),(newday,"10:00")]
        editor.locator(".candidate-batch-feedback button").click()
        assert rows_value(newrows)==[(partial,"")]
        newrows.locator("input[type=date]").first.fill("")
        batch.click();choose(dialog,[dates[0],newday],["10:00"])
        dialog.locator("#batch-apply").click();expect(dialog).to_have_count(0)
        editor.locator("[type=submit]").click()
        confirm=page.locator("dialog:modal").last;expect(confirm).to_contain_text("Withdraw candidate times?")
        with page.expect_response(lambda r:r.url.endswith("/candidates") and r.ok):
            confirm.locator("button[value=ok]").click()
        expect(editor).to_have_count(0)
        result=owner.request.get(origin+base).json()[kind];newslots=result["slots"]
        oldid=old_slots[0]["id"]
        assert not any(s["id"]==oldid for s in newslots)
        assert oldid in {s["id"] for s in result["withdrawnSlots"]}
        assert {s["id"] for s in old_slots[1:]}<={s["id"] for s in newslots}
        assert len(newslots)==5
        now=guest.request.get(origin+base).json()
        assert now["mine"]["id"]==old["id"]
        assert all(now["mine"]["choices"][s["id"]]=="yes" for s in old_slots[1:])
        fresh=next(s for s in newslots if s["start"]==old_slots[0]["start"])
        assert fresh["id"] not in now["mine"]["choices"],now
        print(kind+": published bulk addition only; explicit withdrawal, re-added new identity, original guest choices and invitation retained.",flush=True)
    finally:owner.close();guest.close()

def full_published(browser,origin,series):
    ctx=browser.new_context(**profile((390,844)))
    try:
        register(ctx,origin);maximum=18 if series else 32
        first=next_month()+timedelta(days=3)
        days=[(first+timedelta(days=i)).isoformat() for i in range(maximum)]
        endpoint="/api/series" if series else "/api/polls";kind="series" if series else "poll"
        payload={"title":"Reading sessions","timezone":"UTC","duration":30,"slots":[iso(d,"10:00") for d in days]}
        if series:payload["sessionCount"]=2
        created=send(ctx,origin,endpoint,payload);id=created["id"] if series else created["poll"]["id"]
        base=endpoint+"/"+id
        page=ctx.new_page();page.goto(origin+("/s/" if series else "/p/")+id+"?lang=en",wait_until="networkidle")
        page.locator("#edit-candidates").click();ed=page.locator("dialog.candidate-editor")
        expect(ed).to_be_visible();batch=ed.locator(".candidate-batch-trigger");rows=ed.locator("#candidate-new")
        newday=(first+timedelta(days=maximum+5)).isoformat()
        batch.click();dialog=page.locator(".candidate-batch-dialog")
        choose(dialog,[newday],["10:25"])
        expect(dialog.locator("#batch-problem")).to_contain_text("Keep at most "+str(maximum))
        assert dialog.locator("#batch-apply").is_disabled()
        dialog.locator("#batch-cancel").click()
        assert rows_value(rows)==[("","")]
        ed.locator("#candidate-existing summary").click()
        withdraw=ed.locator("#candidate-existing-items input")
        withdraw.first.check()
        # A partial new row occupies capacity even though it is not yet a
        # valid instant; a completely blank template does not.
        pending=(first+timedelta(days=maximum+6)).isoformat()
        rows.locator("input[type=date]").first.fill(pending)
        batch.click();choose(dialog,[newday],["10:25"])
        expect(dialog.locator("#batch-problem")).to_contain_text("Keep at most "+str(maximum))
        assert dialog.locator("#batch-apply").is_disabled()
        dialog.locator("#batch-cancel").click();assert rows_value(rows)==[(pending,"")]
        rows.locator("input[type=date]").first.fill("")
        batch.click();choose(dialog,[newday],["10:25"])
        expect(dialog.locator("#batch-apply")).to_have_text("Add 1 time")
        dialog.locator("#batch-apply").click();expect(dialog).to_have_count(0)
        assert rows_value(rows)==[(newday,"10:25")]
        expect(ed.locator(".candidate-batch-feedback")).to_be_visible()
        withdraw.first.uncheck();withdraw.nth(1).check()
        expect(ed.locator(".candidate-batch-feedback")).not_to_be_visible()
        assert rows_value(rows)==[(newday,"10:25")]
        ed.locator("[type=submit]").click();confirm=page.locator("dialog:modal").last
        expect(confirm).to_contain_text("Withdraw candidate times?")
        confirm.locator("button[value=ok]").click();expect(ed).to_have_count(0)
        event=ctx.request.get(origin+base).json()[kind]
        assert len(event["slots"])==maximum
        assert iso(newday,"10:25") in [slot["start"] for slot in event["slots"]]
        assert iso(days[0],"10:00") in [slot["start"] for slot in event["slots"]]
        assert iso(days[1],"10:00") not in [slot["start"] for slot in event["slots"]]
        print(kind+": actual maximum retained; partial row counts, blank placeholder does not; changing withdrawals invalidates Undo without changing new times.",flush=True)
    finally:ctx.close()

def jump_to(dialog,day):
    dialog.locator("#batch-month").click()
    dialog.locator("#batch-jump-date").fill(day)
    dialog.locator("#batch-jump-go").click()

def cross_year_and_custom_error(browser,origin):
    ctx=browser.new_context(**profile((390,844)))
    try:
        register(ctx,origin);page=ctx.new_page();page.goto(origin+"/new?lang=en",wait_until="networkidle")
        form=page.locator("#create");rows=form.locator("#date-rows")
        first=next_month()+timedelta(days=3)
        ds=[(first+timedelta(days=i*2)).isoformat() for i in range(4)]
        following=[d.replace(d[:4],str(int(d[:4])+1),1) for d in ds]
        form.locator("input[name=title]").fill("Reading across seasons")
        form.locator(".candidate-batch-trigger").click();dialog=page.locator(".candidate-batch-dialog")
        jump_to(dialog,ds[0])
        for d in ds:choose_date(dialog,d)
        jump_to(dialog,following[0])
        for d in following:choose_date(dialog,d)
        dialog.locator("#batch-time-rows input").first.fill("10:25")
        dialog.locator("#batch-apply").click();expect(dialog).to_have_count(0)
        compact=form.locator(".candidate-compact")
        expect(compact.locator(".candidate-compact-days")).to_be_visible()
        assert compact.locator(".candidate-compact-year").all_inner_texts()==[ds[0][:4],following[0][:4]]
        assert rows_value(rows)==[(d,"10:25") for d in ds+following]
        form.locator("[type=submit]").click();page.wait_for_url("**/p/*")
        # Bulk generation in UTC is valid. Reinterpreting those wall times
        # in New York creates one DST gap, which the normal form validator
        # must reveal and focus even when the row is in compact review.
        page.goto(origin+"/new?lang=en",wait_until="networkidle")
        form=page.locator("#create");rows=form.locator("#date-rows")
        form.locator("input[name=title]").fill("Morning reading")
        year=datetime.now(timezone.utc).year+1
        march=date(year,3,1);spring=march+timedelta(days=(6-march.weekday())%7+7)
        ds=[(spring+timedelta(days=i-3)).isoformat() for i in range(8)]
        form.locator(".candidate-batch-trigger").click();dialog=page.locator(".candidate-batch-dialog")
        jump_to(dialog,ds[0]);choose(dialog,ds,["02:30"])
        dialog.locator("#batch-apply").click();expect(dialog).to_have_count(0)
        expect(form.locator(".candidate-compact-days")).to_be_visible()
        form.locator("select[name=timezone]").select_option("America/New_York")
        form.locator("[type=submit]").click()
        expect(rows).to_be_visible()
        bad=rows.locator(".slot-input").nth(3)
        expect(bad.locator("input[type=time]")).to_be_focused()
        expect(bad.locator(".slot-issue")).to_contain_text("does not exist")
        bad.locator("input[type=time]").fill("03:30")
        expect(bad.locator(".slot-issue")).to_have_count(0)
        with page.expect_response(lambda r:r.url.endswith("/api/polls") and r.request.method=="POST" and r.ok):
            form.locator("[type=submit]").click()
        page.wait_for_url("**/p/*")
        print("Cross-year identical day/month labels have visible separate years; real compact DST error expands to precise time input and corrected event saves.",flush=True)
    finally:ctx.close()

def module_failure_and_route(browser,origin):
    ctx=browser.new_context(**profile((390,844)))
    try:
        register(ctx,origin);page=ctx.new_page()
        page.route("**/candidate-batch.js*",lambda route:route.abort(),times=1)
        page.goto(origin+"/new?lang=en",wait_until="networkidle")
        form=page.locator("#create");rows=form.locator("#date-rows")
        form.locator("input[name=title]").fill("Sunday book club")
        before=rows_value(rows);batch=form.locator(".candidate-batch-trigger")
        batch.focus();page.keyboard.press("Enter")
        expect(page.locator("#toast")).to_contain_text("Could not open multiple dates")
        expect(batch).to_be_focused()
        assert rows_value(rows)==before
        # The next attempt retries the module without reloading this form.
        page.keyboard.press("Enter");dialog=page.locator(".candidate-batch-dialog");expect(dialog).to_be_visible()
        page.keyboard.press("Escape");expect(dialog).to_have_count(0);expect(batch).to_be_focused()
        form.locator("[type=submit]").click();page.wait_for_url("**/p/*")
        id=page.url.rsplit("/",1)[-1].split("?")[0];base="/api/polls/"+id
        original=ctx.request.get(origin+base).json()["poll"]["slots"]
        # A new history entry can display a fresh editing modal. Browser
        # Back while a nested batch picker is open closes both, without a write.
        page.locator("#edit-candidates").click();editor=page.locator("dialog.candidate-editor")
        editor.locator(".candidate-batch-trigger").click();expect(dialog).to_be_visible()
        page.go_back()
        expect(dialog).to_have_count(0);expect(editor).to_have_count(0)
        assert ctx.request.get(origin+base).json()["poll"]["slots"]==original
        print("Optional batch module failure keeps form and focus; in-place retry works; Back closes nested batch/editor with no write.",flush=True)
    finally:ctx.close()

def modal_focus_matrix(browser,origin):
    for size in [(390,844),(844,390),(1440,900)]:
        ctx=browser.new_context(**profile(size))
        try:
            register(ctx,origin);page=ctx.new_page();page.goto(origin+"/new?lang=en",wait_until="networkidle")
            page.locator(".candidate-batch-trigger").click();d=page.locator(".candidate-batch-dialog")
            expect(d).to_be_visible()
            focused=page.evaluate("document.activeElement.dataset.batchDate")
            page.keyboard.press("Space")
            second=(date.fromisoformat(focused)+timedelta(days=1)).isoformat()
            choose_date(d,second)
            expect(d.locator("#batch-apply")).to_be_enabled()
            d.locator("#batch-selected summary").click()
            assert d.evaluate("""dialog=>{const r=dialog.querySelector("#batch-apply").getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight+1&&r.left>=0&&r.right<=innerWidth+1;}""")
            # Tab and reverse Tab stay inside the modal, including a native
            # select and the review disclosure. Dozens of underlying form
            # controls remain inert even on a short landscape view.
            d.evaluate("""dialog=>{const items=[...dialog.querySelectorAll('button,input,select,textarea,summary,a[href],[tabindex]')].filter(el=>!el.disabled&&el.tabIndex>=0&&el.getClientRects().length);items.at(-1).focus();}""")
            page.keyboard.press("Tab")
            assert d.evaluate("""dialog=>{const items=[...dialog.querySelectorAll('button,input,select,textarea,summary,a[href],[tabindex]')].filter(el=>!el.disabled&&el.tabIndex>=0&&el.getClientRects().length);return document.activeElement===items[0];}""")
            page.keyboard.press("Shift+Tab");expect(d.locator("#batch-apply")).to_be_focused()
            for _ in range(20):
                page.keyboard.press("Tab");assert d.evaluate("dialog=>dialog.contains(document.activeElement)")
            page.keyboard.press("Escape");expect(d).to_have_count(0)
            expect(page.locator(".candidate-batch-trigger")).to_be_focused()
            print(size,": batch modal keyboard cycle, visible Apply/footer, selected disclosure, and return focus.",flush=True)
        finally:ctx.close()

def unobscured_focus(browser,origin):
    for size in [(320,800),(390,844),(834,1194),(1440,900)]:
        ctx=browser.new_context(**profile(size))
        try:
            register(ctx,origin);page=ctx.new_page();page.goto(origin+"/new?lang=en",wait_until="networkidle")
            form=page.locator("#create");a=form.locator("select[name=duration]");b=form.locator("select[name=timezone]")
            page.evaluate("()=>{let r=document.querySelector('select[name=duration]').getBoundingClientRect();window.scrollTo(0,scrollY+r.top-7)}")
            b.focus();page.keyboard.press("Shift+Tab");expect(a).to_be_focused()
            page.wait_for_timeout(80)
            points=a.evaluate("""e=>{const r=e.getBoundingClientRect();return [r.y+4,r.y+r.height/2,r.bottom-4].map(y=>{const hit=document.elementFromPoint(r.x+r.width/2,y);return hit===e||e.contains(hit);});}""")
            assert all(points),(size,points)
            a.evaluate("e=>e.scrollIntoView({block:'center',behavior:'instant'})")
            initial=page.evaluate("scrollY");b.focus();page.keyboard.press("Shift+Tab");page.wait_for_timeout(80)
            assert abs(page.evaluate("scrollY")-initial)<5
            print(size,": actual keyboard focus visible below the sticky navigation, already-visible focus stays put.",flush=True)
        finally:ctx.close()

if __name__=="__main__":
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=service["CHROME"])
        for size in [(390,844),(834,1194),(1440,900)]:
            with service["application"]() as origin:
                for series in (False,True):main_flow(browser,origin,series,size)
        with service["application"]() as origin:
            for series in (False,True):manual_and_calendar(browser,origin,series)
            keyboard_and_dst(browser,origin)
            for series in (False,True):published_edit(browser,origin,series)
        with service["application"]() as origin:
            for series in (False,True):full_published(browser,origin,series)
            cross_year_and_custom_error(browser,origin)
            module_failure_and_route(browser,origin)
        with service["application"]() as origin:
            modal_focus_matrix(browser,origin)
        with service["application"]() as origin:
            unobscured_focus(browser,origin)
        browser.close()
