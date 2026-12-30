"""Check field-level correction, focus and actual creation for group polls and multi-session series."""
from pathlib import Path
import runpy
from datetime import date, datetime, timedelta, timezone
from secrets import token_hex
from playwright.sync_api import sync_playwright, expect

service=runpy.run_path(str(Path(__file__).with_name("check-account-entry.py")))
def go(browser,origin,w,h,touch,lang,series=False):
    path,form,add_id,lines,api_path,route = (
        ("/series/new","#series-create","#series-add","#series-dates","/api/series","/s/") if series else
        ("/new","#create","#addslot","#date-rows","/api/polls","/p/"))
    ctx=browser.new_context(viewport={"width":w,"height":h},has_touch=touch,is_mobile=touch,
        timezone_id="UTC",locale="en-US" if lang=="en" else "zh-CN",reduced_motion="reduce")
    try:
        r=ctx.request.post(origin+"/api/auth/register",headers={"Origin":origin},data={
            "name":"Robin","email":token_hex(8)+"@example.test","password":"Harbour Chimes Seven Cedars 43"})
        assert r.ok
        pg=ctx.new_page();writes=[];errors=[];pg.set_default_timeout(8000)
        pg.on("request",lambda req:writes.append(req) if req.method=="POST" and req.url.endswith(api_path) else None)
        pg.on("pageerror",lambda e:errors.append(str(e)))
        pg.goto(origin+path+"?lang="+lang,wait_until="networkidle")
        activate=lambda x:x.tap() if touch else x.click()
        title=pg.locator(form+" input[name=title]");title.fill("Autumn reading circle")
        add=pg.locator(add_id);rows=pg.locator(lines+" > .slot-input")
        for _ in range(8-rows.count()):activate(add)
        assert rows.count()==8
        d=lambda i:rows.nth(i).locator("[name=date]")
        t=lambda i:rows.nth(i).locator("[name=time]")
        submit=pg.locator(form+" [type=submit]")
        # Only submission draws attention to an error; ordinary edits do not.
        original=d(7).input_value()
        d(7).fill(d(1).input_value());t(7).fill(t(1).input_value())
        issue=pg.locator("#candidate-issue");assert not issue.count()
        activate(submit)
        expect(t(7)).to_be_focused();expect(t(7)).to_have_attribute("aria-invalid","true")
        expect(t(7)).to_have_attribute("aria-describedby","candidate-issue")
        expect(issue).to_contain_text("2");assert not writes
        assert issue.evaluate("e=>e.closest('.slot-input')===document.activeElement.closest('.slot-input')")
        assert pg.evaluate("document.documentElement.scrollWidth<=innerWidth")
        d(7).fill("2000-01-01");expect(issue).to_have_count(0)
        activate(submit);expect(d(7)).to_be_focused();assert not writes
        d(7).fill(original)
        # A gap in the selected time zone must also identify its own field.
        zone=pg.locator('select[name=timezone]');zone.select_option("America/New_York")
        first=date(datetime.now(timezone.utc).year+1,3,1)
        gap=first+timedelta(days=(6-first.weekday())%7+7)
        d(7).fill(str(gap));t(7).fill("02:30")
        activate(submit);expect(t(7)).to_be_focused();expect(issue).to_be_visible();assert not writes
        zone.select_option("UTC");expect(issue).to_have_count(0)
        d(7).fill(original);t(7).fill("18:00")
        keep=d(4).input_value()
        remove=rows.nth(3).locator(".remove");remove.focus();remove.press("Enter")
        expect(d(3)).to_be_focused();assert d(3).input_value()==keep
        assert rows.count()==7 and title.input_value()=="Autumn reading circle"
        expect(d(3)).to_have_accessible_name(("Candidate date " if lang=="en" else "候选日期 ")+"4")
        if series:
            # Three candidates cannot host five sessions. Adding times keeps the draft.
            for i in range(4):
                activate(rows.last.locator(".remove"))
            count=pg.locator(form+" [name=sessionCount]");count.select_option("5")
            activate(submit);expect(add).to_be_focused();expect(issue).to_contain_text("2")
            assert not writes and rows.count()==3
            for i in range(4):activate(add)
            expect(issue).to_have_count(0)
            assert rows.count()==7
            # All seven start within the same hour; only one session can fit.
            base_date=d(0).input_value()
            for i in range(7):
                d(i).fill(base_date);t(i).fill("10:"+str(i).zfill(2))
            activate(submit);expect(issue).to_be_focused();expect(issue).to_contain_text("1")
            assert not writes
            # A subset may overlap. Five non-overlapping sessions suffice.
            for i,time_value in enumerate(["10:00","10:15","10:30","11:00","12:00","13:00","14:00"]):
                t(i).fill(time_value)
            expect(issue).to_have_count(0)
        activate(submit);pg.wait_for_url("**"+route+"*")
        assert len(writes)==1 and not errors
        identifier=pg.url.split(route)[-1]
        result=ctx.request.get(origin+api_path+"/"+identifier).json()["series" if series else "poll"]
        assert len(result["slots"])==7
        if series:assert result["sessionCount"]==5
        print(f"{path} {lang} {w}×{h}: candidate corrections, keyboard removal and seven-option creation passed.",flush=True)
    finally:ctx.close()

if __name__=="__main__":
    with service["application"]() as base,sync_playwright() as p:
        browser=p.chromium.launch(executable_path=service["CHROME"])
        for profile in [(320,760,True,"en"),(390,844,True,"zh"),(768,1024,True,"en"),(1440,900,False,"zh")]:
            go(browser,base,*profile)
            go(browser,base,*profile,series=True)
        browser.close()

# Candidate editing shares the creation form's correction and scheduling rules.
# Run the published-invitation workflows as part of the same CI entry point.
if __name__ == "__main__":
    for scenario in ("check-candidate-revisions.py", "check-candidate-expiry.py"):
        runpy.run_path(str(Path(__file__).with_name(scenario)), run_name="__main__")
