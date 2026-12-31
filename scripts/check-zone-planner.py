"""Compare local meeting hours before creating a poll or series."""
import os, runpy, re
from datetime import date,timedelta
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
base=runpy.run_path(str(Path(__file__).with_name("check-candidate-batch.py")))
def check(browser,origin,size,lang,series):
    profile=base["profile"](size,lang)
    if browser.browser_type.name=="firefox":profile.pop("is_mobile",None)
    ctx=browser.new_context(**profile)
    try:
        base["register"](ctx,origin)
        page=ctx.new_page(); page.set_default_timeout(12000)
        errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
        page.goto(origin+("/series/new" if series else "/new")+"?lang="+lang,wait_until="networkidle")
        form=page.locator("form.compose");rows=form.locator(".slot-input")
        form.locator('[name=title]').fill("Cross-region planning")
        before=rows.count()
        expect(form.locator("[data-calendar-check-status]")).to_contain_text("No conflicts found" if lang=="en" else "未发现冲突")
        writes=[];page.on("request",lambda r:writes.append((r.url,r.post_data)) if r.method=="POST" else None)
        trigger=form.locator(".compare-trigger");trigger.focus();trigger.press("Enter")
        d=page.locator("dialog.zone-planner");expect(d).to_be_visible()
        expect(d.locator("#zp-candidate")).to_be_focused()
        local_date=(date.today()+timedelta(days=35))
        local_date+=timedelta(days=(7-local_date.weekday())%7)
        d.locator("#zp-date").fill(local_date.isoformat());d.locator("#zp-time").fill("09:00")
        nepal=next(z for z in d.locator("#zp-picker option").evaluate_all("opts=>opts.map(o=>o.value)") if z in ("Asia/Katmandu","Asia/Kathmandu"))
        d.locator("#zp-picker").select_option(nepal);d.locator("#zp-add").click()
        expect(d.locator("#zp-cards li")).to_have_count(2)
        assert "14:45" in d.locator("#zp-cards li").nth(1).inner_text()
        assert "2 / 2" in d.locator("#zp-status").inner_text() or "2 of 2" in d.locator("#zp-status").inner_text()
        if os.getenv("ZONE_SCREENSHOTS") and lang=="zh" and not series:
            path=Path(os.environ["ZONE_SCREENSHOTS"])/f"zones-{size[0]}.png"
            page.screenshot(path=str(path),animations="disabled")
        d.locator("summary").click()
        d.locator("#zp-to").fill("15:00");d.locator("#zp-to").press("Tab")
        expect(d.locator("#zp-cards li").nth(1)).to_have_attribute("data-fit","false")
        assert d.evaluate("(e)=>e.getBoundingClientRect().width<=innerWidth&&e.scrollWidth<=e.clientWidth+1")
        page.keyboard.press("Escape");expect(d).to_have_count(0);expect(trigger).to_be_focused()
        assert rows.count()==before and not writes
        trigger.click();expect(d.locator("#zp-cards li")).to_have_count(2)
        d.locator("#zp-date").fill(local_date.isoformat());d.locator("#zp-time").fill("09:00")
        action=d.locator("#zp-apply").bounding_box()
        vw,vh=size
        assert action and 0<=action["x"] and action["x"]+action["width"]<=vw+1 and action["y"]+action["height"]<=vh+1,action
        d.locator("#zp-apply").click();expect(d).to_have_count(0);expect(rows).to_have_count(before+1)
        assert rows.last.locator("[name=time]").input_value()=="09:00"
        form.locator(".candidate-batch-feedback button").click();expect(rows).to_have_count(before)
        trigger.click();d.locator("#zp-date").fill(local_date.isoformat());d.locator("#zp-time").fill("09:30")
        d.locator("#zp-apply").click();expect(rows).to_have_count(before+1)
        with page.expect_response(lambda r:r.request.method=="POST" and r.url.endswith("/api/series" if series else "/api/polls")) as saved:
            form.locator('button[type=submit]').last.click()
        assert saved.value.ok,(saved.value.status,saved.value.text())
        assert all(nepal not in str(payload) for url,payload in writes)
        assert not errors,errors
    finally: ctx.close()
def boundaries(browser,origin):
    """Clock transitions, long lists and navigation on a narrow screen."""
    ctx=browser.new_context(viewport={"width":320,"height":710},locale="en-US",timezone_id="UTC",reduced_motion="reduce")
    try:
        base["register"](ctx,origin)
        page=ctx.new_page();page.set_default_timeout(12000)
        page.goto(origin+"/calendar?lang=en");page.goto(origin+"/new?lang=en")
        form=page.locator("form.compose");zone=form.locator("[name=timezone]")
        zone.select_option("America/New_York")
        form.locator(".compare-trigger").click()
        d=page.locator(".zone-planner")
        for date_value,time_value,pattern in [("2031-03-09","02:30","does not exist"),("2031-11-02","01:30","occurs twice|ambiguous|happens twice")]:
            d.locator("#zp-date").fill(date_value);d.locator("#zp-time").fill(time_value)
            expect(d.locator("#zp-status")).to_contain_text(re.compile(pattern,re.I))
            expect(d.locator("#zp-apply")).to_be_disabled();expect(d.locator("#zp-cards li")).to_have_count(0)
        d.locator("#zp-date").fill("2031-03-08");d.locator("#zp-time").fill("23:45")
        for n,z in enumerate(["Europe/Paris","UTC","Asia/Tokyo","Australia/Sydney","Asia/Singapore","Europe/London","Pacific/Auckland"]):
            d.locator("#zp-picker").select_option(z);d.locator("#zp-add").click()
            expect(d.locator("#zp-cards li")).to_have_count(n+2)
        expect(d.locator("#zp-picker")).to_be_disabled()
        first=d.locator("#zp-cards li").first.inner_text()
        assert "23:45" in first and "Mar 8" in first and "Mar 9" in first,first
        assert d.evaluate("e=>e.scrollWidth<=e.clientWidth+1 && e.getBoundingClientRect().right<=innerWidth+1")
        d.locator("#zp-candidate").focus();page.keyboard.press("Shift+Tab")
        expect(d.locator("#zp-apply")).to_be_focused()
        page.keyboard.press("Tab");expect(d.locator("#zp-candidate")).to_be_focused()
        d.locator("summary").click();d.locator("#zp-remove").click()
        expect(d.locator("#zp-cards li")).to_have_count(7);expect(d.locator("#zp-picker")).to_be_enabled()
        d.locator("#zp-from").fill("22:00");d.locator("#zp-from").press("Tab")
        d.locator("#zp-to").fill("02:00");d.locator("#zp-to").press("Tab")
        d.locator(".zp-days [value='6']").check()
        expect(d.locator("#zp-cards li").first).to_have_attribute("data-fit","true")
        page.go_back();expect(d).to_have_count(0)
        page.goto(origin+"/new?lang=en")
        page.locator(".compare-trigger").click();expect(d.locator("#zp-cards li")).to_have_count(1)
    finally:ctx.close()
if __name__=="__main__":
    with base["service"]["application"]() as origin,sync_playwright() as p:
        name=os.getenv("PLANNER_BROWSER","chromium");kind=getattr(p,name)
        args={"headless":True}
        if name=="chromium":args.update(executable_path=base["service"]["CHROME"])
        if os.getenv("BROWSER_BIN"):args["executable_path"]=os.environ["BROWSER_BIN"]
        browser=kind.launch(**args)
        with base["service"]["application"]() as isolated_origin:
            boundaries(browser,isolated_origin)
            for language in ["zh","en"]:
                check(browser,isolated_origin,(320,710),language,False)
            print("PASS 320px zh/en: compare, add, undo and submit",flush=True)
        print("PASS date transitions, 8-zone cap, keyboard, overnight rules, route departure",flush=True)
        for size in [(390,844),(834,1194),(1440,900)]:
            for lang in ["zh","en"]:
                for series in [False,True]:
                    check(browser,origin,size,lang,series)
                    print("PASS",size[0],lang,"series" if series else "poll",flush=True)
        browser.close();print("12",name,"planner flows passed")
