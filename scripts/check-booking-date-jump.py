"""Real booking and rescheduling date jumps, using only throw-away local accounts."""
from datetime import datetime,timedelta,timezone
from zoneinfo import ZoneInfo
from pathlib import Path
from urllib.parse import parse_qs,urlsplit
import os,runpy
from playwright.sync_api import sync_playwright,expect
helper=runpy.run_path(str(Path(__file__).with_name("check-invitation-account-scope.py")))
service=helper["service"]
from booking_picker_test import inventory,show_start

def context(browser,size,lang):
    w,h=size;small=w<900
    return browser.new_context(viewport={"width":w,"height":h},has_touch=small,is_mobile=small,device_scale_factor=1,
        locale="en-US" if lang=="en" else "zh-CN",timezone_id="Asia/Shanghai",reduced_motion="reduce")

def send(c,origin,path,data=None,method="GET"):
    return helper["send"](c,origin,path,data,method)
def setup(owner,origin,lang,zone="Pacific/Chatham"):
    helper["register"](owner,origin,"Mina")
    today=datetime.now(ZoneInfo(zone)).date()
    dates={n:(today+timedelta(days=n)).isoformat() for n in (0,1,174,175,176,177,178,179)}
    windows=[["09:00","10:00"]]
    schedule={"timezone":zone,"weekly":[[] for _ in range(7)],"version":0,
        "exceptions":[{"date":dates[n],"windows":windows} for n in (1,175,177,178,179)]}
    send(owner,origin,"/api/availability",schedule,"PUT")
    type_id=send(owner,origin,"/api/appointment-types",{"title":"Tea tasting" if lang=="en" else "茶艺体验","description":"A quiet half-hour together." if lang=="en" else "一起度过一段悠闲的时光。",
        "duration":30,"step":30,"bufferBefore":0,"bufferAfter":0,"minNotice":0,"horizonDays":180,"dailyLimit":0,"active":True},"POST")["type"]["id"]
    return dates,type_id

def read_slots(c,origin,type_id,date):
    r=send(c,origin,"/api/book/"+type_id+"?from="+date+"&days=1")
    return [s["start"] for s in r["slots"] if s["date"]==date]
def jump(page,prefix,value,expect_response=None):
    toggle=page.locator("#"+prefix+"-date-toggle");input=page.locator("#"+prefix+"-specific-date")
    if not input.is_visible():
        toggle.focus();page.keyboard.press("Enter");expect(input).to_be_visible();expect(input).to_be_focused()
    input.fill(value)
    submit=page.locator("#"+prefix+"-date-jump button[type=submit]")
    submit.focus()
    if expect_response:
        with page.expect_response(expect_response) as result:page.keyboard.press("Enter")
        return result.value
    page.keyboard.press("Enter")
def return_to_date(page,move=False):
    if move:
        if page.locator("#change-move-time").is_visible():page.locator("#change-move-time").click()
        if page.locator("#change-move-date").is_visible():page.locator("#change-move-date").click()
    else:
        if page.locator("#change-booking-time").is_visible():page.locator("#change-booking-time").click()
        if page.locator("#change-booking-date").is_visible():page.locator("#change-booking-date").click()
    expect(page.locator("#"+("move" if move else "booking")+"-date-toggle")).to_be_visible()

def assert_layout(page,prefix):
    toggle=page.locator("#"+prefix+"-date-toggle")
    assert toggle.evaluate("e=>{const r=e.getBoundingClientRect();return r.height>=44&&r.left>=0&&r.right<=innerWidth+1}")
    assert page.evaluate("()=>document.documentElement.scrollWidth<=innerWidth+1")
    inp=page.locator("#"+prefix+"-specific-date")
    if inp.is_visible():
        assert inp.evaluate("e=>{const r=e.getBoundingClientRect();return r.height>=44&&r.left>=0&&r.right<=innerWidth+1}")
        assert page.locator("#"+prefix+"-date-jump button[type=submit]").evaluate("e=>{const r=e.getBoundingClientRect();return r.height>=44&&r.left>=0&&r.right<=innerWidth+1}")

def run(browser,origin,size,lang):
    tr=lambda cn,en:cn if lang=="zh" else en
    owner=context(browser,size,lang);guest=context(browser,size,lang)
    try:
        dates,type_id=setup(owner,origin,lang);base="/api/book/"+type_id
        owner_id=send(owner,origin,"/api/me")["user"]["id"]
        p=guest.new_page();p.set_default_timeout(12000);requests=[];errors=[]
        p.on("request",lambda r:requests.append((r.method,r.url,r.post_data_json if r.method=="POST" else None,r.headers.get("x-rl-expected-account"))))
        p.on("pageerror",lambda e:errors.append(str(e)))
        p.goto(origin+"/book/"+type_id+"?lang="+lang,wait_until="networkidle")
        datepage=p.locator("#booking-date-toggle");input=p.locator("#booking-specific-date");dateform=p.locator("#booking-date-jump")
        get_reads=lambda:[r for r in requests if r[0]=="GET" and urlsplit(r[1]).path==base]
        initial=len(get_reads());datepage.focus();p.keyboard.press("Enter");expect(input).to_be_focused();assert_layout(p,"booking")
        assert input.get_attribute("min")==dates[0] and input.get_attribute("max")==dates[179]
        # Invalid input and cancel never query or change the existing day.
        input.fill((datetime.fromisoformat(dates[179])+timedelta(days=1)).date().isoformat())
        dateform.locator("button[type=submit]").click()
        assert not input.evaluate("e=>e.validity.valid") and len(get_reads())==initial
        input.press("Escape");expect(datepage).to_be_focused();expect(dateform).to_be_hidden()
        # The inclusive first date is not replaced by the first day with
        # availability, even if the next day contains candidate slots.
        reads=len(get_reads());jump(p,"booking",dates[0],lambda r:base+"?" in r.url and r.ok)
        expect(p.locator('[data-day="'+dates[0]+'"]')).to_have_attribute("aria-pressed","true")
        expect(p.locator("#times .booking-empty")).to_be_visible()
        expect(p.locator("#week-prev")).to_be_disabled();assert len(get_reads())==reads+1
        return_to_date(p)
        # Normal weekly actions remain available and return to the displayed week.
        p.locator("#week-next").click();expect(p.locator("[data-day]")).not_to_have_count(0)
        expect(p.locator("#week-prev")).to_be_enabled();p.locator("#week-prev").click()
        expect(p.locator('[data-day="'+dates[1]+'"]')).to_be_attached()
        p.locator('[data-day="'+dates[1]+'"]').click();expect(p.locator("[data-time]").first).to_be_visible()
        p.locator("[data-time]").first.click()
        form=p.locator("#guest-booking")
        fields={"name":tr("小林","Alex"),"contact":"alex@example.test","note":tr("周末见","See you")}
        for k,v in fields.items():form.locator('[name="'+k+'"]').fill(v)
        return_to_date(p)
        # Far-away date failure retains the original candidate, entered
        # contact information, and the new date to retry. No booking posted.
        p.route("**"+base+"?from=*",lambda r:r.fulfill(status=503,content_type="application/json",body='{"error":"Unavailable"}'),times=1)
        jump(p,"booking",dates[174]);status=dateform.locator("[role=status]")
        expect(status).to_contain_text(tr("暂时无法加载","Could not load"))
        expect(status).to_be_visible();expect(status).to_have_text(tr("暂时无法加载该日期。请重试。","Could not load this date. Try again."))
        expect(input).to_have_value(dates[174]);expect(input).to_be_focused()
        for k,v in fields.items():expect(form.locator('[name="'+k+'"]')).to_have_value(v)
        expect(p.locator('[data-day="'+dates[1]+'"]')).to_have_attribute("aria-pressed","true")
        assert not any(r[0]=="POST" and urlsplit(r[1]).path==base for r in requests)
        # Direct query reaches the empty date exactly, not the following
        # available day. The search must use one request, not a week scan.
        reads=len(get_reads());response=jump(p,"booking",dates[174],lambda r:base+"?" in r.url and r.ok)
        expect(p.locator('[data-day="'+dates[174]+'"]')).to_have_attribute("aria-pressed","true")
        expect(p.locator("#times .booking-empty")).to_be_visible()
        assert len(get_reads())==reads+1 and parse_qs(urlsplit(response.request.url).query)=={"from":[dates[174]],"days":["7"]}
        expect(dateform.locator("[role=status]")).to_be_hidden();expect(dateform.locator("[role=status]")).to_have_text("")
        assert response.json()["timezone"]=="Pacific/Chatham"
        return_to_date(p)
        # The direct date is a host civil date, even when UTC is a day behind.
        reads=len(get_reads());response=jump(p,"booking",dates[175],lambda r:base+"?" in r.url and r.ok)
        expect(p.locator('[data-day="'+dates[175]+'"]')).to_have_attribute("aria-pressed","true")
        slots=[s["start"] for s in response.json()["slots"] if s["date"]==dates[175]]
        assert len(slots)==2 and all(s[:10]<dates[175] for s in slots)
        compact=p.evaluate("""matchMedia("(max-width:600px),(max-width:900px) and (max-height:500px) and (pointer:coarse)").matches""")
        focused=p.locator("#booking-time-title" if compact else '[data-day="'+dates[175]+'"]')
        expect(focused).to_be_focused()
        assert focused.evaluate("e=>{const r=e.getBoundingClientRect();return r.bottom>0&&r.top<innerHeight}")
        assert inventory(p,slots);assert len(get_reads())==reads+1
        assert p.locator("#guest-booking").count()==0
        return_to_date(p);datepage.click();expect(input).to_be_visible();input.fill(dates[179]);assert_layout(p,"booking")
        if os.getenv("BOOKING_JUMP_SCREENSHOTS"):
            input.scroll_into_view_if_needed();p.screenshot(path=str(Path(os.environ["BOOKING_JUMP_SCREENSHOTS"])/f"booking-{size[0]}-{lang}.png"))
        jump(p,"booking",dates[179],lambda r:base+"?" in r.url and r.ok)
        expect(p.locator('[data-day="'+dates[179]+'"]')).to_have_attribute("aria-pressed","true")
        expect(p.locator("#week-next")).to_be_disabled();assert p.locator("[data-day]").count()==1
        return_to_date(p);jump(p,"booking",dates[175],lambda r:base+"?" in r.url and r.ok)
        mapping=inventory(p,slots);show_start(p,mapping,slots[0]).click()
        for k,v in fields.items():expect(form.locator('[name="'+k+'"]')).to_have_value(v)
        with p.expect_response(lambda r:r.url.endswith(base) and r.request.method=="POST" and r.ok):
            form.locator("button[type=submit]").click()
        expect(p.locator("#reschedule-booking")).to_be_visible()
        receipt=p.url;booking_id=urlsplit(receipt).path.split("/")[-1];route="/api/bookings/"+booking_id
        key=parse_qs(urlsplit(receipt).fragment)["key"][0]
        get_booking=lambda:send(owner,origin,route)["booking"]
        old=get_booking();assert old["start"]==slots[0] and old["status"]=="confirmed"
        assert len(send(owner,origin,"/api/bookings")["bookings"])==1
        # Both the anonymous management link and signed-in owner use their
        # existing permissions and must not change the original until confirm.
        for role,ctx,selected in (("guest",guest,dates[177]),("owner",owner,dates[178])):
            page=p if role=="guest" else owner.new_page()
            if role=="owner":page.goto(origin+"/booking/"+booking_id+"?lang="+lang,wait_until="networkidle")
            seen=[];page.on("request",lambda r:seen.append((r.method,r.url,r.post_data_json if r.method=="POST" else None,r.headers.get("x-rl-expected-account"))))
            page.locator("#reschedule-booking").click();expect(page.locator("#move-date-toggle")).to_be_visible()
            reads=lambda:[r for r in seen if r[0]=="POST" and urlsplit(r[1]).path==route+"/options"]
            prev=len(reads());page.locator("#move-date-toggle").click();assert_layout(page,"move")
            moveinput=page.locator("#move-specific-date");assert moveinput.get_attribute("max")==dates[179]
            moveinput.fill(selected)
            if os.getenv("BOOKING_JUMP_SCREENSHOTS") and role=="guest":
                page.screenshot(path=str(Path(os.environ["BOOKING_JUMP_SCREENSHOTS"])/f"move-{size[0]}-{lang}.png"))
            page.route("**"+route+"/options",lambda r:r.fulfill(status=503,content_type="application/json",body='{"error":"Unavailable"}'),times=1)
            jump(page,"move",selected);status=page.locator("#move-date-jump [role=status]")
            expect(status).to_contain_text(tr("暂时无法加载","Could not load"))
            expect(status).to_be_visible();expect(status).to_have_text(tr("暂时无法加载该日期。请重试。","Could not load this date. Try again."))
            expect(moveinput).to_have_value(selected);expect(moveinput).to_be_focused()
            assert len(reads())==prev+1 and get_booking()==old
            response=jump(page,"move",selected,lambda r:r.url.endswith(route+"/options") and r.ok)
            expect(page.locator('[data-move-day="'+selected+'"]')).to_have_attribute("aria-pressed","true")
            compact=page.evaluate("""matchMedia("(max-width:600px),(max-width:900px) and (max-height:500px) and (pointer:coarse)").matches""")
            focused=page.locator("#move-time-title" if compact else '[data-move-day="'+selected+'"]')
            expect(focused).to_be_focused()
            assert focused.evaluate("e=>{const r=e.getBoundingClientRect();return r.bottom>0&&r.top<innerHeight}")
            assert len(reads())==prev+2 and get_booking()==old
            expect(page.locator("#move-date-jump [role=status]")).to_be_hidden()
            expect(page.locator("#move-date-jump [role=status]")).to_have_text("")
            args=reads()[-1][2];assert args==({"key":key,"from":selected,"days":7} if role=="guest" else {"from":selected,"days":7})
            assert reads()[-1][3]==("visitor" if role=="guest" else owner_id)
            assert not any(urlsplit(r[1]).path==route+"/reschedule" for r in seen)
            valid=[s["start"] for s in response.json()["slots"] if s["date"]==selected and s["start"]!=old["start"]]
            mapping=inventory(page,valid,"data-move-slot");show_start(page,mapping,valid[0],"data-move-slot").click()
            assert get_booking()==old
            page.locator("#confirm-move").click();dialog=page.locator("dialog:modal");expect(dialog).to_be_visible()
            with page.expect_response(lambda r:r.url.endswith(route+"/reschedule") and r.ok):
                dialog.locator('button[value="ok"]').click()
            expect(page.locator("#move-panel")).to_have_count(0)
            fresh=get_booking();assert fresh["start"]==valid[0] and fresh["sequence"]==old["sequence"]+1 and fresh["id"]==old["id"]
            old=fresh;assert len(send(owner,origin,"/api/bookings")["bookings"])==1
            if role=="owner":page.close()
        assert not errors,errors
        print(size,lang,": 1 query to distant or empty day; retained guest fields; one booking; verified guest/owner reschedules",flush=True)
    finally:owner.close();guest.close()


def changed_rules(browser,origin,lang):
    tr=lambda cn,en:cn if lang=="zh" else en
    owner=context(browser,(834,1194),lang);guest=context(browser,(320,720),lang)
    try:
        dates,type_id=setup(owner,origin,lang);path="/api/book/"+type_id
        p=guest.new_page();p.set_default_timeout(12000);calls=[]
        p.on("request",lambda r:calls.append((r.method,r.url)))
        p.goto(origin+"/book/"+type_id+"?lang="+lang,wait_until="networkidle")
        # Keep a real existing booking so rescheduling can be checked using
        # the same server rules after the new range is announced.
        slot=read_slots(guest,origin,type_id,dates[1])[0]
        key="b"*64
        booked=send(guest,origin,path,{"start":slot,"name":"Alex","contact":"alex@example.test","note":"","key":key},"POST")
        booking_id=booked["booking"]["id"];route="/api/bookings/"+booking_id
        original=send(owner,origin,route)["booking"]
        typepath="/api/appointment-types/"+type_id
        current=send(owner,origin,typepath)["type"]
        send(owner,origin,typepath,{**current,"horizonDays":30},"PUT")
        jump(p,"booking",dates[175],lambda r:path+"?" in r.url and r.ok)
        expect(p.locator("#booking-date-jump [role=status]")).to_contain_text(tr("日期范围或时区已更新","date range or time zone has changed"))
        expect(p.locator("#booking-date-jump [role=status]")).to_be_visible()
        expect(p.locator("#booking-specific-date")).to_have_value("")
        expect(p.locator("#booking-specific-date")).to_be_focused()
        expect(p.locator('[data-day][aria-pressed="true"]')).to_have_count(0)
        expect(p.locator("[data-time]")).to_have_count(0)
        assert p.locator("#booking-specific-date").get_attribute("max")<dates[175]
        assert send(owner,origin,route)["booking"]==original
        jump(p,"booking",dates[1],lambda r:path+"?" in r.url and r.ok)
        expect(p.locator('[data-day="'+dates[1]+'"]')).to_have_attribute("aria-pressed","true")
        return_to_date(p)
        # A changed rule zone may leave the same civil date valid; the old
        # date is still not considered selected until the visitor confirms.
        schedule=send(owner,origin,"/api/availability")["schedule"]
        send(owner,origin,"/api/availability",{**schedule,"timezone":"America/New_York"},"PUT")
        jump(p,"booking",dates[1],lambda r:path+"?" in r.url and r.ok)
        expect(p.locator("#booking-date-jump [role=status]")).to_contain_text(tr("日期范围或时区已更新","date range or time zone has changed"))
        expect(p.locator("#booking-date-jump [role=status]")).to_be_visible()
        expect(p.locator("#booking-specific-date")).to_have_value("")
        expect(p.locator('[data-day][aria-pressed="true"]')).to_have_count(0)
        expect(p.locator(".booking-date-chooser")).to_contain_text("America/New_York")
        # Leave the real route while an explicit query is awaiting delivery.
        held=[];p.route("**"+path+"?from=*",lambda r:held.append(r),times=1)
        jump(p,"booking",dates[1])
        for _ in range(100):
            if held:break
            p.wait_for_timeout(25)
        assert len(held)==1;expect(p.locator("#booking-specific-date")).to_be_disabled()
        expect(p.locator("#booking-date-jump [role=status]")).to_contain_text(tr("正在加载日期","Loading available dates"))
        expect(p.locator("#booking-date-jump [role=status]")).to_be_visible()
        late=held[0].fetch();assert late.ok
        p.locator("header a.brand").click();expect(p.locator(".booking-public")).to_have_count(0)
        held[0].fulfill(response=late);expect(p.locator(".booking-public")).to_have_count(0)
        assert not any(method=="POST" and urlsplit(url).path==path for method,url in calls)
        # Reopen management via the original private capability. Mutating
        # the host's rules during date entry must not move the current booking.
        p.goto(origin+"/booking/"+booking_id+"?lang="+lang+"#key="+key,wait_until="networkidle")
        p.locator("#reschedule-booking").click();expect(p.locator("#move-date-toggle")).to_be_visible()
        schedule=send(owner,origin,"/api/availability")["schedule"]
        send(owner,origin,"/api/availability",{**schedule,"timezone":"Pacific/Chatham"},"PUT")
        jump(p,"move",dates[1],lambda r:r.url.endswith(route+"/options") and r.ok)
        expect(p.locator("#move-date-jump [role=status]")).to_contain_text(tr("日期范围或时区已更新","date range or time zone has changed"))
        expect(p.locator("#move-date-jump [role=status]")).to_be_visible()
        expect(p.locator("#move-specific-date")).to_have_value("")
        expect(p.locator("#move-specific-date")).to_be_focused()
        expect(p.locator('[data-move-day][aria-pressed="true"]')).to_have_count(0)
        expect(p.locator("#confirm-move")).to_be_disabled()
        assert send(owner,origin,route)["booking"]==original
        # The owner route remains account-bound even when its old options
        # response arrives after a different user has signed in.
        wrong=browser.new_context()
        credentials,new_id=helper["register"](wrong,origin,"Another account")
        try:
            a=owner.new_page();a.goto(origin+"/booking/"+booking_id+"?lang="+lang,wait_until="networkidle")
            a.locator("#reschedule-booking").click();expect(a.locator("#move-date-toggle")).to_be_visible()
            held=[];a.route("**"+route+"/options",lambda r:held.append(r),times=1)
            current_day=a.locator('[data-move-day][aria-pressed=true]').get_attribute("data-move-day")
            distinct=dates[0] if current_day!=dates[0] else dates[1]
            assert distinct!=current_day
            jump(a,"move",distinct)
            for _ in range(100):
                if held:break
                a.wait_for_timeout(25)
            assert len(held)==1;expect(a.locator("#move-specific-date")).to_be_disabled()
            expect(a.locator("#move-date-jump [role=status]")).to_contain_text(tr("正在加载日期","Loading available dates"))
            expect(a.locator("#move-date-jump [role=status]")).to_be_visible()
            old=held[0].fetch();assert old.ok
            a.evaluate("""()=>{window.oldDateShown=false;new MutationObserver(()=>{if(document.querySelector('[data-move-day][aria-pressed=true]')?.dataset.moveDay!==window.oldDay&&document.querySelector('[data-move-day][aria-pressed=true]'))window.oldDateShown=true}).observe(document,{childList:true,subtree:true});window.oldDay=document.querySelector('[data-move-day][aria-pressed=true]')?.dataset.moveDay;}""")
            assert helper["sign_in"](owner,origin,credentials)==new_id
            with a.expect_response(lambda r:r.url.endswith("/api/me") and r.ok) as verified:held[0].fulfill(response=old)
            assert verified.value.json()["user"]["id"]==new_id
            expect(a.locator("#move-panel")).to_have_count(0)
            assert not a.evaluate("window.oldDateShown")
        finally:wrong.close()
        # The old private key still reads the original record, independently
        # of the account that may now be signed in at another browser.
        assert send(guest,origin,route+"/access",{"key":key},"POST")["booking"]==original
        wrong_result=guest.request.post(origin+route+"/options",headers={"Origin":origin},data={"key":"c"*64,"from":dates[1],"days":7})
        assert wrong_result.status==404
        print(lang,": actual shrunk date range/new host zone require fresh choice; stale visitor and owner replies retired; original booking unchanged",flush=True)
    finally:owner.close();guest.close()

def dst_flow(browser,origin,lang):
    owner=context(browser,(1440,900),lang);guest=context(browser,(390,844),lang)
    try:
        zone="America/New_York";tz=ZoneInfo(zone)
        today=datetime.now(tz).date();start_offset=datetime.combine(today,datetime.min.time(),tzinfo=tz).utcoffset()
        transition=None
        for n in range(1,180):
            date=today+timedelta(days=n)
            before=datetime.combine(date,datetime.min.time(),tzinfo=tz).utcoffset()
            after=datetime.combine(date+timedelta(days=1),datetime.min.time(),tzinfo=tz).utcoffset()
            if before!=after:transition=(date,before<after);break
        # A 180-day booking horizon can very occasionally end just before
        # the next transition. The separate engine tests cover both folds.
        if not transition:
            print(lang,": no New York transition in live 180-day horizon; existing engine transition fixtures apply",flush=True);return
        day,spring=transition;target=day.isoformat()
        helper["register"](owner,origin,"Mina")
        send(owner,origin,"/api/availability",{"timezone":zone,"weekly":[[] for _ in range(7)],"exceptions":[{"date":target,"windows":[["00:30","04:00"]]}],"version":0},"PUT")
        type_id=send(owner,origin,"/api/appointment-types",{"title":"Tea tasting","description":"","duration":30,"step":30,"bufferBefore":0,"bufferAfter":0,"minNotice":0,"horizonDays":180,"dailyLimit":0,"active":True},"POST")["type"]["id"]
        p=guest.new_page();p.goto(origin+"/book/"+type_id+"?lang="+lang,wait_until="networkidle")
        result=jump(p,"booking",target,lambda r:"/api/book/"+type_id+"?" in r.url and r.ok).json()
        expect(p.locator('[data-day="'+target+'"]')).to_have_attribute("aria-pressed","true")
        slots=[s["start"] for s in result["slots"] if s["date"]==target]
        wall=[datetime.fromisoformat(x.replace("Z","+00:00")).astimezone(tz).strftime("%H:%M") for x in slots]
        if spring:
            assert all(not s.startswith("02:") for s in wall)
        else:
            assert wall.count("01:00")==2 and wall.count("01:30")==2
        assert len(set(slots))==len(slots) and inventory(p,slots)
        print(lang,target,"spring gap" if spring else "autumn fold",len(slots),"real UTC choices preserved by direct civil-date navigation",flush=True)
    finally:owner.close();guest.close()

if __name__=="__main__":
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=service["CHROME"])
        for size in ((320,720),(390,844),(834,1194),(1194,834),(1440,900)):
            for lang in ("zh","en"):
                with service["application"]() as origin:run(browser,origin,size,lang)
        for lang in ("zh","en"):
            with service["application"]() as origin:changed_rules(browser,origin,lang)
            with service["application"]() as origin:dst_flow(browser,origin,lang)
        browser.close()
