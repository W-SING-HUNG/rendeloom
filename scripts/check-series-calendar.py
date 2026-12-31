"""Verify selected confirmed sessions, unchanged public calendar files and private responses."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
from secrets import token_hex
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo
import os, re, runpy, shutil
from playwright.sync_api import sync_playwright, expect
service=runpy.run_path(str(Path(__file__).with_name("check-account-entry.py")))
ENGINE=os.getenv("RL_BROWSER","chromium")
BINARY=os.getenv("BROWSER_BIN")
if not BINARY and ENGINE=="chromium":
    BINARY=os.getenv("CHROME_BIN") or shutil.which("google-chrome") or shutil.which("chromium")
BLOCK=re.compile(rb"^BEGIN:VEVENT\r\n[\s\S]*?^END:VEVENT\r\n",re.M)
def components(data):
    return BLOCK.findall(data)
def property_values(data,name):
    text=re.sub(rb"\r\n[ \t]",b"",data)
    return [line[len(name)+1:] for line in text.split(b"\r\n") if line.startswith(name+b":")]

def run(browser,origin,lang,width,height):
    chinese=lang=="zh"
    options=dict(viewport={"width":width,"height":height},locale="zh-CN" if chinese else "en-US",
                 timezone_id="America/New_York",has_touch=width<1024,reduced_motion="reduce",accept_downloads=True)
    host=browser.new_context();guest=browser.new_context(**options);fresh=browser.new_context(**options)
    try:
        def send(ctx,path,method="get",payload=None,status=200):
            opts={"headers":{"Origin":origin}}
            if payload is not None:opts["data"]=payload
            r=getattr(ctx.request,method)(origin+path,**opts)
            assert r.status==status,(path,r.status,r.text())
            return r.json() if "application/json" in r.headers.get("content-type","") else r.body()
        host_email=token_hex(8)+"@example.test"
        send(host,"/api/auth/register","post",{"name":"Studio coordinator","email":host_email,"password":"Birch Harbour Sample 732!"},201)
        # The first session straddles the autumn clock change in New York;
        # its two local endpoints have different UTC offsets.
        now=datetime.now(timezone.utc);fall=datetime(now.year,11,1,5,30,tzinfo=timezone.utc)
        fall+=timedelta(days=(6-fall.weekday())%7)
        if fall<=now+timedelta(days=2):
            fall=datetime(now.year+1,11,1,5,30,tzinfo=timezone.utc);fall+=timedelta(days=(6-fall.weekday())%7)
        starts=[(fall+timedelta(days=i,hours=-1 if i==2 else 0)).isoformat().replace("+00:00","Z") for i in range(5)]
        local=fall.astimezone(ZoneInfo("America/New_York"))
        assert local.utcoffset()!=(fall+timedelta(minutes=90)).astimezone(local.tzinfo).utcoffset()
        create=send(host,"/api/series","post",{"title":"Reading studio 阅读小组","timezone":"America/New_York","duration":90,
                  "sessionCount":3,"slots":starts,"location":"Room 2, A","description":"Reading & discussion"},201)
        event_id=create["id"];endpoint="/api/series/"+event_id;calendar=endpoint+"/calendar.ics";route="/s/"+event_id
        invitation=origin+route+"?lang="+lang
        page=guest.new_page();page.set_default_timeout(15000);errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
        page.goto(invitation,wait_until="networkidle")
        vote=page.locator("#series-vote");expect(vote).to_be_visible()
        original=send(guest,endpoint)["series"];ids=[x["id"] for x in original["slots"]]
        vote.locator("input[name=name]").fill("PRIVATE_GUEST_NAME")
        for slot,value in zip(ids,("yes","no","maybe","yes","no")):
            vote.locator('input[name="choice-'+slot+'"][value="'+value+'"]').check()
        with page.expect_response(lambda r:r.url.endswith("/ballot") and r.request.method=="PUT" and r.ok):
            vote.locator("button[type=submit]").click()
        saved=send(guest,endpoint)["mine"]
        assert [saved["choices"][i] for i in ids]==["yes","no","maybe","yes","no"]
        def finalize(chosen):
            event=send(host,endpoint)["series"]
            send(host,endpoint+"/finalize","post",{"slotIds":chosen,"revision":event["revision"],"candidateRevision":event["candidateRevision"]})
        finalize(ids[:3])
        page.goto(invitation,wait_until="networkidle")
        checks=page.locator("[data-series-calendar-session]")
        checked=lambda:page.locator("[data-series-calendar-session]:checked").evaluate_all("xs=>xs.map(e=>e.dataset.seriesCalendarSession)")
        def check(slot):
            return page.locator('[data-series-calendar-session="'+slot+'"]')
        status=page.locator("#series-calendar-status");download=page.locator("#series-calendar-download")
        all_button=page.locator("#series-calendar-all");yes=page.locator("#series-calendar-yes")
        expect(checks).to_have_count(3);assert checked()==[];expect(download).to_be_disabled()
        expect(check(ids[0])).to_have_accessible_name(re.compile("GMT|UTC"))
        expect(page.locator("label.series-calendar-choice").first).to_contain_text("GMT-4")
        expect(page.locator("label.series-calendar-choice").first).to_contain_text("GMT-5")
        expect(page.locator("label.series-calendar-choice").nth(1)).to_contain_text("我的回应：不方便" if chinese else "My response: No")
        third=page.locator("label.series-calendar-choice").nth(2)
        expect(third).to_contain_text("我的回应：待定" if chinese else "My response: Maybe")
        expect(third).to_contain_text("23:30");expect(third).to_contain_text("01:00")
        local_dates=[(fall+timedelta(days=2,hours=-1)+timedelta(minutes=m)).astimezone(local.tzinfo) for m in (0,90)]
        for date in local_dates:
            expect(third).to_contain_text(f"{date.month}月{date.day}日" if chinese else f"{date.strftime('%b')} {date.day}")
        expect(page.locator(".series-attendance h2")).to_be_visible()
        earlier=page.locator("#series-original-response")
        assert earlier.count()==1 and earlier.get_attribute("open") is None
        expect(page.locator("[data-response-transfer]")).to_be_visible()
        earlier.locator("summary").press("Enter")
        assert earlier.get_attribute("open") is not None
        earlier.locator("summary").press("Enter")
        requests=[];downloads=[]
        page.on("request",lambda r:requests.append((r.url,r.method,r.post_data)))
        page.on("download",lambda d:downloads.append(d.suggested_filename))
        yes.focus();yes.press("Enter");assert checked()==[ids[0]]
        check(ids[2]).focus();check(ids[2]).press("Space");assert checked()==[ids[0],ids[2]]
        assert not requests and not downloads
        expect(status).to_have_text("已选 2 / 3 场" if chinese else "2 of 3 selected")
        # All and clear are explicit toggles, not a vote or attendance claim.
        all_button.press("Enter");assert checked()==ids[:3]
        all_button.press("Enter");assert checked()==[];expect(download).to_be_disabled()
        yes.press("Enter");check(ids[2]).press("Space");assert checked()==[ids[0],ids[2]]
        page.locator("#series-zone").select_option("Asia/Kathmandu")
        assert checked()==[ids[0],ids[2]]
        expect(page.locator("label.series-calendar-choice").first).to_contain_text("GMT+5:45")
        page.locator("#language-switch").click()
        expect(status).to_have_text("2 of 3 selected" if chinese else "已选 2 / 3 场")
        assert checked()==[ids[0],ids[2]]
        page.locator("#language-switch").click()
        expect(status).to_have_text("已选 2 / 3 场" if chinese else "2 of 3 selected")
        assert checked()==[ids[0],ids[2]]
        if ENGINE=="chromium" and width==320:
            guest.grant_permissions(["clipboard-read","clipboard-write"],origin=origin)
            if not page.locator("#series-share").is_visible():page.locator("#series-guest-share summary").click()
            if page.locator("#series-share").inner_text().strip() in ("Copy schedule","复制确定安排"):
                page.locator("#series-share").click()
                page.wait_for_function("async()=>{try{return (await navigator.clipboard.readText()).includes('GMT-4')}catch{return false}}")
                shared=page.evaluate("navigator.clipboard.readText()")
                assert "GMT-5" in shared and "23:30" in shared and "01:00" in shared and route in shared
                assert "PRIVATE_GUEST_NAME" not in shared and saved["id"] not in shared
        def capture(stage):
            if os.getenv("RL_SERIES_CALENDAR_SHOTS"):
                directory=Path(os.environ["RL_SERIES_CALENDAR_SHOTS"]);directory.mkdir(parents=True,exist_ok=True)
                expect(page.locator("#toast.show")).to_have_count(0)
                page.locator(".series-results").evaluate("el=>el.scrollIntoView({block: 'start'})")
                page.screenshot(path=directory/(f"{ENGINE}-{lang}-{width}-{stage}.png"),animations="disabled")
        capture("selected")
        for label in page.locator(".series-calendar-choice").all():
            b=label.bounding_box();assert b and b["height"]>=43.5 and b["width"]>=43.5,b
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
        original_file=send(guest,calendar);initial=components(original_file)
        assert len(initial)==3 and len(set(property_values(original_file,b"UID")))==3
        def grab(locator):
            with page.expect_download(timeout=15000) as result:
                locator.press("Enter")
            data=result.value.path().read_bytes()
            assert data.startswith(b"BEGIN:VCALENDAR\r\n") and data.endswith(b"END:VCALENDAR\r\n")
            assert b"PRIVATE_GUEST_NAME" not in data and saved["id"].encode() not in data
            return data
        selected=grab(download)
        assert components(selected)==[initial[0],initial[2]]
        assert property_values(selected,b"UID")==[property_values(original_file,b"UID")[i] for i in (0,2)]
        expect(status).to_have_text("已生成所选日历文件。" if chinese else "Selected calendar file is ready.")
        expect(download).to_be_focused()
        assert grab(page.locator("#series-calendar-download-all"))==original_file
        # Loss of a real fetch leaves both choices and the current action intact.
        pattern="**"+calendar;page.route(pattern,lambda route:route.abort(),times=1)
        before=len(downloads);download.press("Enter")
        expect(status).to_contain_text("你的场次选择已保留" if chinese else "Your selections are kept")
        assert checked()==[ids[0],ids[2]] and len(downloads)==before
        expect(download).to_be_enabled();expect(download).to_be_focused()
        assert grab(download)==selected
        # A syntactically incomplete response with the correct MIME type
        # cannot become a downloaded calendar, and leaves the chosen times.
        page.route(pattern,lambda route:route.fulfill(status=200,headers={"Content-Type":"text/calendar; charset=utf-8","X-RL-Account":"none"},body=original_file[:-8]),times=1)
        before=len(downloads);download.press("Enter")
        expect(status).to_contain_text("你的场次选择已保留" if chinese else "Your selections are kept")
        assert checked()==[ids[0],ids[2]] and len(downloads)==before
        assert grab(download)==selected
        # Archiving does not revoke a public invite or alter the existing calendar.
        live=send(host,endpoint)["series"]
        send(host,endpoint+"/lifecycle","put",{"paused":live["repliesPaused"],"archived":True,
             "replyDeadline":live["replyDeadline"],"revision":live["lifecycleRevision"]})
        assert send(guest,calendar)==original_file
        assert grab(download)==selected
        assert send(guest,endpoint)["mine"]==saved
        anonymous=fresh.new_page();anonymous.goto(invitation,wait_until="networkidle")
        expect(anonymous.locator("[data-series-calendar-session]")).to_have_count(3)
        assert not anonymous.locator("#series-calendar-yes").count()
        assert "PRIVATE_GUEST_NAME" not in anonymous.locator("main").inner_text()
        assert not anonymous.locator("[data-series-calendar-session]:checked").count()
        anonymous.locator('[data-series-calendar-session="'+ids[1]+'"]').check()
        with anonymous.expect_download() as result:
            anonymous.locator("#series-calendar-download").click()
        assert components(result.value.path().read_bytes())==[initial[1]]
        assert send(fresh,endpoint)["mine"] is None
        anonymous.close()
        # Reopened schedule cannot be exported from a stale final screen.
        live=send(host,endpoint)["series"]
        send(host,endpoint+"/lifecycle","put",{"paused":live["repliesPaused"],"archived":False,
             "replyDeadline":live["replyDeadline"],"revision":live["lifecycleRevision"]})
        send(host,endpoint+"/reopen","post",{})
        before=len(downloads);download.press("Enter")
        expect(page.locator("#series-calendar-refresh")).to_be_visible()
        expect(status).to_contain_text("安排已变更" if chinese else "schedule changed")
        assert len(downloads)==before
        # Host confirms other actual slots before visitor refreshes.
        finalize(ids[2:5])
        revised_file=send(guest,calendar);revised=components(revised_file)
        assert property_values(revised_file,b"UID")==property_values(original_file,b"UID")
        assert revised!=initial
        page.locator("#series-calendar-refresh").press("Enter")
        expect(check(ids[4])).to_be_visible();assert checked()==[];expect(download).to_be_disabled()
        yes.press("Enter");assert checked()==[ids[3]]
        check(ids[4]).press("Space")
        assert components(grab(download))==[revised[1],revised[2]]
        # Another change still final: wrong snapshot must never download.
        current=send(host,endpoint)["series"]
        send(host,endpoint+"/details","put",{"title":current["title"],"location":"New room 3",
             "description":current["description"],"revision":current["revision"]})
        before=len(downloads);download.press("Enter");expect(page.locator("#series-calendar-refresh")).to_be_visible()
        assert len(downloads)==before
        page.locator("#series-calendar-refresh").press("Enter");expect(page.locator("main")).to_contain_text("New room 3")
        assert checked()==[];expect(download).to_be_disabled()
        assert send(guest,endpoint)["mine"]==saved
        # Local export never sends selected slot IDs or a response identifier.
        for url,method,body in requests:
            path=urlsplit(url)
            if path.path==calendar:
                assert method=="GET" and not path.query and body is None,(url,method,body)
            assert method in ("GET","HEAD"),(url,method,body)
            assert all(i not in url for i in ids) and saved["id"] not in url
        assert saved["id"] not in page.evaluate("JSON.stringify([localStorage,sessionStorage])")
        if ENGINE=="chromium":
            # Existing Copy link and the richer full schedule are distinct actions.
            guest.grant_permissions(["clipboard-read","clipboard-write"],origin=origin)
            if not page.locator("#series-share").is_visible():page.locator("#series-guest-share summary").click()
            if page.locator("#series-share").inner_text().strip() in ("Copy schedule","复制确定安排"):
                page.locator("#series-share").click()
                page.wait_for_function("async()=>{try{return (await navigator.clipboard.readText()).includes('New room 3')}catch{return false}}")
                content=page.evaluate("navigator.clipboard.readText()")
                assert "Reading studio" in content and "New room 3" in content and route in content
                assert "PRIVATE_GUEST_NAME" not in content and saved["id"] not in content
                page.locator("#series-copy").click()
                page.wait_for_function("async url=>{try{return (new URL(await navigator.clipboard.readText())).pathname===url}catch{return false}}",arg=route)
                link=urlsplit(page.evaluate("navigator.clipboard.readText()"))
                assert link.path==route and link.query==("" if chinese else "lang=en")
        # One view cannot trigger a download after the visitor has moved
        # to another route, even when its earlier fetch returns successfully.
        yes.press("Enter");held=[];before=len(downloads)
        page.route(pattern,lambda route:held.append(route),times=1);download.press("Enter")
        for _ in range(150):
            if held:break
            page.wait_for_timeout(20)
        assert held
        page.locator('main a[href^="/series/new"]').click()
        expect(page.locator("#series-calendar-download")).to_have_count(0)
        held[0].fulfill(response=held[0].fetch())
        page.wait_for_timeout(200);assert len(downloads)==before
        page.goto(invitation,wait_until="networkidle")
        expect(check(ids[4])).to_be_visible();assert checked()==[]
        # Real login in another tab changes the visible identity while the
        # public file is still waiting. The previous choice is not carried
        # over, and the original anonymous ballot remains device-bound.
        if ENGINE=="chromium" and width==320:
            yes.press("Enter");held=[];before=len(downloads)
            page.route(pattern,lambda route:held.append(route),times=1);download.press("Enter")
            for _ in range(150):
                if held:break
                page.wait_for_timeout(20)
            assert held
            signed_in=guest.new_page();signed_in.goto(origin+"/login?lang=en")
            signed_in.locator("#auth-email").fill(host_email);signed_in.locator("#auth-password").fill("Birch Harbour Sample 732!")
            with signed_in.expect_response(lambda r:r.url.endswith("/api/auth/login") and r.ok):
                signed_in.locator("#authform button[type=submit]").click()
            page.bring_to_front();expect(page.locator("#check-invitation-account")).to_be_visible()
            assert checked()==[];expect(download).to_be_disabled()
            held[0].fulfill(response=held[0].fetch())
            page.wait_for_timeout(200);assert len(downloads)==before
            assert send(guest,endpoint)["mine"]==saved
            signed_in.close()
        assert not errors,errors
        print(f"{ENGINE} {lang} {width}: true ICS downloads, DST, explicit choices, language, archive, stale schedule, weak network and privacy PASS",flush=True)
    finally:
        fresh.close();guest.close();host.close()

def check_selection(browser,origin,lang,width,height):
    """The owner gets specific local conflict feedback before any confirmation."""
    chinese=lang=="zh"
    host=browser.new_context(viewport={"width":width,"height":height},locale="zh-CN" if chinese else "en-US",
         timezone_id="UTC",has_touch=width<1024,reduced_motion="reduce" if width==320 else "no-preference")
    guest=browser.new_context()
    try:
        def send(ctx,path,method="get",payload=None,status=200):
            r=getattr(ctx.request,method)(origin+path,headers={"Origin":origin},**({"data":payload} if payload is not None else {}))
            assert r.status==status,(path,r.status,r.text());return r.json()
        send(host,"/api/auth/register","post",{"name":"Reading organizer","email":token_hex(8)+"@example.test","password":"Reading group example 461!"},201)
        first=(datetime.now(timezone.utc)+timedelta(days=8)).replace(hour=9,minute=0,second=0,microsecond=0)
        starts=[first,first+timedelta(minutes=30),first+timedelta(hours=1)]+[first+timedelta(days=i) for i in range(1,16)]
        created=send(host,"/api/series","post",{"title":"Monthly reading studio","timezone":"UTC","duration":60,
             "sessionCount":5,"slots":[x.isoformat() for x in starts]},201)
        endpoint="/api/series/"+created["id"];event=send(guest,endpoint)["series"];ids=[x["id"] for x in event["slots"]]
        send(guest,endpoint+"/ballot","put",{"name":"Reader","choices":dict.fromkeys(ids,"yes"),
             "responseId":None,"candidateRevision":event["candidateRevision"]})
        page=host.new_page();page.set_default_timeout(15000);page.goto(origin+"/s/"+created["id"]+"?lang="+lang)
        form=page.locator("#series-finalize");inputs=form.locator('input[name=slot]');expect(inputs).to_have_count(18)
        confirm=form.locator("button[type=submit]");summary=form.locator("#selected-count");jump=form.locator("#series-selection-jump")
        dialog=page.locator("dialog[open]");writes=[];errors=[]
        page.on("request",lambda r:writes.append(r.post_data_json) if r.method=="POST" and r.url.endswith("/finalize") else None)
        page.on("pageerror",lambda e:errors.append(str(e)))
        def set_choices(indices):
            for i in range(18):
                if inputs.nth(i).is_checked()!=(i in indices):inputs.nth(i).press("Space")
        def checked():return form.locator('input[name=slot]:checked').evaluate_all("xs=>xs.map(x=>x.value)")
        def valid():expect(confirm).to_be_enabled();expect(form.locator('[aria-invalid=true]')).to_have_count(0)
        set_choices({0,1,3,4,5})
        expect(summary).to_contain_text("已选择 5 / 5" if chinese else "Selected 5 / 5")
        expect(summary).to_contain_text("重叠" if chinese else "overlap")
        assert set(checked())=={ids[i] for i in (0,1,3,4,5)}
        expect(inputs.nth(0)).to_have_attribute("aria-invalid","true");expect(inputs.nth(1)).to_have_attribute("aria-invalid","true")
        assert "09:30" in form.locator(".series-check").nth(0).locator(".series-selection-error").inner_text()
        assert "09:00" in form.locator(".series-check").nth(1).locator(".series-selection-error").inner_text()
        assert "10:00" in form.locator(".series-check").nth(0).locator(".series-selection-period").inner_text()
        expect(confirm).to_be_disabled()
        shots=os.getenv("RL_SERIES_SELECTION_SHOTS")
        if shots:
            Path(shots).mkdir(parents=True,exist_ok=True);summary.scroll_into_view_if_needed()
            page.screenshot(path=Path(shots)/(lang+"-"+str(width)+"-conflicts.png"),animations="disabled")
        form.evaluate("e=>e.requestSubmit()");assert dialog.count()==0 and not writes
        jump.press("Enter");expect(inputs.nth(0)).to_be_focused()
        assert inputs.nth(0).evaluate("e=>{const r=e.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===e}")
        inputs.nth(1).press("Space");expect(inputs.nth(1)).to_be_focused()
        expect(confirm).to_be_disabled()
        inputs.nth(2).press("Space");valid()
        assert set(checked())=={ids[i] for i in (0,2,3,4,5)} # touching intervals are valid
        expect(summary).to_contain_text("不重叠" if chinese else "No overlap")
        inputs.nth(6).press("Space");expect(confirm).to_be_disabled();expect(summary).to_contain_text("取消 1" if chinese else "Uncheck 1")
        inputs.nth(6).press("Space");valid()
        if shots:
            summary.scroll_into_view_if_needed()
            page.screenshot(path=Path(shots)/(lang+"-"+str(width)+"-clear.png"),animations="disabled")
        jump.press("Enter");expect(confirm).to_be_focused()
        assert confirm.evaluate("e=>{const r=e.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===e}")
        prior=checked();confirm.press("Enter");expect(dialog).to_be_visible()
        page.keyboard.press("Escape");expect(dialog).to_have_count(0);expect(confirm).to_be_enabled()
        assert checked()==prior and not writes
        # The application keeps the real submit action in the document and
        # navigates there without covering the candidate rows.
        assert page.evaluate("()=>document.documentElement.scrollWidth<=innerWidth+1")
        print("selection geometry",lang,width,form.locator(".series-final-choices").evaluate("e=>Math.round(e.getBoundingClientRect().height)"),flush=True)
        # Failure before delivery leaves the original choices and retry action.
        held=[];pattern="**"+endpoint+"/finalize"
        page.route(pattern,lambda route:held.append(route),times=1)
        confirm.press("Enter");dialog.locator('button[value="ok"]').press("Enter")
        for _ in range(200):
            if held:break
            page.wait_for_timeout(10)
        assert len(held)==1
        expect(inputs.nth(0)).to_be_disabled()
        held.pop().abort()
        expect(form.locator("[data-error]")).to_be_visible();expect(confirm).to_be_enabled();expect(inputs.nth(0)).to_be_enabled()
        assert checked()==prior and send(host,endpoint)["series"]["status"]=="open"
        # Applying the genuine recommendation updates the same form, not a
        # full redraw or a finalizing write.
        page.locator("#recommend").press("Enter")
        expect(page.locator("#recommend")).to_be_focused();valid()
        chosen=checked();assert len(writes)==1
        with page.expect_response(lambda r:r.url.endswith("/finalize") and r.request.method=="POST" and r.ok):
            confirm.press("Enter");dialog.locator('button[value="ok"]').press("Enter")
        expect(form).to_have_count(0)
        final=send(host,endpoint)["series"];assert final["status"]=="final" and set(final["finalSlots"])==set(chosen)
        assert len(writes)==2 and not errors
        print(f"{ENGINE} {lang} {width}: 18 candidate selection, overlaps, adjacent times, keyboard, cancellation, retry, explicit finalize PASS",flush=True)
    finally:
        guest.close();host.close()

if __name__=="__main__":
    with service["application"]() as origin, sync_playwright() as pw:
        browser=getattr(pw,ENGINE).launch(**({"executable_path":BINARY} if BINARY else {}))
        for lang in ("zh","en"):
            for width,height in ((320,720),(834,1194),(1440,900)):
                if os.getenv("RL_WIDTH") and width!=int(os.environ["RL_WIDTH"]):continue
                if os.getenv("RL_LANG") and lang!=os.environ["RL_LANG"]:continue
                if os.getenv("RL_SELECTION_ONLY")!="1":run(browser,origin,lang,width,height)
                check_selection(browser,origin,lang,width,height)
        browser.close()
