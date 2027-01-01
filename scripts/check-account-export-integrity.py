"""Actual local account exports: an incomplete stream never becomes a download."""
from contextlib import contextmanager
from datetime import datetime,timedelta,timezone
from pathlib import Path
from secrets import token_hex
from tempfile import TemporaryDirectory
from urllib.request import urlopen
import json,os,runpy,socket,sqlite3,subprocess,time
from playwright.sync_api import sync_playwright,expect

helper=runpy.run_path(str(Path(__file__).with_name("check-invitation-account-scope.py")))
ROOT=Path(__file__).resolve().parents[1]
CHROME=helper["service"]["CHROME"]
PASSWORD=helper["PASSWORD"]

@contextmanager
def application():
    with TemporaryDirectory(prefix="rendeloom-export-integrity-",dir=os.getenv("EXPORT_INTEGRITY_TEMP") or None) as temp:
        database=Path(temp)/"private.sqlite"
        with socket.socket() as sock:
            sock.bind(("127.0.0.1",0));port=sock.getsockname()[1]
        origin=f"http://127.0.0.1:{port}"
        server=subprocess.Popen(["node","server/start.mjs"],cwd=ROOT,env={**os.environ,"HOST":"127.0.0.1","PORT":str(port),
            "PUBLIC_ORIGIN":origin,"DATABASE_PATH":str(database)})
        try:
            for _ in range(100):
                try:
                    if urlopen(origin+"/healthz", timeout=.5).status==200:break
                except OSError:time.sleep(.1)
            else:raise RuntimeError("Local export test server could not start")
            yield origin,database,Path(temp)
        finally:
            server.terminate();server.wait(timeout=8)

def run(browser,origin,database,temp,size,language):
    w,h=size
    context=browser.new_context(viewport={"width":w,"height":h},has_touch=w<1000,is_mobile=w<700,
        locale="zh-CN" if language=="zh" else "en-US",timezone_id="UTC",reduced_motion="reduce",accept_downloads=True)
    guest=browser.new_context()
    try:
        _,owner=helper["register"](context,origin,"Mina")
        def send(path,data=None,method="GET",client=context):
            return helper["send"](client,origin,path,data,method)
        saved=send("/api/availability")["schedule"]
        send("/api/availability",{**saved,"timezone":"UTC","weekly":[[["08:00","18:00"]]]*7,"exceptions":[]},"PUT")
        typ=send("/api/appointment-types",{"title":"茶艺体验" if language=="zh" else "Tea tasting","description":"",
            "duration":30,"step":30,"bufferBefore":0,"bufferAfter":0,"minNotice":0,"horizonDays":30,"dailyLimit":0,"active":True},"POST")["type"]
        day=(datetime.now(timezone.utc)+timedelta(days=3)).replace(hour=9,minute=0,second=0,microsecond=0)
        booking=send("/api/book/"+typ["id"],{"start":day.isoformat(timespec="milliseconds").replace("+00:00","Z"),"name":"Private guest",
            "contact":"private-guest@example.invalid","note":"Private note","key":token_hex(32)},"POST",guest)["booking"]

        # Nonstandard imported TEXT identities exceeding the real reference
        # budget, added only to this synthetic local database. Keep the actual
        # ordinary appointment link and its booking throughout the test.
        imported=["legacy-"+str(i)+"x"*1800000 for i in range(5)]
        with sqlite3.connect(database,timeout=10) as conn:
            conn.execute("PRAGMA foreign_keys=ON")
            for id in imported:
                conn.execute("""INSERT INTO appointment_types(id,owner_id,title,duration,step,buffer_before,buffer_after,min_notice,
                    horizon_days,daily_limit,active,archived,created_at) VALUES(?,?,?,30,30,0,0,0,30,0,0,1,?)""",
                    (id,owner,"Past consultation","2025-06-01T00:00:00Z"))
        page=context.new_page();page.set_default_timeout(15000)
        downloads=[];posts=[];responses=[];errors=[]
        page.on("download",lambda d:downloads.append(d))
        page.on("pageerror",lambda err:errors.append(str(err)))
        page.on("request",lambda r:posts.append(r) if r.url.endswith("/api/account/export") and r.method=="POST" else None)
        page.on("response",lambda r:responses.append(r.status) if r.url.endswith("/api/account/export") else None)
        page.goto(origin+"/account?lang="+language,wait_until="networkidle")
        expect(page.locator("#profile-edit")).to_be_visible()
        form=page.locator("#export-account")
        page.locator("details").filter(has=form).locator("summary").click();expect(form).to_be_visible()
        submit=form.locator('button[type="submit"]')
        def confirm():
            form.locator('input[name="password"]').fill(PASSWORD)
            submit.click()
            page.locator('dialog:modal button[value="ok"]').click()

        confirm()
        error=form.locator("[data-error]")
        expect(error).to_be_visible(timeout=15000)
        message=error.inner_text()
        incomplete="没有收到完整的数据。请重新打开后查看。" if language=="zh" else "The response was incomplete. Reopen the page and try again."
        network="网络连接失败，请检查后再试。" if language=="zh" else "Unable to connect. Check your connection and try again."
        timed_out="连接超时，请检查网络后再试。" if language=="zh" else "The connection timed out. Check your connection and try again."
        # A stream can fail either before response headers or during JSON
        # parsing. Neither path is a save, and neither can download partial data.
        assert message in (incomplete,network),message
        expect(submit).to_be_enabled()
        assert len(posts)==1 and not downloads
        assert page.evaluate("()=>document.documentElement.scrollWidth<=innerWidth+1")
        if os.getenv("EXPORT_INTEGRITY_SCREENSHOTS"):
            error.scroll_into_view_if_needed()
            page.screenshot(path=str(Path(os.environ["EXPORT_INTEGRITY_SCREENSHOTS"])/f"{w}-{language}-failed.png"),animations="disabled")

        with sqlite3.connect(database,timeout=10) as conn:
            conn.execute("PRAGMA foreign_keys=ON")
            conn.executemany("DELETE FROM appointment_types WHERE owner_id=? AND id=?",[(owner,id) for id in imported])
        # A request interrupted before reaching the server is a read failure,
        # not an uncertain save. The user can retry without reloading.
        aborted=[]
        def disconnect(route):
            assert route.request.method=="POST";aborted.append(route.request.post_data_json)
            route.abort("failed")
        page.route("**/api/account/export",disconnect,times=1)
        confirm();expect(error).to_have_text(network);expect(submit).to_be_enabled()
        assert len(posts)==2 and len(aborted)==1 and not downloads

        with page.expect_download(timeout=20000) as file:confirm()
        download=file.value;assert download.suggested_filename=="rendeloom-account.json"
        dest=temp/"account.json";download.save_as(dest)
        raw=dest.read_text();data=json.loads(raw)
        assert [t["id"] for t in data["appointmentTypes"]]==[typ["id"]]
        assert [b["id"] for b in data["appointments"]]==[booking["id"]]
        assert data["appointments"][0]["type_id"]==typ["id"]
        assert not any(v in raw for v in ("Private guest","private-guest@example.invalid","Private note","key_hash"))
        expect(form.locator('input[name="password"]')).to_have_value("")
        expect(submit).to_be_enabled();assert len(downloads)==1 and len(posts)==3

        if w==320:
            # Hold the browser's actual request until its existing 20-second
            # timeout expires. Keep the established duration; no mock clock.
            pending=[]
            page.route("**/api/account/export",lambda route:pending.append(route),times=1)
            confirm()
            expect(error).to_have_text(timed_out,timeout=25000)
            expect(submit).to_be_enabled()
            assert len(pending)==1 and len(posts)==4 and len(downloads)==1
            pending[0].abort("failed")
            with page.expect_download(timeout=20000) as second:confirm()
            assert second.value.suggested_filename=="rendeloom-account.json"
            assert json.loads(second.value.path().read_text())["appointments"]==data["appointments"]
            assert len(posts)==5 and len(downloads)==2
        expected_downloads=len(downloads)

        # A legitimate response that arrives after same-account navigation
        # also cannot trigger a file download on another page.
        def hold_response():
            held=[]
            def hold(route):
                r=route.fetch();assert r.ok and r.headers["x-rl-account"]==owner
                held.append((route,r))
            page.route("**/api/account/export",hold,times=1)
            confirm()
            for _ in range(150):
                if held:break
                page.wait_for_timeout(50)
            assert len(held)==1
            return held[0]
        previous_posts=len(posts)
        delayed,response=hold_response()
        nav=page.locator('#workbench-links a[href="/dashboard"]')
        if not nav.is_visible():page.locator("#workspace-menu").click()
        nav.click();page.wait_for_url("**/dashboard")
        expect(page.locator("main")).to_have_attribute("aria-busy","false")
        delayed.fulfill(response=response)
        page.wait_for_timeout(150)
        assert len(posts)==previous_posts+1 and len(downloads)==expected_downloads
        page.go_back();expect(page.locator("#profile-edit")).to_be_visible()
        if not form.is_visible():page.locator("details").filter(has=form).locator("summary").click()
        expect(form).to_be_visible();expect(submit).to_be_enabled()

        # Delay a successful, authorized response and then really delete that
        # synthetic account. The client's final scope check must not download
        # its old data on the now-signed-out page.
        previous_posts=len(posts)
        delayed,response=hold_response()
        assert len(posts)==previous_posts+1
        send("/api/auth/account",{"password":PASSWORD},"DELETE")
        delayed.fulfill(response=response)
        expect(page.locator("#authform")).to_be_visible(timeout=15000)
        assert send("/api/me")["user"] is None
        page.wait_for_timeout(150)
        assert len(downloads)==expected_downloads and not errors,(len(downloads),errors)
        print(f"{w}px {language}: actual reference overflow -> {message}; pre-header connection failure, {'read timeout, ' if w==320 else ''}direct retry recovered exact JSON, leaving page and account deletion blocked delayed file",flush=True)
    finally:
        context.close();guest.close()

if __name__=="__main__":
    with sync_playwright() as p:
        engine=os.getenv("RL_BROWSER","chromium")
        browser=getattr(p,engine).launch(executable_path=CHROME if engine=="chromium" else None)
        try:
            for size in ((320,720),(834,1194),(1440,900)):
                for lang in ("zh","en"):
                    with application() as (origin,database,temp):run(browser,origin,database,temp,size,lang)
        finally:browser.close()
