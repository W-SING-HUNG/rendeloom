"""Exercise private calendar and booking downloads across browser account changes."""
from pathlib import Path
from tempfile import TemporaryDirectory
from datetime import datetime,timedelta,timezone
from secrets import token_hex
from playwright.sync_api import sync_playwright,expect
import os,subprocess,socket,time,urllib.request,shutil

ROOT=Path(__file__).resolve().parents[1]
CHROME=os.environ.get("CHROME_BIN") or shutil.which("google-chrome") or shutil.which("chromium")
assert CHROME,"Set CHROME_BIN to a Chromium executable."
PASSWORD="Private calendar fixture 7831!"
WIDTH=int(os.environ.get("RL_WIDTH","1440"));HEIGHT=int(os.environ.get("RL_HEIGHT","900"))
def iso(value):return value.isoformat(timespec="seconds").replace("+00:00","Z")
with TemporaryDirectory(prefix="rl-private-downloads-") as folder:
    with socket.socket() as sock:sock.bind(("127.0.0.1",0));port=sock.getsockname()[1]
    origin=f"http://127.0.0.1:{port}"
    service=subprocess.Popen(["node","server/start.mjs"],cwd=ROOT,env={**os.environ,"DATABASE_PATH":str(Path(folder)/"local.sqlite"),"HOST":"127.0.0.1","PORT":str(port),"PUBLIC_ORIGIN":origin},stdout=subprocess.DEVNULL)
    try:
        for _ in range(100):
            try:
                if urllib.request.urlopen(origin+"/healthz",timeout=.5).status==200:break
            except OSError:time.sleep(.1)
        else:raise AssertionError("Local server did not start.")
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=CHROME)
            # Synthetic independent fixture accounts; guest receipt is not tied
            # to either registered account or its current session cookie.
            context=browser.new_context(accept_downloads=True,viewport={"width":WIDTH,"height":HEIGHT},timezone_id="UTC",locale="en-US")
            isolated=browser.new_context(accept_downloads=True,timezone_id="UTC",locale="en-US")
            def api(c,path,data=None,status=200,method="POST",expected=None):
                headers={"Origin":origin,"Content-Type":"application/json"}
                if expected is not None:headers.update({"X-RL-Context":"1","X-RL-Expected-Account":expected})
                response=c.request.fetch(origin+path,method=method,data=data,headers=headers)
                assert response.status==status,(path,response.status,response.text()[:150])
                return response
            today=datetime.now(timezone.utc).replace(hour=23,minute=0,second=0,microsecond=0)
            if today<datetime.now(timezone.utc)+timedelta(minutes=5):today+=timedelta(days=1)
            def seed(c,letter):
                user=api(c,"/api/auth/register",{"name":"Download "+letter,"email":letter.lower()+"@example.invalid","password":PASSWORD},201).json()["user"]
                api(c,"/api/busy-blocks",{"title":"PRIVATE_"+letter+"_FIXTURE","timezone":"UTC","start":iso(today),"end":iso(today+timedelta(minutes=25)),"repeatWeeks":1,"repeatCount":1},201)
                return user
            b=seed(isolated,"B");isolated.close()
            a=seed(context,"A")
            # One actual owner appointment and its independent guest key.
            schedule=api(context,"/api/availability",method="GET").json()["schedule"]
            api(context,"/api/availability",{**schedule,"timezone":"UTC","weekly":[[["08:00","20:00"]]]*7},method="PUT")
            typ=api(context,"/api/appointment-types",{"title":"Appointment fixture","description":"Purpose","location":"Meeting room","duration":30,"step":15,"bufferBefore":0,"bufferAfter":0,"minNotice":0,"horizonDays":30,"dailyLimit":0,"active":True},201).json()["type"]
            when=(today+timedelta(days=2)).replace(hour=10)
            key=token_hex(32)
            event=api(context,"/api/book/"+typ["id"],{"name":"Guest fixture","contact":"guest@example.invalid","note":"","start":iso(when),"key":key},201).json()
            bid=event["booking"]["id"];endpoint=f"/api/bookings/{bid}/calendar.ics";receipt=f"/booking/{bid}"
            calendar=context.new_page();owner=context.new_page();guest=context.new_page()
            def show_calendar():
                calendar.goto(origin+"/calendar?lang=en");calendar.locator("#calendar-actions").wait_for()
                if today.month!=datetime.now(timezone.utc).month:
                    calendar.locator("#cal-next").click()
                expect(calendar.locator("body")).to_contain_text("PRIVATE_A_FIXTURE")
                actions=calendar.locator("#calendar-actions")
                if not actions.evaluate("e=>e.open"):actions.locator("summary").click()
                return calendar.locator("#download-calendar")
            def check_download(page,button,expected,url,method,filename,fragment):
                button.focus()
                with page.expect_download() as downloaded, page.expect_response(lambda response:url in response.url and response.request.method==method) as reply:
                    button.press("Enter")
                assert reply.value.ok
                headers=reply.value.request.headers
                assert headers["x-rl-context"]=="1" and headers["x-rl-expected-account"]==expected
                assert reply.value.headers["x-rl-account"]==("none" if expected=="visitor" else expected)
                assert downloaded.value.suggested_filename==filename
                content=downloaded.value.path().read_bytes()
                assert b"BEGIN:VCALENDAR" in content and fragment in content
                expect(button).to_be_focused()
                return content
            button=show_calendar()
            data=check_download(calendar,button,a["id"],"/api/calendar.ics?","GET","rendeloom-calendar.ics",b"PRIVATE_A_FIXTURE")
            assert b"PRIVATE_B_FIXTURE" not in data
            owner.goto(origin+receipt);d=owner.locator("#download-booking");d.wait_for()
            check_download(owner,d,a["id"],endpoint,"GET","rendeloom-appointment.ics",b"Appointment fixture")
            guest.goto(origin+receipt+"#key="+key);d=guest.locator("#download-booking");d.wait_for()
            check_download(guest,d,"visitor",endpoint,"POST","rendeloom.ics",b"Appointment fixture")
            assert not guest.locator("#erase-guest").count()
            # Explicitly wrong, empty or duplicate guest keys cannot fall back
            # to owner privileges even in the owner's authenticated browser.
            bad="0"*64
            with guest.expect_response(lambda r:r.url.endswith("/api/bookings/"+bid+"/access")) as invalid:
                guest.goto(origin+receipt+"#key="+bad)
            assert invalid.value.status==404 and invalid.value.request.headers["x-rl-expected-account"]=="visitor"
            expect(guest.locator("#download-booking")).to_have_count(0)
            for fragment in ["#key=","#key="+key+"&key="+key]:
                guest.goto(origin+receipt+fragment)
                expect(guest.locator("#download-booking")).to_have_count(0)
            guest.goto(origin+receipt+"#key="+key);guest.locator("#download-booking").wait_for()
            # An incomplete or interrupted response is never saved as .ics.
            calendar.bring_to_front()
            bad_downloads=[];calendar.on("download",lambda value:bad_downloads.append(value))
            before=len(bad_downloads)
            intercepted=[]
            def wrong_type(route):
                intercepted.append("html")
                route.fulfill(status=200,headers={"Content-Type":"text/html","X-RL-Account":a["id"]},body="<html>not a calendar</html>")
            calendar.route("**/api/calendar.ics?*",wrong_type,times=1)
            with calendar.expect_response(lambda response:"/api/calendar.ics?" in response.url and response.headers.get("content-type")=="text/html"):
                button.click()
            assert intercepted==["html"]
            expect(button).not_to_have_attribute("aria-busy","true")
            assert len(bad_downloads)==before
            def disconnect(route):
                intercepted.append("abort")
                route.abort("connectionreset")
            calendar.route("**/api/calendar.ics?*",disconnect,times=1)
            with calendar.expect_event("requestfailed",lambda request:"/api/calendar.ics?" in request.url):
                button.click()
            assert intercepted==["html","abort"]
            expect(button).not_to_have_attribute("aria-busy","true")
            assert len(bad_downloads)==before
            check_download(calendar,button,a["id"],"/api/calendar.ics?","GET","rendeloom-calendar.ics",b"PRIVATE_A_FIXTURE")
            # Change the shared session without refreshing earlier pages.
            # A stale click must either be invalidated locally or yield the
            # server's account-context error; it must never save B's bytes.
            api(context,"/api/auth/login",{"email":"b@example.invalid","password":PASSWORD})
            current=context.request.get(origin+"/api/me").json()["user"];assert current["id"]==b["id"]
            seen=[]
            calendar.on("response",lambda reply:seen.append(reply) if "/api/calendar.ics?" in reply.url else None)
            before=len(bad_downloads)
            if button.count() and button.is_visible():button.click()
            calendar.wait_for_timeout(900)
            assert len(bad_downloads)==before
            stale=api(context,"/api/calendar.ics?from="+today.date().isoformat()+"&to="+(today+timedelta(days=1)).date().isoformat()+"&timezone=UTC",None,409,"GET",a["id"])
            assert stale.json()["code"]=="account_context_changed"
            api(context,endpoint,None,409,"GET",a["id"])
            # The independent guest receipt still works with B's unrelated
            # current login. Explicit visitor scope never becomes owner.
            guest.goto(origin+receipt+"#key="+key);d=guest.locator("#download-booking");d.wait_for()
            check_download(guest,d,"visitor",endpoint,"POST","rendeloom.ics",b"Appointment fixture")
            # Mid-flight account switch: hold A's valid binary response after
            # the server reads A, switch to B, then deliver it to the old page.
            api(context,"/api/auth/login",{"email":"a@example.invalid","password":PASSWORD})
            button=show_calendar();before=len(bad_downloads);held=[]
            def delayed(route):
                response=route.fetch()
                assert response.ok and response.headers["x-rl-account"]==a["id"]
                held.append(True)
                api(context,"/api/auth/login",{"email":"b@example.invalid","password":PASSWORD})
                route.fulfill(response=response)
            calendar.route("**/api/calendar.ics?*",delayed,times=1)
            button.press("Enter")
            for _ in range(100):
                calendar.wait_for_timeout(50)
                if held and (not button.count() or button.get_attribute("aria-busy")!="true"):break
            assert held and len(bad_downloads)==before
            # A private subscription URL is a capability, not a public share
            # link. A successful creation may finish after the session changes;
            # its raw token must not be displayed before a live account check.
            api(context,"/api/auth/login",{"email":"a@example.invalid","password":PASSWORD})
            button=show_calendar()
            subscription=calendar.locator("#calendar-subscription")
            if not subscription.evaluate("e=>e.open"):subscription.locator("summary").click()
            subscription.locator("#subscription-form").wait_for()
            generated=[]
            def delayed_subscription(route):
                if route.request.method!="POST":route.continue_();return
                response=route.fetch()
                assert response.status==201 and response.headers["x-rl-account"]==a["id"]
                generated.append(response.json()["path"])
                api(context,"/api/auth/login",{"email":"b@example.invalid","password":PASSWORD})
                route.fulfill(response=response)
            calendar.route("**/api/calendar/subscription",delayed_subscription,times=1)
            subscription.locator("#subscription-form button[type=submit]").click()
            for _ in range(100):
                calendar.wait_for_timeout(50)
                if generated and not subscription.locator('[aria-busy="true"]').count():break
            assert generated
            calendar.wait_for_timeout(500)
            assert not calendar.locator("#subscription-url").count()
            assert generated[0] not in calendar.content()
            assert context.request.get(origin+"/api/calendar/subscription").json()["subscription"] is None
            # A's generation committed; only A can deliberately rotate and
            # obtain a replacement URL. Verify before copying that URL too.
            api(context,"/api/auth/login",{"email":"a@example.invalid","password":PASSWORD})
            button=show_calendar()
            calendar.evaluate("""() => {window.copyProbe=[];Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async text=>{window.copyProbe.push(text);}}});}""")
            subscription=calendar.locator("#calendar-subscription")
            if not subscription.evaluate("e=>e.open"):subscription.locator("summary").click()
            subscription.locator("#subscription-form button[type=submit]").click()
            calendar.locator('dialog[open] button[value=ok]').click()
            copy_button=subscription.locator("#copy-subscription")
            copy_button.wait_for()
            private_url=subscription.locator("#subscription-url").input_value()
            assert private_url.startswith(origin+"/feed/") and private_url.endswith(".ics") and private_url!=origin+generated[0]
            copy_button.click()
            calendar.wait_for_function("url=>window.copyProbe?.length===1&&window.copyProbe[0]===url",arg=private_url)
            api(context,"/api/auth/login",{"email":"b@example.invalid","password":PASSWORD})
            if copy_button.count() and copy_button.is_visible():copy_button.click()
            calendar.wait_for_timeout(800)
            assert calendar.evaluate("window.copyProbe.length")==1
            print(f"{WIDTH}x{HEIGHT}: private calendar and owner/guest appointment downloads: exact filenames and ICS, keyboard focus, explicit account/visitor scope, invalid-key and wrong MIME/network rejection, stale and in-flight account changes, private subscription generation and copy verification; no wrong-account download.",flush=True)
            browser.close()
    finally:
        service.terminate();service.wait(timeout=8)
