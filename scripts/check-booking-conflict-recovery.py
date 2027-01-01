"""Exercise real booking conflicts followed by failed and successful inventory reads."""
from datetime import datetime,timedelta,timezone
from pathlib import Path
from secrets import token_hex
from urllib.parse import parse_qs,urlsplit
import os,re,runpy
from playwright.sync_api import sync_playwright,expect
from booking_picker_test import inventory,show_start

helper=runpy.run_path(str(Path(__file__).with_name("check-invitation-account-scope.py")))
service=helper["service"]
send,register=helper["send"],helper["register"]
PROFILES=((320,760),(834,1194),(1440,900))

def run(browser,origin,width,height,lang):
    settings={"viewport":{"width":width,"height":height},"locale":"zh-CN" if lang=="zh" else "en-US",
              "has_touch":width<1000,"timezone_id":"Asia/Shanghai","reduced_motion":"reduce"}
    owner,visitor,rival=[browser.new_context(**settings) for _ in range(3)]
    page=visitor.new_page()
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    def visit(path):
        assert page.goto(origin+path+("?lang="+lang if "?" not in path else "&lang="+lang)).ok
    def appointment():
        creds,uid=register(owner,origin,"Scheduling host")
        today=datetime.now(timezone.utc).date()
        dates=[(today+timedelta(days=n)).isoformat() for n in (2,3,4)]
        send(owner,origin,"/api/availability",{"version":0,"timezone":"UTC","weekly":[[] for _ in range(7)],
            "exceptions":[{"date":d,"windows":[["09:00","11:00"]]} for d in dates]},"PUT")
        result=send(owner,origin,"/api/appointment-types",{"title":"Studio session","description":"A quiet meeting.", "duration":30,"step":30,
            "bufferBefore":0,"bufferAfter":0,"minNotice":0,"horizonDays":14,"dailyLimit":0,"active":True},"POST")
        return result["type"]["id"],dates
    def availability(type_id,date):
        return send(rival,origin,"/api/book/"+type_id+"?from="+date+"&days=1",method="GET")["slots"]
    def reserve(type_id,start):
        key=token_hex(32)
        booking=send(rival,origin,"/api/book/"+type_id,{"key":key,"start":start,"name":"Other visitor","contact":"other@example.test","note":""},"POST")["booking"]
        assert booking["start"]==start
        return booking,key
    def choose_date(date,prefix="booking"):
        attr="data-day" if prefix=="booking" else "data-move-day"
        day=page.locator('['+attr+'="'+date+'"]')
        if not day.is_visible():
            back=page.locator("#change-"+("booking" if prefix=="booking" else "move")+"-date")
            if back.is_visible():back.click()
        day.click()
    def hold(pattern):
        requests=[]
        page.route(pattern,lambda route:requests.append(route),times=1)
        return requests
    def held_request(requests):
        for _ in range(250):
            if requests:break
            page.wait_for_timeout(20)
        assert len(requests)==1
        return requests.pop()
    def reject_submit(path,click,code="slot_unavailable"):
        with page.expect_response(lambda r:r.url.endswith(path) and r.request.method=="POST" and r.status==409) as got:
            click()
        assert got.value.json()["code"]==code
    def details():
        form=page.locator("#guest-booking")
        expect(form).to_be_visible()
        for field,value in (("name","Fictional guest"),("contact","guest@example.test"),("note","Keep my draft")):
            form.locator('[name="'+field+'"]').fill(value)
        return form
    def confirm_move():
        page.locator("#confirm-move").click()
        page.locator('dialog[open] button[value="ok"]').click()
    try:
        type_id,dates=appointment()
        path="/api/book/"+type_id
        p0,p1,p2,p3=[s["start"] for s in availability(type_id,dates[0])]
        visit("/book/"+type_id)
        choose_date(dates[0])
        page.locator("#slot-zone").select_option("America/New_York")
        page.locator('[data-time="'+p0+'"]').click()
        form=details()
        reserve(type_id,p0)
        # Actual rejection, with its subsequent entire availability window
        # refresh stalled and then lost. No stale counts or slots are usable.
        writes=[]
        page.on("request",lambda req:writes.append(req.url) if req.method=="POST" and req.url.endswith(path) else None)
        pending=hold("**"+path+"?*")
        reject_submit(path,lambda:form.locator("[type=submit]").click())
        expect(page.locator("#booking-availability-title")).to_be_visible()
        route=held_request(pending)
        expect(page.locator("#booking-refresh-availability")).to_be_disabled()
        status=page.locator("#booking-availability-detail")
        expect(status).to_have_text("正在刷新可用时间…" if lang=="zh" else "Refreshing available times…")
        expect(status).to_have_attribute("aria-atomic","true")
        assert status.evaluate("e=>!e.closest('[aria-busy=true]')")
        assert page.locator("[data-time],[data-day]").count()==0
        route.abort("failed")
        retry=page.locator("#booking-refresh-availability")
        expect(retry).to_be_enabled();expect(retry).to_be_focused()
        assert page.locator("[data-time],[data-day],#guest-booking").count()==0
        assert len(writes)==1
        if folder:=os.environ.get("SCREENSHOT_DIR"):
            target=Path(folder);target.mkdir(parents=True,exist_ok=True)
            page.screenshot(path=target/f"unavailable-{width}-{lang}.png")
        # Malformed successful HTTP response is not a fresh inventory.
        def malformed(route):
            real=route.fetch();assert real.ok
            route.fulfill(response=real,json={"slots":[]})
        page.route("**"+path+"?*",malformed,times=1)
        retry.click()
        expect(retry).to_be_enabled();expect(retry).to_be_focused()
        assert page.locator("[data-time],[data-day]").count()==0 and len(writes)==1
        # A later read observes the exact real values and original date/zone.
        retry.click()
        expect(page.locator('[data-time="'+p1+'"]')).to_be_visible()
        restored=inventory(page,[p1,p2,p3])
        assert set(restored)=={p1,p2,p3}
        assert page.locator('[data-day="'+dates[0]+'"]').get_attribute("aria-pressed")=="true"
        expect(page.locator("#slot-zone")).to_have_value("America/New_York")
        assert p0 not in [x["start"] for x in availability(type_id,dates[0])]
        show_start(page,restored,p1).click()
        form=page.locator("#guest-booking")
        for field,value in (("name","Fictional guest"),("contact","guest@example.test"),("note","Keep my draft")):
            expect(form.locator('[name="'+field+'"]')).to_have_value(value)
        form.locator("[type=submit]").click()
        page.wait_for_url(re.compile(r"/booking/[a-f0-9]{32}"))
        receipt=page.url
        assert len(writes)==2
        key=parse_qs(urlsplit(receipt).fragment)["key"][0]
        booking_id=urlsplit(receipt).path.rsplit("/",1)[-1]
        booking_path="/api/bookings/"+booking_id
        def read_booking():
            return send(visitor,origin,booking_path+"/access",{"key":key},"POST")["booking"]
        original=read_booking()
        assert original["start"]==p1 and original["status"]=="confirmed"
        # Real rescheduling conflict and failed /options read; the previous
        # reservation is unaffected, and the invalid target cannot be saved.
        page.locator("#reschedule-booking").click()
        choose_date(dates[0],"move")
        page.locator("#move-zone").select_option("America/New_York")
        page.locator('[data-move-slot="'+p2+'"]').click()
        reserve(type_id,p2)
        options_path=booking_path+"/options"
        move_reads=hold("**"+options_path)
        reject_submit(booking_path+"/reschedule",confirm_move)
        options_request=held_request(move_reads)
        expect(page.locator("#move-title")).to_be_visible()
        status=page.locator("#move-availability-detail")
        expect(status).to_have_text("正在刷新预约和可用时间…" if lang=="zh" else "Refreshing booking and availability…")
        expect(status).to_have_attribute("aria-atomic","true")
        assert status.evaluate("e=>!e.closest('[aria-busy=true]')")
        assert page.locator("[data-move-slot],[data-move-day],#confirm-move").count()==0
        options_request.abort("failed")
        move_retry=page.locator("#reload-move")
        expect(move_retry).to_be_enabled()
        assert read_booking()==original
        assert page.locator("[data-move-slot],[data-move-day],#confirm-move").count()==0
        if folder:=os.environ.get("SCREENSHOT_DIR"):
            page.screenshot(path=Path(folder)/f"reschedule-unavailable-{width}-{lang}.png")
        move_retry.click()
        expect(page.locator('[data-move-slot="'+p3+'"]')).to_be_visible()
        restored_move=inventory(page,[p3],"data-move-slot")
        assert set(restored_move)=={p3}
        expect(page.locator("#move-zone")).to_have_value("America/New_York")
        assert page.locator('[data-move-day="'+dates[0]+'"]').get_attribute("aria-pressed")=="true"
        show_start(page,restored_move,p3,"data-move-slot").click()
        confirm_move()
        expect(page.locator("#move-panel")).to_have_count(0)
        updated=read_booking()
        assert updated["id"]==booking_id and updated["start"]==p3 and updated["status"]=="confirmed"
        assert updated["sequence"]==original["sequence"]+1
        assert {s["start"] for s in availability(type_id,dates[0])}=={p1}
        # An interrupted mutation is different from a known rejection.
        # Exercise both a committed-but-lost acknowledgement and an
        # uncommitted interrupted request, using the genuine mutation route.
        page.locator("#reschedule-booking").click()
        choose_date(dates[0],"move")
        mapping=inventory(page,[p1],"data-move-slot")
        show_start(page,mapping,p1,"data-move-slot").click()
        def lose_move(route):
            if lang=="zh":
                result=route.fetch()
                assert result.ok and result.json()["changed"] is True
                if width==834:
                    # A real committed mutation with an incomplete nominal
                    # 2xx reply must still be treated as unknown, not success.
                    route.fulfill(response=result,json={"ok":True})
                    return
            route.abort("failed")
        page.route("**"+booking_path+"/reschedule",lose_move,times=1)
        confirm_move()
        expect(page.locator("#move-outcome-title")).to_be_visible()
        expect(page.locator("#confirm-move")).to_be_enabled()
        expect(page.locator("#download-booking")).to_be_disabled()
        assert page.locator("[data-move-slot],[data-move-day],.receipt-mark").count()==0
        awaiting=read_booking()
        assert awaiting["start"]==(p1 if lang=="zh" else p3)
        assert awaiting["sequence"]==updated["sequence"]+(1 if lang=="zh" else 0)
        same_target=hold("**"+booking_path+"/reschedule")
        confirm_move()
        same_request=held_request(same_target)
        status=page.locator("#move-outcome-detail")
        expect(status).to_have_text("正在核对改期结果…" if lang=="zh" else "Checking the rescheduling result…")
        expect(status).to_have_attribute("aria-atomic","true")
        assert status.evaluate("e=>!e.closest('[aria-busy=true]')")
        expect(page.locator("#confirm-move")).to_be_disabled()
        with page.expect_response(lambda r:r.url.endswith(booking_path+"/reschedule") and r.ok) as replay:
            same_request.continue_()
        assert replay.value.json()["changed"]==(lang=="en")
        expect(page.locator("#move-panel")).to_have_count(0)
        after_replay=read_booking()
        assert after_replay["start"]==p1 and after_replay["id"]==booking_id
        assert after_replay["sequence"]==updated["sequence"]+1
        updated=after_replay
        # A separate browser changes the same booking while an old page is
        # preparing a move. A version conflict is NOT proof that its previous
        # receipt is current. Closing the editor needs a real receipt read.
        page.locator("#reschedule-booking").click()
        choose_date(dates[0],"move")
        target=inventory(page,[p3],"data-move-slot")
        show_start(page,target,p3,"data-move-slot").click()
        external=availability(type_id,dates[2])[0]["start"]
        newer=send(rival,origin,booking_path+"/reschedule",
            {"key":key,"start":external,"sequence":updated["sequence"]},"POST")["booking"]
        assert newer["start"]==external and newer["sequence"]==updated["sequence"]+1
        page.route("**"+options_path,lambda route:route.abort("failed"),times=1)
        reject_submit(booking_path+"/reschedule",confirm_move,"update_conflict")
        expect(page.locator("#reload-move")).to_be_enabled()
        expect(page.locator("#download-booking")).to_be_disabled()
        assert page.locator("#confirm-move,[data-move-slot]").count()==0
        page.route("**"+booking_path+"/access",lambda route:route.abort("failed"),times=1)
        page.locator("#close-move").click()
        expect(page.locator("#reload-move")).to_be_enabled()
        expect(page.locator("#reload-move")).to_be_focused()
        expect(page.locator("#download-booking")).to_be_disabled()
        assert read_booking()==newer
        page.locator("#close-move").click()
        expect(page.locator("#move-panel")).to_have_count(0)
        expect(page.locator("#download-booking")).to_be_enabled()
        assert read_booking()==newer
        # Another device can cancel while no rescheduling picker is open.
        # The first options rejection proves the receipt is stale, even if
        # the follow-up access request is lost.
        cancelled=send(rival,origin,booking_path+"/cancel",{"key":key},"POST")["booking"]
        assert cancelled["status"]=="cancelled"
        page.route("**"+booking_path+"/access",lambda route:route.abort("failed"),times=1)
        reject_submit(options_path,lambda:page.locator("#reschedule-booking").click(),"booking_not_movable")
        expect(page.locator("#reload-move")).to_be_enabled()
        expect(page.locator("#reload-move")).to_be_focused()
        expect(page.locator("#download-booking")).to_be_disabled()
        assert page.locator("#reschedule-booking,#cancel-booking,#confirm-move,[data-move-slot],.receipt-mark").count()==0
        page.locator("#reload-move").click()
        expect(page.locator("#move-panel")).to_have_count(0)
        expect(page.locator("#download-booking")).to_be_enabled()
        expect(page.locator("#download-booking")).to_contain_text("下载取消记录" if lang=="zh" else "Download cancellation")
        assert read_booking()==cancelled
        assert page.locator("#reschedule-booking,#cancel-booking").count()==0
        # A normal 409 (with a healthy replacement read) restores the same
        # date immediately, without making the retry screen a required step.
        q0,q1,q2,q3=[s["start"] for s in availability(type_id,dates[1])]
        visit("/book/"+type_id)
        choose_date(dates[1])
        page.locator('[data-time="'+q0+'"]').click()
        form=details()
        reserve(type_id,q0)
        reject_submit(path,lambda:form.locator("[type=submit]").click())
        expect(page.locator('[data-time="'+q1+'"]')).to_be_visible()
        restored_normal=inventory(page,[q1,q2,q3])
        assert set(restored_normal)=={q1,q2,q3}
        assert page.locator("#booking-refresh-availability").count()==0
        show_start(page,restored_normal,q1).click()
        expect(page.locator("#guest-booking input[name=name]")).to_have_value("Fictional guest")
        if width==320 and lang=="en":
            # Retire a delayed, genuinely successful replacement read when
            # the visitor leaves the page. Going back starts a fresh read.
            reserve(type_id,q1)
            old=hold("**"+path+"?*")
            reject_submit(path,lambda:page.locator("#guest-booking [type=submit]").click())
            obsolete=held_request(old);fresh=obsolete.fetch();assert fresh.ok
            page.locator(".crumb a").click()
            page.wait_for_url(re.compile(r"/(?:\?lang=..)?$"))
            try:obsolete.fulfill(response=fresh)
            except Exception as e:
                assert "intercept" in str(e).lower() or "closed" in str(e).lower(),str(e)
            expect(page.locator("#booking-availability-title")).to_have_count(0)
            page.go_back()
            choose_date(dates[1])
            assert set(inventory(page,[q2,q3]))=={q2,q3}
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        assert not errors,errors
        print(f"{lang}/{width}: real competing bookings, rejected and malformed reads, retained details/date/zone, successful refresh, actual rescheduling, uncertain-write replay, stale and cancelled receipt recovery, normal conflict verified.",flush=True)
    finally:
        owner.close();visitor.close();rival.close()

if __name__=="__main__":
    with service["application"]() as origin, sync_playwright() as p:
        browser=p.chromium.launch(executable_path=service["CHROME"])
        for lang in ("zh","en"):
            for width,height in PROFILES:run(browser,origin,width,height,lang)
        browser.close()
