"""Copy weekly hours through the organizer UI and verify the guest's real booking slots."""
from datetime import date, timedelta
from pathlib import Path
from secrets import token_hex
import os, runpy, shutil
from playwright.sync_api import expect, sync_playwright

root=Path(__file__).resolve().parents[1]
application=runpy.run_path(str(root/"scripts/check-account-entry.py"))["application"]

def run(browser,origin,width,height,lang):
    ctx=browser.new_context(viewport={"width":width,"height":height},has_touch=width<1000,
        locale="zh-CN" if lang=="zh" else "en-US",timezone_id="UTC",reduced_motion="reduce" if width!=834 else "no-preference")
    guest=browser.new_context()
    pg=ctx.new_page()
    errors=[]; pg.on("pageerror",lambda e: errors.append(str(e)))
    def req(path,method="GET",data=None):
        r=ctx.request.fetch(origin+path,method=method,data=data,headers={"Origin":origin})
        assert r.ok,(path,r.status,r.text())
        return r.json()
    req("/api/auth/register","POST",{"name":"River","email":token_hex(12)+"@example.test",
        "password":"Coastal mornings by the meadow 81"})
    def current(): return req("/api/availability")["schedule"]
    mon=date.today()+timedelta(days=8-date.today().weekday()-1)
    # Always use a future Monday; exercise 24:00, a split day, unchanged destinations and a date exception.
    if mon<=date.today(): mon+=timedelta(days=7)
    assert mon.weekday()==0
    tuesday=(mon+timedelta(days=1)).isoformat()
    wednesday=(mon+timedelta(days=2)).isoformat()
    originally=[["09:00","10:00"]]
    source=[["14:00","15:00"],["23:00","24:00"]]
    initial=current()
    initial.update(timezone="UTC",weekly=[[],source,originally,originally,source,[],[]],
        exceptions=[{"date":wednesday,"windows":[]}])
    req("/api/availability","PUT",initial)
    booking=req("/api/appointment-types","POST",{"title":"Studio hour","duration":30,"step":30,"bufferBefore":0,
        "bufferAfter":0,"minNotice":0,"horizonDays":30,"dailyLimit":0,"active":True})["type"]["id"]
    def slots(d):
        response=guest.request.get(origin+"/api/book/"+booking+"?from="+d+"&days=1")
        assert response.ok
        return [s["start"] for s in response.json()["slots"]]
    def fmt(d,t):return d+"T"+t+":00.000Z"
    before=slots(tuesday)
    assert before==[fmt(tuesday,"09:00"),fmt(tuesday,"09:30")] and not slots(wednesday)
    writes=[];pg.on("request",lambda r:writes.append(r) if r.method=="PUT" and r.url.endswith("/api/availability") else None)
    pg.goto(origin+"/availability?lang="+lang)
    edit=lambda day:pg.locator(f'[data-schedule-edit="week:{day}"]')
    undo=pg.locator("[data-undo-week]")
    dialog=pg.locator(".week-copy-dialog")
    apply=dialog.locator("button[type=submit]")
    copy=pg.locator("[data-copy-week]")
    check=lambda i:dialog.locator(f'input[value="{i}"]')
    def open_copy(day):
        edit(day).click();copy.click();expect(dialog).to_be_visible()
    def apply_to(*days):
        for i in days:check(i).check()
        apply.click();expect(dialog).to_have_count(0);expect(undo).to_be_focused()
    open_copy(1)
    expect(apply).to_be_disabled();expect(check(4)).to_be_disabled()
    assert dialog.locator("input:checked").count()==0 and dialog.locator("input").count()==6
    assert dialog.locator(".week-copy-source").inner_text()=="14:00–15:00 · 23:00–24:00"
    assert all(b["height"]>=44 for b in [x.bounding_box() for x in dialog.locator("label").all()] if b)
    assert dialog.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
    pg.keyboard.press("Escape");expect(dialog).to_have_count(0);expect(copy).to_be_focused()
    copy.press("Enter");check(2).focus();pg.keyboard.press("Space");expect(check(2)).to_be_checked()
    check(3).check()
    caps=os.environ.get("WEEK_COPY_CAPTURES")
    if caps:
        Path(caps).mkdir(parents=True,exist_ok=True)
        pg.screenshot(path=str(Path(caps)/f"copy-{width}-{lang}.png"),animations="disabled")
    apply.click();expect(undo).to_be_focused()
    assert not writes and current()["weekly"][2]==originally and slots(tuesday)==before
    # Preserve a separately changed destination when undoing this bulk action.
    edit(3).click();pg.locator("[data-week] .from").first.fill("13:00");pg.locator("[data-close-schedule-editor]").click()
    undo.click();expect(undo).to_have_count(0);assert "09:00" in edit(2).inner_text() and "13:00" in edit(3).inner_text()
    assert not writes
    # An unfinished source cannot be copied; the source editor and data stay intact.
    edit(1).click();start=pg.locator("[data-week] .from").first;start.fill("25:00");copy.click()
    expect(dialog).to_have_count(0);expect(pg.locator("[data-week] [data-error]")).to_be_visible()
    start.fill("13:30");expect(edit(1)).to_contain_text("13:30–15:00");expect(start).to_be_focused()
    start.fill("14:00");expect(edit(1)).to_contain_text("14:00–15:00");copy.click();expect(dialog).to_be_visible();apply_to(2,3)
    # Navigate within the account before saving: the undo receipt and draft survive.
    pg.locator(".availability-page .page-heading a").first.click()
    pg.go_back();expect(undo).to_be_visible();assert not writes and slots(tuesday)==before
    save=pg.locator("#schedule-form button[type=submit]")
    pg.route("**/api/availability",lambda route:route.abort() if route.request.method=="PUT" else route.continue_())
    save.click();expect(pg.locator("#schedule-form [data-error]")).to_be_visible()
    expect(undo).to_be_visible();assert slots(tuesday)==before
    pg.unroute("**/api/availability")
    with pg.expect_response(lambda r:r.request.method=="PUT" and "/api/availability" in r.url) as response:save.click()
    assert response.value.ok
    expect(undo).to_have_count(0)
    assert current()["weekly"]==[[],source,source,source,source,[],[]]
    assert current()["exceptions"]==initial["exceptions"]
    assert slots(tuesday)==[fmt(tuesday,t) for t in ("14:00","14:30","23:00","23:30")] and not slots(wednesday)
    # An explicitly unavailable source can clear the selected days, also only in draft.
    open_copy(0);apply_to(2);assert current()["weekly"][2]==source
    undo.click();assert "14:00" in edit(2).inner_text()
    # Change route while the native dialog is open: stale controls cannot apply to the next view.
    def nav(path):
        link=pg.locator(f'#workbench-links a[href="{path}"]')
        if not link.is_visible():pg.locator("#workspace-menu").click()
        link.click();pg.wait_for_url("**"+path+"*")
        expect(pg.locator("main")).to_have_attribute("aria-busy","false")
    nav("/dashboard");nav("/availability")
    open_copy(0);pg.go_back();pg.wait_for_url("**/dashboard*")
    expect(dialog).to_have_count(0);expect(pg.locator("main")).to_have_attribute("aria-busy","false")
    assert current()["weekly"][2]==source
    assert len(writes)==2 and not errors,(writes,errors)
    assert pg.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
    # A real second account replaces the session from another tab. Its editor must
    # never inherit the former organizer's open picker, local hours or undo receipt.
    if width==390 and lang=="en":
        nav("/availability");open_copy(0);apply_to(2)
        open_copy(1);check(2).check()
        other=browser.new_context()
        email=token_hex(12)+"@example.test";password="Weekly personal availability by the river 59"
        registered=other.request.post(origin+"/api/auth/register",data={"name":"Birch","email":email,"password":password},headers={"Origin":origin})
        assert registered.ok
        q=ctx.new_page();q.goto(origin+"/login?lang=en")
        q.locator("#auth-email").fill(email);q.locator("#auth-password").fill(password)
        q.locator("#authform [type=submit]").click();q.wait_for_url("**/dashboard*")
        q.close();pg.bring_to_front();expect(pg.locator("#head .avatar")).to_have_text("B")
        expect(dialog).to_have_count(0)
        expect(edit(1)).to_be_visible();expect(undo).to_have_count(0)
        assert "23:00" not in edit(1).inner_text() and current()["version"]==0
        other.close()
    assert not errors,errors
    print(f"{browser.browser_type.name} {width}px {lang}: draft, keyboard, undo, navigation, errors, exceptions and published slots passed",flush=True)
    guest.close();ctx.close()

if __name__=="__main__":
    with application() as origin, sync_playwright() as pw:
        engine=os.environ.get("RL_BROWSER","chromium")
        binary=os.environ.get("BROWSER_BIN")
        if engine=="chromium" and not binary:
            binary=os.environ.get("CHROME_BIN") or shutil.which("google-chrome") or shutil.which("chromium")
        browser=getattr(pw,engine).launch(**({"executable_path":binary} if binary else {}))
        for width,height in ((320,720),(390,844),(834,1194),(1440,900)):
            for lang in ("zh","en"):run(browser,origin,width,height,lang)
        browser.close()
