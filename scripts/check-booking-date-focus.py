"""Keyboard focus stays fully visible in actual booking and rescheduling date strips."""
from datetime import datetime,timedelta,timezone
from pathlib import Path
from zoneinfo import ZoneInfo
import json,os,runpy
from playwright.sync_api import sync_playwright,expect
helper=runpy.run_path(str(Path(__file__).with_name("check-invitation-account-scope.py")));service=helper["service"]
def send(c,origin,path,data=None,method="GET"):return helper["send"](c,origin,path,data,method)

MEASURE="""e=>{
 const strip=e.closest('.booking-days'),r=e.getBoundingClientRect(),s=strip.getBoundingClientRect(),left=s.left+strip.clientLeft,right=left+strip.clientWidth;
 const x=r.left+r.width/2,y=r.top+r.height/2,hit=document.elementFromPoint(x,y);
 return {left:r.left,right:r.right,width:r.width,inside:Math.max(0,Math.min(right,r.right)-Math.max(left,r.left)),
   center:hit===e||e.contains(hit),active:e===document.activeElement,scroll:strip.scrollLeft,pageY:scrollY,pressed:e.getAttribute('aria-pressed')};
}"""
def state(page,attribute):
    return page.locator("["+attribute+"][aria-pressed=true]").get_attribute(attribute)
def visible(page,loc):
    m=loc.evaluate(MEASURE)
    assert m["active"] and m["center"] and m["inside"]>=m["width"]-1,m
    return m
def first_date_tab(page,first):
    page.keyboard.press("Tab")
    # Gecko can include the native horizontal scroll container itself as
    # one focus stop. Do not skip any other element or an actual date.
    if first.evaluate("e=>e.closest('.booking-days')===document.activeElement"):
        page.keyboard.press("Tab")
    assert first.evaluate("e=>e===document.activeElement"),page.evaluate("()=>document.activeElement.outerHTML.slice(0,300)")
def scan(page,attribute,from_next):
    dates=page.locator("["+attribute+"]");n=dates.count();assert n==7
    chosen=state(page,attribute)
    page.locator(from_next).focus();first_date_tab(page,dates.first)
    first=visible(page,dates.first);out=[first]
    for i in range(1,n):
        page.keyboard.press("Tab");out.append(visible(page,dates.nth(i)))
    last=out[-1]
    # No delayed scroll or queued animation changes the current position.
    page.wait_for_timeout(250);assert visible(page,dates.last)==last
    back=[]
    for i in range(n-2,-1,-1):
        page.keyboard.press("Shift+Tab");back.append(visible(page,dates.nth(i)))
    assert all(abs(m["pageY"]-first["pageY"])<=1 for m in out+back)
    assert state(page,attribute)==chosen
    return out,back
def scenario(browser,origin,size,lang,motion,transition_zone=None):
    w,h=size
    kwargs=dict(viewport={"width":w,"height":h},has_touch=w<1440,is_mobile=w<700,locale="en-US" if lang=="en" else "zh-CN",timezone_id="America/New_York",reduced_motion=motion)
    owner=browser.new_context(**kwargs);guest=browser.new_context(**kwargs)
    try:
        _,ownerid=helper["register"](owner,origin,"Mina")
        zone=transition_zone or "America/New_York";tz=ZoneInfo(zone);today=datetime.now(tz).date()
        transition=None
        if transition_zone:
            for n in range(5,173):
                day=today+timedelta(days=n)
                before=datetime.combine(day,datetime.min.time(),tzinfo=tz).utcoffset()
                after=datetime.combine(day+timedelta(days=1),datetime.min.time(),tzinfo=tz).utcoffset()
                if before!=after:transition=(day,before<after);break
            if transition is None:
                print(zone,"no clock change within the live booking horizon; not exercised",flush=True);return
        # Sunday intentionally closed; first week contains a real empty day,
        # other dates have dense candidates and a usable confirmed booking.
        first=send(owner,origin,"/api/availability")["schedule"]
        weekly=[[]]+[[["09:00","17:00"]]]*6
        exceptions=[{"date":transition[0].isoformat(),"windows":[["00:30","04:00"]]}] if transition else []
        send(owner,origin,"/api/availability",{**first,"timezone":zone,"weekly":weekly,"exceptions":exceptions},"PUT")
        typ=send(owner,origin,"/api/appointment-types",{"title":"Tea tasting" if lang=="en" else "茶艺体验","description":"","duration":30,"step":30,"bufferBefore":0,"bufferAfter":0,"minNotice":0,"horizonDays":180,"dailyLimit":0,"active":True},"POST")["type"]["id"]
        base="/api/book/"+typ;slots=send(owner,origin,base)["slots"];assert slots
        # This flow tests the date picker of an existing future booking,
        # not the transition when rescheduling correctly closes at its start.
        # Use an actual offered time with room for all three browser passes.
        future_after=datetime.now(timezone.utc)+timedelta(hours=1)
        slot=next((s for s in slots if datetime.fromisoformat(s["start"].replace("Z","+00:00"))>=future_after),None)
        assert slot is not None,("No offered future slot for the focus fixture",future_after.isoformat())
        key="1"*64
        receipt=send(guest,origin,base,{"start":slot["start"],"name":"Alex","contact":"alex@example.invalid","note":"","key":key},"POST")
        bid=receipt["booking"]["id"];manage="/api/bookings/"+bid
        original=send(owner,origin,manage)["booking"]
        assert original["status"]=="confirmed" and original["start"]==slot["start"]
        for mode,context,path,prefix,attribute,nextid in (
            ("book",guest,"/book/"+typ,"booking","data-day","#week-next"),
            ("guest",guest,receipt["managePath"].split("#")[0],"move","data-move-day","#move-next"),
            ("owner",owner,"/booking/"+bid,"move","data-move-day","#move-next")):
            p=context.new_page();p.set_default_timeout(10000);calls=[];errors=[]
            p.on("request",lambda r:calls.append((r.method,r.url,r.post_data_json if r.method=="POST" else None,r.headers.get("x-rl-expected-account"))) if "/api/book" in r.url else None)
            p.on("pageerror",lambda e:errors.append(str(e)))
            p.goto(origin+path+"?lang="+lang+("#key="+key if mode=="guest" else ""),wait_until="networkidle")
            if mode!="book":
                fixture_now=datetime.now(timezone.utc)
                assert datetime.fromisoformat(original["start"].replace("Z","+00:00"))>fixture_now,(
                    "The fixture booking started during the date-focus scenario",mode,original["start"],fixture_now.isoformat())
                p.locator("#reschedule-booking").click();expect(p.locator("#move-date-toggle")).to_be_visible()
            if transition:
                day,spring=transition;target=(day-timedelta(days=4)).isoformat()
                p.locator("#"+prefix+"-date-toggle").click()
                p.locator("#"+prefix+"-specific-date").fill(target)
                with p.expect_response(lambda r:r.ok and ((mode=="book" and base+"?" in r.url) or (mode!="book" and r.url.endswith(manage+"/options")))) as result:
                    p.locator("#"+prefix+"-date-jump button[type=submit]").click()
                payload=result.value.json();transition_slots=[s for s in payload["slots"] if s["date"]==day.isoformat()]
                times=[datetime.fromisoformat(s["start"].replace("Z","+00:00")).astimezone(tz).strftime("%H:%M") for s in transition_slots]
                assert len(times)==(5 if spring else 9),(zone,times)
                assert len(set(times))==(5 if spring else 7),(zone,times)
                expect(p.locator(f'[{attribute}="{target}"]')).to_have_attribute("aria-pressed","true")
                back_button=p.locator("#change-booking-date" if mode=="book" else "#change-move-date")
                if back_button.is_visible():back_button.click()
                expect(p.locator("#"+prefix+"-date-toggle")).to_be_visible()
            initial=len(calls);out,back=scan(p,attribute,nextid)
            assert len(calls)==initial,"focusing dates made a query"
            assert send(owner,origin,manage)["booking"]==original
            if w<=390 and os.getenv("DATE_FOCUS_SCREENSHOTS"):
                day=p.locator("["+attribute+"]").nth(4 if w==320 else 5)
                # Focus via actual Tab again and capture the formerly clipped position.
                for _ in range(4 if w==320 else 5):p.keyboard.press("Tab")
                visible(p,day)
                p.screenshot(path=str(Path(os.environ["DATE_FOCUS_SCREENSHOTS"])/f"{w}-{lang}-{motion}-{mode}.png"),animations="disabled")
            if transition:
                assert p.locator("["+attribute+"]").nth(4).get_attribute(attribute)==transition[0].isoformat()
                assert out[4]["inside"]>=out[4]["width"]-1
                print(zone,transition[0],lang,mode,"DST",("gap" if transition[1] else "fold"),"slots",len(transition_slots),"fully visible; no new query or mutation",flush=True)
                p.close();continue
            # Keyboard activates the actual empty day only when Enter is pressed.
            dates=p.locator("["+attribute+"]");empty=next(d for d in dates.all() if "0" in d.locator("small").inner_text() and d.locator("small").inner_text().strip().startswith("0"))
            empty_date=empty.get_attribute(attribute);empty.focus();p.keyboard.press("Enter")
            expect(p.locator(f'[{attribute}="{empty_date}"]')).to_have_attribute("aria-pressed","true")
            expect(p.locator(("#times" if mode=="book" else "#move-times")+" .booking-empty")).to_be_visible()
            assert len(calls)==initial and send(owner,origin,manage)["booking"]==original
            # Direct navigation to the last inclusive date leaves a singleton
            # strip. On compact pages return from the time step before tabbing.
            back_button=p.locator("#change-booking-date" if mode=="book" else "#change-move-date")
            if back_button.is_visible():back_button.click()
            toggle=p.locator("#"+prefix+"-date-toggle");toggle.click()
            dateinput=p.locator("#"+prefix+"-specific-date")
            maxdate=dateinput.get_attribute("max");assert maxdate
            dateinput.fill(maxdate)
            with p.expect_response(lambda r:r.ok and ((mode=="book" and base+"?" in r.url) or (mode!="book" and r.url.endswith(manage+"/options")))):
                p.locator("#"+prefix+"-date-jump button[type=submit]").click()
            dates=p.locator("["+attribute+"]");expect(dates).to_have_count(1)
            expect(dates.first).to_have_attribute(attribute,maxdate)
            expect(p.locator(nextid)).to_be_disabled()
            if back_button.is_visible():back_button.click()
            expect(toggle).to_be_visible()
            toggle.focus();first_date_tab(p,dates.first);visible(p,dates.first)
            assert state(p,attribute)==maxdate and not errors
            assert not any(r[0]=="POST" and (r[1].endswith(base) or r[1].endswith("/reschedule")) for r in calls)
            assert send(owner,origin,manage)["booking"]==original
            print(size,lang,motion,mode,": forward+reverse Tab, all 7 focus rects fully visible; original selection/scroll/requests intact; empty/last day and zero mutations",flush=True)
            p.close()
    finally:owner.close();guest.close()

if __name__=="__main__":
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=service["CHROME"])
  for size in ((320,720),(390,844),(834,1194),(1194,834),(1440,900)):
   for lang in ("zh","en"):
    for motion in ("no-preference","reduce"):
     with service["application"]() as origin:scenario(b,origin,size,lang,motion)
  for zone in ("America/New_York","Australia/Sydney"):
   for lang in ("zh","en"):
    with service["application"]() as origin:scenario(b,origin,(320,720),lang,"reduce",zone)
  b.close()
