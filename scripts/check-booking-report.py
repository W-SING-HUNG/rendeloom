"""Check an owner's booking report and its private, same-snapshot CSV download."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
from secrets import token_hex
from tempfile import TemporaryDirectory
import csv, os, shutil, socket, sqlite3, subprocess, time, urllib.request
from playwright.sync_api import sync_playwright, expect

ROOT=Path(__file__).resolve().parents[1]
ENGINE=os.getenv("RL_BROWSER","chromium")
BINARY=os.getenv("BROWSER_BIN")
if not BINARY and ENGINE=="chromium":
    BINARY=os.getenv("CHROME_BIN") or shutil.which("google-chrome") or shutil.which("chromium")
REPORT="**/api/bookings/report?*"

def run(browser,origin,db,lang,width,height):
    context=browser.new_context(viewport={"width":width,"height":height},locale=lang,timezone_id="America/New_York",
                                has_touch=width<1000,reduced_motion="reduce",accept_downloads=True)
    page=context.new_page();page.set_default_timeout(15000)
    errors=[];downloads=[];requests=[];page.on("pageerror",lambda e:errors.append(str(e)));page.on("download",lambda d:downloads.append(d))
    page.on("request",lambda request:requests.append(request.url))
    def post(path,data):
        res=context.request.post(origin+path,data=data,headers={"Origin":origin})
        assert res.ok,(path,res.status,res.text());return res.json()
    owner=post("/api/auth/register",{"name":"Example organizer","email":token_hex(6)+"@example.test","password":"Team dates 204! Read only"})["user"]["id"]
    labels=['=review, "spring"',"历史咨询"]
    types=[post("/api/appointment-types",{"title":label,"duration":30,"step":30,"bufferBefore":15,"bufferAfter":15,
        "minNotice":0,"horizonDays":180,"dailyLimit":0,"active":True})["type"]["id"] for label in labels]
    now=datetime.now(timezone.utc)
    future=(now+timedelta(days=2)).replace(hour=15,minute=0,second=0,microsecond=0)
    past=future-timedelta(days=7)
    data=[]
    with sqlite3.connect(db) as sql:
        for n in range(126):
            start=past+timedelta(hours=3*n);end=start+timedelta(minutes=60 if n%3==0 else 30)
            status="cancelled" if n%7==0 else "confirmed"
            name="孙 Elaine" if n==110 else "Synthetic guest"
            contact="desk+55%_tag@example.test" if n==110 else "guest@example.test"
            row=token_hex(16);tid=types[n%2]
            stamp=int(start.timestamp()*1000);until=int(end.timestamp()*1000)
            sql.execute("""INSERT INTO bookings(id,type_id,owner_id,key_hash,title,timezone,start_ms,end_ms,busy_start,busy_end,guest_name,guest_contact,guest_note,created_at,status,cancelled_at,initial_start_ms)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",(row,tid,owner,token_hex(24),"Example session","UTC",stamp,until,stamp-900000,until+900000,name,contact,"secret-note",now.isoformat(),status,now.isoformat() if status=="cancelled" else None,stamp))
            data.append((row,tid,start,end,status))
        sql.execute("UPDATE appointment_types SET archived=1,active=0 WHERE id=?",(types[1],))
    page.goto(origin+"/bookings?lang="+lang)
    rows=page.locator(".work-list-row");expect(rows).to_have_count(50)
    page.locator('[data-book-status="all"]').click();expect(rows).to_have_count(50)
    expect(page.locator('[data-book-status="all"]')).to_have_attribute("aria-pressed","true")
    trigger=page.locator("#booking-report");dialog=page.locator(".booking-report-dialog")
    # Guests and a list-only session don't load report code. If the module
    # itself failed, its retry has a different URL and restores the action.
    assert not any("/booking-report.js" in url for url in requests)
    page.route("**/booking-report.js",lambda route:route.fulfill(status=503,body="Unavailable"))
    trigger.click();expect(page.locator("#toast")).to_contain_text("统计" if lang=="zh" else "reports")
    expect(trigger).to_be_enabled();assert not dialog.count()
    page.unroute("**/booking-report.js")
    # A failed list update may overlap a pending lazy report module.
    # These two independent operations must restore the same report trigger.
    modules=[];lists=[]
    page.route("**/booking-report.js?retry=*",lambda route:modules.append(route))
    page.route("**/api/bookings?*",lambda route:lists.append(route))
    trigger.click()
    for _ in range(200):
        if modules:break
        page.wait_for_timeout(10)
    assert len(modules)==1
    page.locator("#refresh-bookings").click()
    for _ in range(200):
        if lists:break
        page.wait_for_timeout(10)
    assert len(lists)==1
    modules.pop().continue_();expect(trigger).not_to_have_attribute("aria-busy","true")
    assert not dialog.count()
    lists.pop().abort();expect(trigger).to_be_enabled();expect(rows).to_have_count(50)
    page.unroute("**/booking-report.js?retry=*");page.unroute("**/api/bookings?*")
    # Retry a truly failed read without losing the list or creating a file.
    held=[];page.route(REPORT,lambda route:held.append(route));trigger.click();expect(dialog).to_be_visible()
    for _ in range(200):
        if held:break
        page.wait_for_timeout(10)
    assert len(held)==1 and held[0].request.method=="GET"
    expect(dialog.locator("[data-report-download]")).to_be_disabled();held.pop().abort()
    expect(dialog.locator("[data-report-retry]")).to_be_visible();assert not downloads
    page.unroute(REPORT);dialog.locator("[data-report-retry]").click()
    expect(dialog.locator(".booking-report-total strong")).to_have_text("126")
    expect(dialog.locator("[data-report-download]")).to_be_enabled()
    assert page.evaluate("()=>document.documentElement.scrollWidth<=innerWidth+1")
    assert dialog.evaluate("e=>e.scrollWidth<=e.clientWidth+1&&e.getBoundingClientRect().width<=innerWidth")
    b=dialog.locator("[data-report-download]").bounding_box()
    assert b and b["y"]>=0 and b["y"]+b["height"]<=height and b["height"]>=44,b
    shots=os.getenv("RL_BOOKING_REPORT_SHOTS")
    if shots:
        expect(page.locator("#toast")).to_be_empty(timeout=6000)
        Path(shots).mkdir(parents=True,exist_ok=True)
        page.screenshot(path=Path(shots)/(lang+"-"+str(width)+"-report.png"),animations="disabled")
    # Export is explicitly triggered and must still represent the displayed snapshot.
    cancelled=sum(s=="cancelled" for _,_,_,_,s in data);minutes=sum((end-start).total_seconds()/60 for _,_,start,end,s in data if s=="confirmed")
    with sqlite3.connect(db) as sql:
        changed=next(x for x in data if x[-1]=="confirmed")
        sql.execute("UPDATE bookings SET status='cancelled',cancelled_at=? WHERE id=?",(now.isoformat(),changed[0]))
    with page.expect_download() as event:dialog.locator("[data-report-download]").click()
    file=event.value;assert file.failure() is None
    raw=Path(file.path()).read_bytes();assert raw.startswith(b"\xef\xbb\xbf") and raw.endswith(b"\r\n")
    records=list(csv.reader(raw.decode("utf-8-sig").splitlines()))
    assert len(records)==3,len(records)
    header=records[0];detail=records[1:]
    assert all(len(r)==len(header)==16 for r in detail),(header,detail)
    assert sum(int(r[10]) for r in detail)==126
    assert sum(int(r[14]) for r in detail)==cancelled
    assert sum(float(r[15]) for r in detail)==minutes==4320
    assert sum(sum(int(r[i]) for i in (11,12,13,14)) for r in detail)==126
    assert all(r[8].startswith("类型：" if lang=="zh" else "Type: ") for r in detail)
    assert any("=review," in r[8] for r in detail)
    assert not any(v in raw.decode() for v in ("guest@example.test","desk+55%_tag","secret-note","Elaine","孙"))
    # Explicit selection still returns to the original list on close.
    dialog.locator("[data-report-close]").click();expect(dialog).to_have_count(0);expect(trigger).to_be_focused()
    page.locator("#next-bookings").click();expect(rows).to_have_count(50)
    trigger.click();expect(dialog.locator(".booking-report-total strong")).to_have_text("126");dialog.locator("[data-report-close]").click()
    expect(dialog).to_have_count(0);expect(trigger).to_be_focused()
    # Report and export follow the whole applied search, not draft contents or page.
    query=page.locator("#booking-guest-query");query.fill("孙 desk+55%_tag");query.press("Enter");expect(rows).to_have_count(1)
    query.fill("not-applied")
    held=[];page.route(REPORT,lambda route:held.append(route));trigger.click()
    for _ in range(200):
        if held:break
        page.wait_for_timeout(10)
    assert len(held)==1 and held[0].request.method=="POST" and "desk%25" not in held[0].request.url
    assert held[0].request.post_data_json=={"guestSearch":"孙 desk+55%_tag"}
    held.pop().continue_();page.unroute(REPORT)
    expect(dialog.locator(".booking-report-total strong")).to_have_text("1")
    assert page.evaluate("needle=>![location.href,JSON.stringify(history.state),JSON.stringify(localStorage),JSON.stringify(sessionStorage)].some(s=>s.includes(needle))","desk+55%_tag")
    # Another login while the report is open sends a fresh session check,
    # suppresses the previous user's download and clears the old report.
    post("/api/auth/register",{"name":"Other account","email":token_hex(6)+"@example.test","password":"Group dates 135! Private"})
    prior=len(downloads)
    dialog.locator("[data-report-download]").click()
    expect(dialog).to_have_count(0);expect(page.locator(".list-blank")).to_be_visible()
    assert len(downloads)==prior
    assert not errors,errors
    context.close();print(f"{ENGINE} {lang} {width}: 126 booking snapshot, CSV round-trip, partial/failed/other account PASS",flush=True)

if __name__=="__main__":
    with TemporaryDirectory(prefix="booking-report-") as tmp:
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
                    for width,height in ((320,720),(834,1194),(1440,900)):run(browser,origin,db,lang,width,height)
                browser.close()
        finally:
            server.terminate();server.wait(timeout=10)
