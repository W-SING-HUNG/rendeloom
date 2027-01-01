"""Exercise month navigation, distant dates and recovery against a local calendar."""
import calendar
from datetime import date, timedelta, datetime, timezone
from pathlib import Path
from secrets import token_hex
import os, runpy
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
service = runpy.run_path(str(ROOT / "scripts/check-account-entry.py"))
profiles = [(320,760,True,"en"), (390,844,True,"zh"), (768,1024,True,"en"), (1440,900,False,"zh")]
def shift(d, months):
    year, m = divmod(d.year*12 + d.month-1 + months, 12)
    return date(year, m+1, min(d.day, calendar.monthrange(year,m+1)[1]))

def check_agenda_paging(pg, origin, today, lang):
    # Isolate the client pagination boundary without manufacturing hundreds of
    # real bookings. The application still provides the original day ranges.
    def dense(route):
        response=route.fetch(); payload=response.json(); prefix=str(today)
        payload["events"]=[{"id":f"sample-{i:03d}", "kind":"busy", "title":f"Session {i+1}",
            "start":prefix+"T10:00:00.000Z", "end":prefix+"T11:00:00.000Z",
            "url":"/busy" if i!=100 else None} for i in range(205)]
        route.fulfill(response=response,json=payload)
    pg.route("**/api/calendar?*",dense)
    subscriptions=[]
    pg.route("**/api/calendar/subscription",lambda route:subscriptions.append(route),times=1)
    pg.goto(origin+"/calendar?lang="+lang, wait_until="domcontentloaded")
    rows=pg.locator("#calendar-agenda .calendar-event"); more=pg.locator("#more-calendar")
    expect(rows).to_have_count(100)
    first=rows.first.element_handle()
    for index,count in [(100,200),(200,205)]:
        more.focus(); more.press("Enter")
        expect(rows).to_have_count(count); expect(rows.nth(index)).to_be_focused()
        assert first.evaluate("e=>e.isConnected && e===document.querySelector('.calendar-event')")
        assert rows.nth(index).locator("strong").inner_text()==f"Session {index+1}"
        assert rows.nth(index).evaluate("e=>{const r=e.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight}")
        if pg.evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches"):
            assert rows.nth(index).locator(".calendar-event-date").evaluate("e=>e.getAnimations().length===0")
        if index==100:
            assert len(subscriptions)==1
            subscriptions[0].continue_()
            expect(pg.locator("#subscription-form")).to_have_count(1)
            expect(rows.nth(index)).to_be_focused()
            assert first.evaluate("e=>e.isConnected")
        pg.keyboard.press("Tab"); expect(rows.nth(index+1)).to_be_focused()
    expect(more).to_have_count(0)

def run(browser, origin, width, height, touch, lang):
    ctx=browser.new_context(viewport={"width":width, "height":height}, has_touch=touch,
          is_mobile=touch, locale="zh-CN" if lang=="zh" else "en-US", timezone_id="UTC",
          reduced_motion="reduce")
    try:
        pg=ctx.new_page(); errors=[]; reads=[]
        pg.on("pageerror",lambda e:errors.append(str(e)))
        pg.on("request",lambda r:reads.append(r.url) if "/api/calendar?" in r.url else None)
        pg.set_default_timeout(8000)
        headers={"Origin":origin,"X-RL-Language":lang}
        def post(url,obj):
            res=ctx.request.post(origin+url,headers=headers,data=obj)
            assert res.ok,(res.status,res.text())
        post("/api/auth/register", {"name":"Robin", "email":token_hex(8)+"@example.test","password":"Harbour Chimes Seven Cedars 43"})
        today=datetime.now(timezone.utc).date()
        distant=shift(today,2).replace(day=12)
        event_name="季度规划" if lang=="zh" else "Quarterly planning"
        post("/api/busy-blocks", {"title":event_name,"timezone":"UTC","start":str(distant)+"T10:00:00.000Z","end":str(distant)+"T11:00:00.000Z","repeatWeeks":1,"repeatCount":1})
        pg.goto(origin+"/calendar?lang="+lang,wait_until="networkidle")
        selected=pg.locator(".calendar-cell[aria-pressed=true]")
        def chosen(d):
            pg.locator('.calendar-cell[aria-pressed=true][data-day="'+str(d)+'"]').wait_for()
            assert pg.locator("#calendar-agenda-title time").get_attribute("datetime")==str(d)
        tap=lambda x:x.tap() if touch else x.click()
        chosen(today)
        grid=pg.get_by_role("grid"); assert grid.count()==1
        assert grid.locator('button[tabindex="0"]').count()==1
        selected.focus();pg.keyboard.press("Tab")
        assert not pg.evaluate('document.activeElement.closest(".calendar-grid") !== null')
        prev_count=len(reads)
        toggle=pg.locator("#cal-date-toggle"); field=pg.locator("#cal-specific-date");go=pg.locator("#cal-date-form button")
        def open_date():
            tap(toggle)
            assert field.evaluate("el=>el===document.activeElement")
        def check_viewport():
            assert pg.evaluate("document.documentElement.scrollWidth<=innerWidth")
        open_date();check_viewport();field.fill(str(distant));field.press("Escape");chosen(today)
        assert toggle.evaluate("el=>el===document.activeElement")
        open_date();field.fill(str(distant));tap(go);chosen(distant)
        assert pg.locator("#calendar-agenda .calendar-event").inner_text().find(event_name)>=0
        assert len(reads)-prev_count==1,reads
        assert selected.evaluate("el=>el===document.activeElement")
        assert toggle.get_attribute("aria-expanded")=="false"
        check_viewport()
        if path:=os.getenv("CALENDAR_SCREENSHOTS"):
            pg.screenshot(path=str(Path(path)/(f"calendar-{width}.png")),animations="disabled")
        large_year=2032
        open_date();field.fill(f"{large_year}-02-29");tap(go);chosen(date(large_year,2,29))
        cases=[("Shift+PageDown",date(large_year+1,2,28)),("PageUp",date(large_year+1,1,28)),
               ("ArrowDown",date(large_year+1,2,4)),("ArrowUp",date(large_year+1,1,28)),
               ("Home",date(large_year+1,1,24)),("End",date(large_year+1,1,30)),
               ("ArrowLeft",date(large_year+1,1,29)),("ArrowRight",date(large_year+1,1,30))]
        for key,d in cases:
            pg.keyboard.press(key);chosen(d)
            assert selected.evaluate("el=>el===document.activeElement") and grid.locator('button[tabindex="0"]').count()==1
        current=date(large_year+1,1,30)
        # A single unavailable month must not strand the visitor or erase the target date.
        open_date();field.fill(str(distant))
        pg.route("**/api/calendar?*",lambda route:route.abort(),times=1)
        tap(go);expect(field).to_be_enabled();expect(field).to_be_focused()
        chosen(current);assert field.input_value()==str(distant)
        tap(go);chosen(distant)
        assert pg.locator("#calendar-agenda .calendar-event").inner_text().find(event_name)>=0
        tap(pg.locator("#cal-today"));chosen(today)
        if touch:
            chosen_date=shift(today,0).replace(day=2)
            tap(pg.locator(f'[data-day="{chosen_date}"]'));chosen(chosen_date)
        check_agenda_paging(pg,origin,today,lang)
        assert not errors,errors
        print(f"{width}×{height} {lang}: date lookup, daily agenda, pagination focus, keyboard, retry and touch targets passed.",flush=True)
    finally:ctx.close()

if __name__=="__main__":
    with service["application"]() as origin, sync_playwright() as p:
        browser=p.chromium.launch(executable_path=service["CHROME"])
        for profile in profiles:run(browser,origin,*profile)
        browser.close()
