"""Exercise actual booking administration, local-date queries and retained navigation."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
from secrets import token_hex
from tempfile import TemporaryDirectory
from zoneinfo import ZoneInfo
import os, shutil, socket, sqlite3, subprocess, time, urllib.request
from playwright.sync_api import sync_playwright, expect
ROOT=Path(__file__).resolve().parents[1]
ENGINE=os.getenv("RL_BROWSER","chromium")
BINARY=os.getenv("BROWSER_BIN")
if not BINARY and ENGINE=="chromium":
    BINARY=os.getenv("CHROME_BIN") or shutil.which("google-chrome") or shutil.which("chromium")
ZONE="America/New_York"
PATTERN="**/api/bookings?*"

def run(browser,origin,db,lang,width,height):
    ctx=browser.new_context(viewport={"width":width,"height":height},locale=lang,
                            timezone_id=ZONE,has_touch=width<1000,reduced_motion="reduce")
    page=ctx.new_page();page.set_default_timeout(15000);errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    def post(path,data):
        res=ctx.request.post(origin+path,data=data,headers={"Origin":origin})
        assert res.ok,(path,res.status,res.text());return res.json()
    owner=post("/api/auth/register",{"name":"Schedule keeper","email":token_hex(6)+"@example.test","password":"Team dates 204! Read only"})["user"]["id"]
    types=[post("/api/appointment-types",{"title":title,"duration":30,"step":30,"bufferBefore":0,
        "bufferAfter":0,"minNotice":0,"horizonDays":180,"dailyLimit":0,"active":True})["type"]["id"]
        for title in ("Peer review","Office hours")]
    now=datetime.now(timezone.utc);first=now.replace(hour=2,minute=0,second=0,microsecond=0)+timedelta(days=2)
    starts={}
    with sqlite3.connect(db) as sql:
        def add(name,start,index=0,status="confirmed",end=None):
            stamp=int(start.timestamp()*1000)
            until=int(end.timestamp()*1000) if end else stamp+1800000
            booking=token_hex(16);starts[name]=(booking,start)
            sql.execute("""INSERT INTO bookings(id,type_id,owner_id,key_hash,title,timezone,start_ms,end_ms,busy_start,busy_end,guest_name,guest_contact,created_at,status,cancelled_at,initial_start_ms)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",(booking,types[index],owner,token_hex(24),name,"UTC",stamp,until,stamp,until,"Reader","reader@example.test",now.isoformat(),status,now.isoformat() if status=="cancelled" else None,stamp))
        for i in range(1,61):add("Session "+str(i),first+timedelta(days=i),i%2)
        for i in range(1,4):add("History "+str(i),now-timedelta(days=i))
        add("Meeting underway",now-timedelta(minutes=10),1,end=now+timedelta(minutes=20))
        add("Finished today",now-timedelta(hours=2))
        add("Cancelled ahead",now+timedelta(days=1),1,"cancelled")
        add("Cancelled before",now-timedelta(days=1),0,"cancelled")
        sql.execute("UPDATE bookings SET guest_name=?,guest_contact=? WHERE id=?",("孙 Elaine O'Neil","desk+55%_tag@example.test",starts["Session 55"][0]))
        sql.execute("UPDATE appointment_types SET archived=1, active=0 WHERE id=?",(types[1],))
    page.goto(origin+"/bookings?lang="+lang)
    rows=page.locator(".work-list-row")
    names=lambda:rows.locator(".row-heading").all_text_contents()
    def tab(view):return page.locator('[data-book-status="'+view+'"]')
    def click_tab(view):
        tab(view).focus();tab(view).press("Enter");expect(tab(view)).to_have_attribute("aria-pressed","true")
    expect(rows).to_have_count(50);assert names()[:3]==["Meeting underway","Session 1","Session 2"]
    shots=os.getenv("RL_BOOKINGS_SHOTS")
    def capture(stage):
        if shots:
            Path(shots).mkdir(parents=True,exist_ok=True)
            page.screenshot(path=Path(shots)/(lang+"-"+str(width)+"-"+stage+".png"),animations="disabled")
    capture("home")
    assert ("进行中" if lang=="zh" else "In progress") in rows.first.inner_text()
    query=page.locator("#booking-guest-query");submit=page.locator("#find-guest-bookings")
    show=lambda:expect(page.locator("#clear-guest-search")).to_be_visible()
    assert "Session 55" not in names()
    box=query.bounding_box();assert box and 0<=box["y"]<=height-box["height"] and box["height"]>=44,box
    search_y=box["y"]
    term="孙　DESK+55%_tag";normalized="孙 DESK+55%_tag"
    query.fill(term);held=[];page.route(PATTERN,lambda route:held.append(route));query.press("Enter")
    for _ in range(200):
        if held:break
        page.wait_for_timeout(10)
    assert len(held)==1 and held[0].request.method=="POST"
    assert held[0].request.post_data_json=={"guestSearch":normalized} and "desk" not in held[0].request.url.lower()
    expect(query).to_be_disabled();expect(rows).to_have_count(50);held.pop().abort()
    expect(page.locator("#toast")).to_have_text("网络连接失败，请检查后再试。" if lang=="zh" else "Unable to connect. Check your connection and try again.")
    expect(query).to_be_enabled();expect(query).to_have_value(term);expect(query).to_be_focused();expect(rows).to_have_count(50)
    page.unroute(PATTERN);query.press("Enter");expect(rows).to_have_count(1);show()
    assert names()==["Session 55"];expect(query).to_have_value(normalized);expect(page.locator("#toast")).to_be_empty();capture("guest-result")
    assert page.evaluate("needle=>![location.href,JSON.stringify(history.state),JSON.stringify(localStorage),JSON.stringify(sessionStorage)].some(s=>s.toLowerCase().includes(needle))","55%_tag")
    page.locator("#language-switch").click();expect(query).to_have_value(normalized);assert names()==["Session 55"]
    page.locator("#language-switch").click()
    rows.first.locator("a").click();page.wait_for_url("**/booking/"+starts["Session 55"][0]);page.go_back()
    expect(query).to_have_value(normalized);expect(rows).to_have_count(1);assert names()==["Session 55"]
    query.fill("nonexistentperson");query.press("Enter");expect(page.locator(".list-blank")).to_be_visible()
    page.locator("#clear-guest-search").click();expect(rows).to_have_count(50);expect(query).to_have_value("");expect(query).to_be_focused()
    expect(tab("upcoming")).to_have_attribute("aria-pressed","true")
    assert page.locator("#next-bookings").is_enabled()
    page.locator("#next-bookings").press("Enter");expect(rows).to_have_count(11)
    assert names()==["Session "+str(i) for i in range(50,61)]
    expect(page.locator("#prev-bookings")).to_be_focused()
    page.locator("#prev-bookings").press("Enter");expect(rows).to_have_count(50)
    page.locator("#booking-filters > summary").press("Enter")
    select=page.locator("#booking-filter-type");select.select_option(types[1])
    assert ("已归档" if lang=="zh" else "Archived") in select.locator("option:checked").inner_text()
    # The requested UTC start is actually the previous day in New York.
    target_start=starts["Session 55"][1];target=target_start.astimezone(ZoneInfo(ZONE)).date().isoformat()
    assert target!=target_start.date().isoformat()
    page.locator("#booking-filter-from").fill(target);page.locator("#booking-filter-to").fill(target)
    expect(page.locator("#booking-filter-pending")).not_to_be_empty()
    capture("filters")
    page.locator("#language-switch").click()
    expect(tab("upcoming")).to_have_text("Upcoming" if lang=="zh" else "近期")
    expect(select).to_have_value(types[1]);expect(page.locator("#booking-filter-from")).to_have_value(target)
    expect(page.locator("#booking-filter-pending")).not_to_be_empty();expect(rows).to_have_count(50)
    page.locator("#language-switch").click()
    expect(tab("upcoming")).to_have_text("近期" if lang=="zh" else "Upcoming")
    held=[];page.route(PATTERN,lambda route:held.append(route))
    apply=page.locator("#apply-booking-filters");apply.focus();apply.press("Enter")
    for _ in range(300):
        if held:break
        page.wait_for_timeout(10)
    assert len(held)==1
    assert "timezone=America%2FNew_York" in held[0].request.url
    expect(select).to_be_disabled();expect(rows).to_have_count(50)
    held.pop().abort();expect(apply).to_be_enabled();expect(apply).to_be_focused()
    expect(select).to_have_value(types[1]);expect(page.locator("#booking-filter-from")).to_have_value(target)
    assert not page.locator(".booking-filter-summary").count()
    page.unroute(PATTERN);apply.press("Enter");expect(rows).to_have_count(1);assert names()==["Session 55"]
    expect(page.locator("#booking-filter-pending")).to_be_empty()
    expect(page.locator(".booking-filter-summary")).to_contain_text("Office hours")
    capture("result")
    detail=rows.first.locator("a");detail.focus();detail.press("Enter")
    page.wait_for_url("**/booking/"+starts["Session 55"][0]);expect(page.locator("main h1")).to_have_text("Session 55")
    page.go_back();expect(rows).to_have_count(1);assert names()==["Session 55"]
    expect(rows.first.locator("a")).to_be_focused()
    expect(page.locator("#booking-filter-from")).to_have_value(target)
    click_tab("past");expect(page.locator(".list-blank")).to_be_visible()
    # Clear both dates and type as a single applied query; history includes
    # meetings ending at or before the read instant, never cancelled bookings.
    page.locator("#clear-booking-filters").press("Enter");expect(rows).to_have_count(4)
    assert names()==["Finished today","History 1","History 2","History 3"]
    click_tab("cancelled");expect(rows).to_have_count(2);assert names()==["Cancelled ahead","Cancelled before"]
    click_tab("all");expect(rows).to_have_count(50);assert names()[0]=="Session 60"
    page.locator("#refresh-bookings").focus();page.locator("#refresh-bookings").press("Enter")
    expect(page.locator("#refresh-bookings")).to_be_enabled();expect(page.locator("#refresh-bookings")).to_be_focused()
    page.locator("#booking-filter-from").fill("2027-03-01");page.locator("#booking-filter-to").fill("2027-02-01")
    apply.press("Enter");expect(page.locator("#booking-filters-form [data-error]")).to_be_visible()
    assert names()[0]=="Session 60"
    assert page.evaluate("()=>document.documentElement.scrollWidth<=innerWidth+1")
    for selector in ("#apply-booking-filters","#clear-booking-filters",'[data-book-status="upcoming"]'):
        box=page.locator(selector).bounding_box();assert box and box["height"]>=43.5 and box["width"]>=43.5,(selector,box)
    # Filtering is read-only. Leaving from incomplete query inputs does not
    # present a confirmation about edits to the account or schedule.
    page.locator('main a[href="/appointment-types"]').click()
    page.wait_for_url("**/appointment-types");assert not page.locator("dialog[open]").count()
    page.go_back();expect(rows).to_have_count(50);assert names()[0]=="Session 60"
    page.locator("#clear-booking-filters").press("Enter");expect(page.locator("#booking-filter-from")).to_have_value("")
    # A history entry must not restore the previous account's filter, record,
    # or cursor after the same browser changes to another account.
    select.select_option(types[1]);apply.press("Enter");expect(page.locator(".booking-filter-summary")).to_contain_text("Office hours")
    query.fill(" ELaiNE ");query.press("Enter");expect(rows).to_have_count(1);assert names()==["Session 55"]
    rows.first.locator("a").click();page.wait_for_url("**/booking/*");expect(page.locator("main h1")).to_have_text("Session 55")
    post("/api/auth/register",{"name":"Different owner","email":token_hex(6)+"@example.test","password":"Group dates 135! Private"})
    page.go_back();expect(page.locator(".list-blank")).to_be_visible()
    expect(tab("upcoming")).to_have_attribute("aria-pressed","true")
    expect(select).to_have_value("");expect(query).to_have_value("");assert not page.locator(".booking-filter-summary").count()
    assert not page.locator("main").get_by_text("Office hours",exact=True).count()
    assert not errors,errors
    ctx.close();print(f"{ENGINE} {lang} {width}: guest search at y={search_y:.0f}, full-list result, weak network, account changes, dates and pagination PASS",flush=True)

if __name__=="__main__":
    with TemporaryDirectory(prefix="booking-admin-") as tmp:
        db=Path(tmp)/"booking.sqlite"
        with socket.socket() as sock:sock.bind(("127.0.0.1",0));port=sock.getsockname()[1]
        origin=f"http://127.0.0.1:{port}"
        server=subprocess.Popen(["node","server/start.mjs"],cwd=ROOT,stdout=subprocess.DEVNULL,
            env={**os.environ,"HOST":"127.0.0.1","PORT":str(port),"PUBLIC_ORIGIN":origin,"DATABASE_PATH":str(db)})
        try:
            for _ in range(100):
                try:urllib.request.urlopen(origin+"/healthz",timeout=.4).close();break
                except OSError:time.sleep(.1)
            else:raise RuntimeError("Local service did not start")
            with sync_playwright() as pw:
                browser=getattr(pw,ENGINE).launch(**({"executable_path":BINARY} if BINARY else {}))
                for lang in ("zh","en"):
                    for width,height in ((320,720),(834,1194),(1440,900)):
                        run(browser,origin,db,lang,width,height)
                browser.close()
        finally:
            server.terminate();server.wait(timeout=5)
