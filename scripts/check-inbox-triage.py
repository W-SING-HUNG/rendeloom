"""Exercise notification triage and recovery against a local RendeLoom server."""
from pathlib import Path
from secrets import token_hex
from tempfile import TemporaryDirectory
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

def run(browser, origin, db, lang, width, height):
    ctx = browser.new_context(viewport={"width":width,"height":height}, locale=lang,
                              has_touch=width<1000, reduced_motion="reduce")
    page = ctx.new_page()
    errors = []
    page.on("pageerror",lambda e:errors.append(str(e)))
    def post(path,data):
        r = ctx.request.post(origin+path,data=data,headers={"Origin":origin})
        assert r.ok,(path,r.status,r.text())
        return r.json()
    user = post("/api/auth/register",{"name":"Kai","email":token_hex(6)+"@example.test",
                                      "password":"Calendar reader case 951!"})["user"]["id"]
    group = post("/api/workspaces",{"name":"Community calendar"})["workspace"]["id"]
    now = int(time.time())
    with sqlite3.connect(db) as con:
        # 35 older unread updates, followed by 40 newer read updates.
        con.executemany("""INSERT INTO inbox_items
            (user_id,kind,subject_id,scope_id,action,bucket,created_at,read_at)
            VALUES (?,'workspace',?,?,'member_joined',?,?,?)""",
            ((user,group,group,i,now,None if i<35 else now) for i in range(75)))
    route = origin+"/inbox?lang="+lang
    assert page.goto(route).ok
    rows = page.locator(".inbox-row")
    all_ = page.locator('[data-inbox-view="all"]')
    unread = page.locator('[data-inbox-view="unread"]')
    def count(n):
        expect(page.locator(".inbox-count")).to_have_text(str(n)+(" 条未读" if lang=="zh" else " unread"))
    def key(button):
        button.focus()
        button.press("Enter")
    expect(rows).to_have_count(30)
    expect(page.locator(".is-unread.inbox-row")).to_have_count(0)
    count(35)
    # A filter failure keeps the committed view, list, count, URL and retry target.
    pattern = "**/api/inbox?*view=unread*"
    page.route(pattern,lambda r:r.abort(),times=1)
    key(unread)
    expect(page.locator("#inbox-error")).to_be_visible()
    expect(all_).to_have_attribute("aria-pressed","true")
    expect(unread).to_be_focused()
    assert "view=unread" not in page.url
    expect(rows).to_have_count(30)
    # While a read is pending, keep the old list available without sending a
    # second request; after a failure, respect a deliberate focus change.
    held=[]
    page.route(pattern,lambda r:held.append(r),times=1)
    key(unread)
    expect(page.locator("#inbox-rows")).to_have_attribute("aria-busy","true")
    assert len(held)==1
    expect(unread).to_have_attribute("aria-disabled","true")
    page.locator(".inbox-subject").first.focus()
    held.pop().abort()
    expect(page.locator("#inbox-rows")).to_have_attribute("aria-busy","false")
    expect(page.locator(".inbox-subject").first).to_be_focused()
    key(unread)
    expect(unread).to_have_attribute("aria-pressed","true")
    assert "view=unread" in page.url
    expect(page.locator(".is-unread.inbox-row")).to_have_count(30)
    if shot_dir := os.environ.get("SCREENSHOT_DIR"):
        target = Path(shot_dir)
        target.mkdir(parents=True,exist_ok=True)
        page.screenshot(path=target/f"notifications-unread-{lang}-{width}.png")
    key(page.locator("#inbox-more"))
    expect(rows).to_have_count(35)
    count(35)
    expect(rows.nth(30).locator(".inbox-subject")).to_be_focused()
    assert page.locator("#inbox-more").count()==0
    # A rejected mark cannot silently change visibility; retry moves keyboard
    # focus to the next real row, and the global count agrees with a new read.
    rowid = rows.first.get_attribute("data-notification")
    nextid = rows.nth(1).get_attribute("data-notification")
    action = page.locator('[data-inbox-read="'+rowid+'"]')
    page.route("**/api/inbox/"+rowid+"/read",lambda r:r.fulfill(
        status=503,content_type="application/json",body='{"error":"Temporarily unavailable"}'),times=1)
    key(action)
    expect(page.locator("#inbox-error")).to_be_visible()
    expect(action).to_be_focused()
    count(35)
    key(action)
    expect(rows).to_have_count(34)
    expect(page.locator('[data-inbox-read="'+nextid+'"]')).to_be_focused()
    count(34)
    assert ctx.request.get(origin+"/api/inbox?view=unread").json()["unreadCount"]==34
    assert page.reload().ok
    expect(unread).to_have_attribute("aria-pressed","true")
    count(34)
    key(all_)
    expect(all_).to_have_attribute("aria-pressed","true")
    expect(rows).to_have_count(30)
    assert "view=unread" not in page.url
    newest = rows.first.get_attribute("data-notification")
    key(page.locator('[data-inbox-unread="'+newest+'"]'))
    count(35)
    expect(page.locator('[data-inbox-read="'+newest+'"]')).to_be_focused()
    key(unread)
    expect(unread).to_have_attribute("aria-pressed","true")
    assert rows.first.get_attribute("data-notification")==newest
    key(page.locator("#inbox-read-all"))
    expect(rows).to_have_count(0)
    count(0)
    expect(unread).to_be_focused()
    expect(page.locator(".list-blank h3")).to_have_text("没有未读通知" if lang=="zh" else "No unread notifications")
    # The All view keeps its established focus target: its list remains open.
    key(all_)
    expect(all_).to_have_attribute("aria-pressed","true")
    expect(rows).to_have_count(30)
    key(page.locator('[data-inbox-unread="'+newest+'"]'))
    count(1)
    key(page.locator("#inbox-read-all"))
    count(0)
    expect(rows).to_have_count(30)
    expect(page.locator("#inbox-refresh")).to_be_focused()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert not errors,errors
    ctx.close()
    print(f"{lang}/{width}: hidden unread, filtered paging, failed reads/writes, retry, keyboard, reload, undo and clear passed.",flush=True)

if __name__ == "__main__":
    assert CHROME,"Set CHROME_BIN to an installed Chromium executable."
    with TemporaryDirectory(prefix="rendeloom-inbox-triage-") as tmp:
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
