"""Check booking list feedback during real reads, interruption and retry."""
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from secrets import token_hex
import os
import shutil
import socket
import sqlite3
import subprocess
import time
import urllib.request
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
CHROME = os.environ.get("CHROME_BIN") or shutil.which("chromium") or shutil.which("google-chrome")
PROFILES = ((390, 844), (834, 1194), (1440, 900))
PATTERN = "**/api/bookings?*"
HIT = """e=>{const r=e.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
return r.top>=-1&&r.bottom<=innerHeight+1&&(hit===e||e.contains(hit));}"""

def run(browser, origin, db, lang, width, height):
    ctx = browser.new_context(viewport={"width":width,"height":height}, locale=lang,
                              has_touch=width<1000, reduced_motion="reduce")
    page = ctx.new_page()
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    def post(path,data):
        res=ctx.request.post(origin+path,data=data,headers={"Origin":origin})
        assert res.ok,(path,res.status,res.text())
        return res.json()
    user=post("/api/auth/register",{"name":"Jules","email":token_hex(5)+"@example.test",
          "password":"Local team calendar 327!"})["user"]["id"]
    typ=post("/api/appointment-types",{"title":"Peer review","duration":30,"step":15,
        "bufferBefore":0,"bufferAfter":0,"minNotice":0,"horizonDays":14,"dailyLimit":0,"active":True})["type"]["id"]
    with sqlite3.connect(db) as con:
        for i in range(51):
            t=int(time.time()*1000)+86400000+i*4000000
            con.execute("INSERT INTO bookings (id,type_id,owner_id,key_hash,title,timezone,start_ms,end_ms,busy_start,busy_end,guest_name,guest_contact,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (token_hex(16),typ,user,token_hex(24),"Session "+str(i),"UTC",t,t+1800000,t,t+1800000,
                "Reader","reader@example.test",datetime.now(timezone.utc).isoformat()))

    def visit():
        assert page.goto(origin+"/bookings?lang="+lang).ok
        expect(page.locator(".work-list-row")).to_have_count(50)
    visit()
    held = []
    page.route(PATTERN, lambda route:held.append(route))
    def request(selector, count, active="upcoming"):
        action=page.locator(selector)
        # Deliberately use the keyboard even with an emulated touch viewport.
        action.focus()
        action.press("Enter")
        for _ in range(200):
            if held:break
            page.wait_for_timeout(10)
        assert len(held)==1
        assert action.is_disabled()
        expect(action).to_have_text("加载中…" if lang=="zh" else "Loading…")
        expect(page.locator("#booking-list-status")).to_have_text("正在加载预约…" if lang=="zh" else "Loading bookings…")
        expect(page.locator(".work-list")).to_have_attribute("aria-busy","true")
        assert page.locator('[data-book-status="'+active+'"]').get_attribute("aria-pressed")=="true"
        assert page.locator(".work-list-row").count()==count
        assert page.locator("[data-book-status]:enabled,#prev-bookings:enabled,#next-bookings:enabled").count()==0
        return held.pop()
    def state(selector,count,active="upcoming"):
        action=page.locator(selector)
        expect(action).to_be_enabled()
        expect(page.locator("#booking-list-status")).to_have_text("")
        assert page.locator(".work-list-row").count()==count
        assert page.locator('[data-book-status="'+active+'"]').get_attribute("aria-pressed")=="true"
        assert page.locator(".work-list").get_attribute("aria-busy")!="true"
        assert action.evaluate("e=>e===document.activeElement") and action.evaluate(HIT),selector
    selector='[data-book-status="cancelled"]'
    request(selector,50).abort()
    state(selector,50)
    expect(page.locator("#toast")).to_contain_text("检查" if lang=="zh" else "Unable to connect")
    # A genuine HTTP read completes, but its response indicates a temporary
    # service failure. Preserve the actual response's account-scope headers.
    route=request("#next-bookings",50)
    result=route.fetch()
    route.fulfill(response=result,status=503,json={"error":"暂时无法加载" if lang=="zh" else "Booking list temporarily unavailable"})
    state("#next-bookings",50)
    expect(page.locator("#toast")).to_contain_text("暂时无法加载" if lang=="zh" else "temporarily unavailable")
    route=request("#next-bookings",50)
    result=route.fetch()
    route.fulfill(response=result,json={})
    state("#next-bookings",50)
    expect(page.locator("#toast")).to_contain_text("不完整" if lang=="zh" else "data is incomplete")
    request("#next-bookings",50).continue_()
    expect(page.locator(".work-list-row")).to_have_count(1)
    state("#prev-bookings",1)
    assert page.locator("#next-bookings").is_disabled()
    request("#prev-bookings",1).abort()
    state("#prev-bookings",1)
    request("#prev-bookings",1).continue_()
    expect(page.locator(".work-list-row")).to_have_count(50)
    state("#next-bookings",50)
    # While the read is outstanding, intentionally focus another control:
    # an obsolete action cannot pull focus away from the selected link.
    route=request(selector,50)
    target=page.locator('main a[href="/appointment-types"]')
    target.focus()
    route.abort()
    expect(page.locator(selector)).to_be_enabled()
    assert target.evaluate("e=>e===document.activeElement")
    # A failed request must not show a stale-context error on a new view.
    # Full visit removes previous messages; in-app navigation is used during
    # the pending read and must remain untouched by both kinds of completion.
    for lost in (True,False):
        page.unroute(PATTERN)
        visit()
        page.route(PATTERN,lambda route:held.append(route))
        request_route=request(selector,50)
        response=request_route.fetch() if not lost else None
        target=page.locator('main a[href="/appointment-types"]')
        target.click()
        page.wait_for_url("**/appointment-types")
        page.locator('main[aria-busy=false] h1').wait_for()
        title=page.locator("main h1").inner_text()
        page.locator("main h1").evaluate("e=>{e.tabIndex=-1;e.focus()}")
        old_toast=page.locator("#toast").text_content()
        if lost: request_route.abort()
        else: request_route.fulfill(response=response)
        page.wait_for_timeout(400)
        assert page.locator("main h1").inner_text()==title
        assert page.locator("main h1").evaluate("e=>e===document.activeElement")
        assert page.locator("#toast").text_content()==old_toast
    assert not errors,errors
    ctx.close()
    print(f"{lang}/{width}: interrupted filter, failed page, retry, bounds, deliberate focus and both obsolete reads passed.",flush=True)

if __name__ == "__main__":
    assert CHROME,"Set CHROME_BIN to an installed Chromium executable."
    with TemporaryDirectory(prefix="rendeloom-booking-list-") as tmp:
        db=Path(tmp)/"booking.sqlite"
        with socket.socket() as sock:
            sock.bind(("127.0.0.1",0))
            port=sock.getsockname()[1]
        origin=f"http://127.0.0.1:{port}"
        server=subprocess.Popen(["node","server/start.mjs"],cwd=ROOT,stdout=subprocess.DEVNULL,
          env={**os.environ,"HOST":"127.0.0.1","PORT":str(port),"PUBLIC_ORIGIN":origin,"DATABASE_PATH":str(db)})
        try:
            for _ in range(100):
                try:
                    urllib.request.urlopen(origin+"/healthz",timeout=.4).close()
                    break
                except OSError:time.sleep(.1)
            else:raise RuntimeError("Local service did not start.")
            with sync_playwright() as p:
                browser=p.chromium.launch(executable_path=CHROME)
                for lang in ("zh","en"):
                    for width,height in PROFILES:
                        run(browser,origin,db,lang,width,height)
                browser.close()
        finally:
            server.terminate()
            server.wait(timeout=5)
