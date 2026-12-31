"""Real local Chromium regression for the English/Chinese experience.

Uses only an ephemeral local SQLite instance and synthetic data. Run alongside
check-viewport.py; CHROME_BIN may identify an existing Chromium executable.
"""
from datetime import datetime, timedelta, timezone
from pathlib import Path
from secrets import token_hex
from urllib.parse import quote, urlparse, parse_qs
import os
import re
import shutil
import socket
import subprocess
import tempfile
import time
import urllib.request
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
WIDTHS = (320, 375, 768, 1440)
PUBLIC = ("/", "/demo", "/login", "/register", "/recover", "/en/guide", "/en/privacy", "/en/terms", "/en/opensource")
PRIVATE = ("/dashboard", "/new", "/series", "/series/new", "/calendar", "/busy", "/inbox",
           "/availability", "/appointment-types", "/bookings", "/account", "/workspaces")
HANI = re.compile(r"[\u3400-\u9fff]")
chrome = os.environ.get("CHROME_BIN") or shutil.which("google-chrome") or shutil.which("chromium")
if not chrome:
    raise SystemExit("Set CHROME_BIN to an installed Chrome/Chromium executable.")

with tempfile.TemporaryDirectory(prefix="rendeloom-bilingual-") as temp:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0)); port = sock.getsockname()[1]
    local = f"http://127.0.0.1:{port}"
    env = {**os.environ, "HOST":"127.0.0.1", "PORT":str(port), "DATABASE_PATH":str(Path(temp)/"local.sqlite"), "PUBLIC_ORIGIN":local}
    server = subprocess.Popen(["node","server/start.mjs"],cwd=ROOT,env=env)
    try:
        for _ in range(100):
            try:
                if urllib.request.urlopen(local+"/healthz",timeout=1).status==200: break
            except OSError: time.sleep(.1)
        else: raise RuntimeError("Local app did not become healthy")
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=chrome,headless=True)
            for width in WIDTHS:
                cfg={"viewport":{"width":width,"height":850},"locale":"zh-CN","timezone_id":"Asia/Shanghai",
                     "reduced_motion":"reduce","has_touch":width<768,"device_scale_factor":1}
                context=browser.new_context(**cfg)
                page=context.new_page()
                errors=[]
                page.on("pageerror",lambda error: errors.append(str(error)))
                def layout(route,pg=page):
                    visible,content=pg.evaluate("() => [document.documentElement.clientWidth,document.documentElement.scrollWidth]")
                    assert visible<=width and content<=visible+1,(width,route,"overflow",visible,content)
                    assert not errors,(width,route,errors)
                def rendered(route,pg=page,lang="en",expect=None):
                    h=pg.get_by_role("heading",level=1)
                    h.wait_for(state="visible")
                    assert h.count()==1,(width,route,"single main heading")
                    assert pg.locator("html").get_attribute("lang")==lang,(width,route,"html language",pg.locator("html").get_attribute("lang"))
                    if expect: assert h.inner_text()==expect,(width,route,h.inner_text())
                    if lang=="en":
                        main=pg.locator("main")
                        alltext=main.inner_text()
                        # Self-naming language options are intentional, not untranslated interface copy.
                        native=main.locator("#subscription-form select[name='locale'] option[value='zh-CN']")
                        if native.count()==1 and native.text_content()=="中文":
                            alltext=alltext.replace("中文","",1)
                        if urlparse(pg.url).path == "/en/guide":
                            switch=main.locator("a.guide-lang[lang='zh-CN'][hreflang='zh-CN']")
                            assert switch.count()==1 and switch.text_content()=="中文",(width,route,"Chinese guide switch")
                            assert switch.evaluate("a=>a.origin===location.origin && a.pathname==='/guide'"),(width,route,"Chinese guide destination")
                            if switch.is_visible():
                                assert alltext.count("中文")==1,(width,route,"unexpected Chinese labels")
                                alltext=alltext.replace("中文","",1)
                        matches=sorted(set(HANI.findall(alltext)))
                        assert not matches,(width,route,"mixed-language main content","".join(matches),alltext[:350])
                        labels=main.locator("[aria-label]").evaluate_all("(elements) => elements.filter(e=>e.getClientRects().length).map(e=>e.getAttribute('aria-label'))")
                        bad=[x for x in labels if HANI.search(x or "")]
                        assert not bad,(width,route,"mixed-language accessible labels",bad[:6])
                    layout(route,pg)
                def check(route,pg=page,lang="en",expect=None):
                    res=pg.goto(local+route,wait_until="networkidle")
                    assert res and res.ok,(width,route,"HTTP response")
                    rendered(route,pg,lang,expect)
                def timezone_sentence(pg,selector,prefix,ending):
                    sentence=pg.locator(selector)
                    sentence.wait_for(state="visible")
                    assert sentence.count()==1,(width,selector,"one time-zone notice")
                    value=sentence.inner_text().strip()
                    assert value.startswith(prefix) and value.endswith(ending),(width,selector,value,ending)
                def date_disclosure(pg,prefix,lang):
                    # Check the newly distinct date-range hint without taking
                    # the first generic hint or ignoring hidden UI content.
                    form=pg.locator("#"+prefix+"-date-jump")
                    control=pg.locator("#"+prefix+"-date-toggle")
                    field=pg.locator("#"+prefix+"-specific-date")
                    limits=pg.locator("#"+prefix+"-date-range")
                    status=form.locator('[role="status"]')
                    for e in (form,control,field,limits,status):
                        assert e.count()==1,(width,prefix,lang,"single date disclosure control")
                    assert control.get_attribute("aria-expanded")=="false"
                    assert control.get_attribute("aria-controls")==prefix+"-date-jump"
                    assert form.is_hidden() and limits.is_hidden() and status.is_hidden()
                    control.focus();control.press("Enter")
                    field.wait_for(state="visible")
                    assert field.evaluate("e=>e===document.activeElement")
                    assert control.get_attribute("aria-expanded")=="true"
                    assert field.get_attribute("type")=="date"
                    assert field.get_attribute("aria-describedby")==prefix+"-date-range"
                    low,high=field.get_attribute("min"),field.get_attribute("max")
                    assert re.fullmatch(r"\d{4}-\d{2}-\d{2}",low or "")
                    assert re.fullmatch(r"\d{4}-\d{2}-\d{2}",high or "") and low<=high
                    zh=lang=="zh-CN"
                    assert pg.locator('label[for="'+prefix+'-specific-date"]').inner_text().strip()==("跳转到日期" if zh else "Go to date")
                    assert form.locator('button[type="submit"]').inner_text().strip()==("前往" if zh else "Go")
                    expected=("可选日期：" if zh else "Date range: ")+low
                    if low!=high:expected+=(" 至 " if zh else " to ")+high
                    assert limits.is_visible() and re.sub(r"\s+"," ",limits.inner_text()).strip()==expected,(width,prefix,lang,limits.inner_text(),expected)
                    assert status.is_hidden() and not status.text_content().strip()
                    # In the compact rescheduling flow the receipt's h1 is
                    # intentionally hidden while the move form is the task.
                    # Verify that actual task's language and accessible labels.
                    assert pg.locator("html").get_attribute("lang")==lang
                    pane=pg.locator(".booking-date-chooser" if prefix=="booking" else ".move-date-chooser")
                    assert pane.count()==1 and pane.is_visible()
                    if not zh:
                        assert not HANI.search(pane.inner_text()),(width,prefix,"mixed-language date disclosure")
                        labels=pane.locator("[aria-label]").evaluate_all("els=>els.filter(e=>e.getClientRects().length).map(e=>e.getAttribute('aria-label'))")
                        assert not any(HANI.search(label or "") for label in labels),(width,prefix,"mixed-language date labels",labels)
                    layout(prefix+" date disclosure",pg)
                    field.press("Escape")
                    assert form.is_hidden() and limits.is_hidden() and status.is_hidden()
                    assert control.get_attribute("aria-expanded")=="false" and control.evaluate("e=>e===document.activeElement")
                    layout(prefix+" date disclosure dismissed",pg)
                def submit(path,data,method="POST"):
                    r=context.request.fetch(local+path,method=method,data=data,headers={"Origin":local,"Content-Type":"application/json","X-RL-Language":"en"})
                    assert r.ok,(width,path,r.status,r.text()[:160])
                    return r.json()

                check("/?lang=en");page.keyboard.press("Tab")
                assert page.locator("a.skip").evaluate("(e)=>e===document.activeElement")
                page.keyboard.press("Enter")
                assert page.evaluate("()=>!!document.activeElement.closest('main')")
                for suite,target in enumerate(("/new","/series/new","/appointment-types")):
                    page.locator(f"[data-suite='{suite}']").click()
                    assert urlparse(page.locator("#hero-start").get_attribute("href")).path==target
                    layout("home product switch")
                for route in PUBLIC[1:]:
                    check(route)
                # A static English guide returns to an English application, even from a Chinese browser locale.
                check("/en/guide")
                assert page.evaluate("()=>localStorage.getItem('rendeloom-language')")=="en"
                # Actual English registration with a recovery confirmation that never prints the private code.
                check("/register?lang=en",expect="Create your account")
                email=f"bilingual-{width}@example.test";password="Bilingual_Viewport-953!"
                page.locator("#authform input[name='name']").fill("Sample organizer")
                page.locator("#authform input[name='email']").fill(email)
                page.locator("#authform input[name='password']").fill(password)
                page.locator("#authform button[type=submit]").click()
                page.get_by_role("heading",name="Save your recovery code",exact=True).wait_for()
                assert page.get_by_role("heading",name="Save your recovery code").evaluate("(e)=>e===document.activeElement")
                page.locator("#saved").click()
                page.wait_for_url("**/dashboard")
                rendered("/dashboard")
                # Seed independent events through real authenticated HTTP, never through mocked application state.
                team=submit("/api/workspaces",{"name":"Community readers"})["workspace"]
                invitation=submit("/api/workspaces/"+team["id"]+"/invites",{"role":"viewer"})
                instant=datetime.now(timezone.utc)+timedelta(days=5)
                starts=[(instant+timedelta(days=i)).isoformat(timespec="seconds").replace("+00:00","Z") for i in range(3)]
                common={"timezone":"UTC","duration":30,"slots":starts,"workspaceId":team["id"]}
                poll=submit("/api/polls",dict(common,title="Weekend meetup"))["poll"]
                series=submit("/api/series",dict(common,title="Reading series",sessionCount=2))
                schedule=submit("/api/availability",{"timezone":"UTC","weekly":[[["00:00","24:00"]]]*7,"exceptions":[],"version":0},method="PUT")["schedule"]
                appointment=submit("/api/appointment-types",{"title":"Reading appointment","description":"A shared conversation","location":"Meeting room","duration":30,
                    "step":15,"bufferBefore":0,"bufferAfter":0,"minNotice":0,"horizonDays":14,"dailyLimit":0,"active":True})["type"]
                path="/api/book/"+appointment["id"]
                date=(datetime.now(timezone.utc)+timedelta(days=2)).date().isoformat()
                slot=context.request.get(local+path+"?from="+date+"&days=1").json()["slots"][0]["start"]
                key=token_hex(32)
                booking=submit(path,{"start":slot,"name":"Sample guest","contact":"bilingual-guest@example.test","note":"An ordinary message","key":key})["booking"]
                busy_date=(datetime.now(timezone.utc)+timedelta(days=3)).date().isoformat()
                submit("/api/busy-blocks",{"title":"Private reading","timezone":"UTC","start":busy_date+"T12:00:00.000Z","end":busy_date+"T13:00:00.000Z","repeatWeeks":1,"repeatCount":1})
                for route in PRIVATE+("/workspaces/"+team["id"],"/p/"+poll["id"],"/s/"+series["id"],"/book/"+appointment["id"]):
                    check(route)
                # Mobile workbench exposes every destination without losing current-page or Escape focus.
                check("/dashboard")
                menu=page.locator("#workspace-menu")
                if menu.is_visible():
                    menu.click()
                    assert menu.get_attribute("aria-expanded")=="true"
                    assert page.locator("#workbench-links a:visible").count()>=10
                    layout("mobile workspace menu")
                    page.locator("#workbench-links a").first.focus()
                    page.keyboard.press("Escape")
                    assert menu.get_attribute("aria-expanded")=="false"
                    assert menu.evaluate("(e)=>e===document.activeElement")
                # Scheduling drafts now retain their actual values through an in-place language switch.
                check("/new")
                title=page.locator("#main input[name='title']")
                title.fill("Unsaved draft")
                dates=page.locator("#main input[name='date']").evaluate_all("els=>els.map(e=>e.value)")
                page.locator("#language-switch").click()
                page.wait_for_url("**/new?lang=zh")
                rendered("translated draft",lang="zh-CN")
                assert not page.get_by_role("dialog").count()
                assert title.input_value()=="Unsaved draft"
                assert page.locator("#main input[name='date']").evaluate_all("els=>els.map(e=>e.value)")==dates
                page.locator("#language-switch").click()
                page.wait_for_url("**/new?lang=en")
                rendered("English draft")
                assert title.input_value()=="Unsaved draft"
                assert page.locator("#main input[name='date']").evaluate_all("els=>els.map(e=>e.value)")==dates
                # A separate account form still asks before discarding unsaved entries, and cancel preserves them.
                check("/account")
                profile=page.locator("#profile-edit input[name='name']")
                original_name=profile.input_value()
                profile.fill("Unsaved profile name")
                page.locator("#language-switch").click()
                dialog=page.get_by_role("dialog",name="Change language?")
                dialog.wait_for()
                assert dialog.evaluate("(e)=>e.contains(document.activeElement)")
                dialog.get_by_role("button",name="Cancel",exact=True).click()
                assert profile.input_value()=="Unsaved profile name"
                page.locator("#language-switch").click()
                page.get_by_role("dialog",name="Change language?").get_by_role("button",name="Change language",exact=True).click()
                page.wait_for_url("**/account?lang=zh")
                rendered("translated account",lang="zh-CN")
                assert profile.input_value()==original_name
                page.locator("#language-switch").click()
                page.wait_for_url("**/account?lang=en")
                rendered("English account")

                # Real read-only subscription: create, no re-display after reload, rotate, revoke.
                check("/calendar")
                form=page.locator("#subscription-form")
                def open_subscription():
                    form.wait_for(state="attached")
                    disclosure=page.locator("#calendar-subscription")
                    if width<=600:
                        assert not disclosure.evaluate("(e)=>e.open")
                        disclosure.locator("summary").click()
                        assert disclosure.evaluate("(e)=>e.open")
                    form.wait_for(state="visible")
                open_subscription()
                form.locator("button[type='submit']").click()
                addr=page.locator("#subscription-url")
                addr.wait_for()
                first=addr.input_value()
                assert re.fullmatch(re.escape(local)+r"/feed/[0-9a-f]{64}\.ics",first)
                feed=context.request.get(first)
                assert feed.ok and "SUMMARY:Busy" in feed.text()
                assert "Private reading" not in feed.text() and "bilingual-guest@example.test" not in feed.text()
                layout("one-time subscription URL")
                check("/calendar")
                open_subscription()
                assert not addr.count()
                form.locator("button[type='submit']").click()
                rotate=page.get_by_role("dialog",name="Rotate URL?")
                rotate.wait_for();rotate.get_by_role("button",name="Rotate",exact=True).click()
                addr.wait_for()
                second=addr.input_value()
                assert second!=first and context.request.get(first).status==404
                assert context.request.get(second).ok
                page.locator("#revoke-subscription").click()
                revoke=page.get_by_role("dialog",name="Revoke subscription?")
                revoke.wait_for();revoke.get_by_role("button",name="Revoke subscription",exact=True).click()
                form.get_by_role("button",name="Create subscription URL").wait_for()
                assert context.request.get(second).status==404

                # Delay a real authenticated calendar response. Controls must serialize
                # navigation; a response arriving after leaving must not redraw the calendar.
                if width==320:
                    held=[]
                    pattern="**/api/calendar?*"
                    def hold_calendar(route):
                        held.append((route,route.fetch()))
                    page.route(pattern,hold_calendar)
                    month_before=page.locator(".calendar-toolbar h2").inner_text()
                    with page.expect_request(pattern):
                        page.locator("#cal-next").click()
                    assert page.locator(".calendar-panel").get_attribute("aria-busy")=="true"
                    assert page.locator("#cal-prev,#cal-next,#cal-today,#cal-zone,[data-day]").evaluate_all("(es)=>es.every(e=>e.disabled)")
                    # A request event may precede the completion of route.fetch().
                    for _ in range(100):
                        if held: break
                        page.wait_for_timeout(20)
                    assert len(held)==1 and held[0][1].ok
                    route,response=held.pop()
                    destination=route.request.url
                    with page.expect_response(lambda r:r.url==destination):
                        route.fulfill(response=response)
                    page.wait_for_function("(previous)=>document.querySelector('.calendar-toolbar h2')?.innerText!==previous && !document.querySelector('#cal-next')?.disabled",arg=month_before)
                    assert page.locator("#cal-next").evaluate("(e)=>e===document.activeElement")
                    with page.expect_request(pattern):
                        page.locator("#cal-prev").click()
                    # A request event may precede the completion of route.fetch().
                    for _ in range(100):
                        if held: break
                        page.wait_for_timeout(20)
                    assert len(held)==1 and held[0][1].ok
                    # SPA route link, not a full-page reload, deliberately leaves fetch in flight.
                    menu=page.locator("#workspace-menu")
                    if menu.is_visible() and menu.get_attribute("aria-expanded")!="true": menu.click()
                    page.get_by_role("navigation",name="Workspace navigation").get_by_role("link",name="Bookings",exact=True).click()
                    page.get_by_role("heading",name="Bookings",exact=True).wait_for()
                    route,response=held.pop()
                    destination=route.request.url
                    with page.expect_response(lambda r:r.url==destination):
                        route.fulfill(response=response)
                    page.wait_for_load_state("networkidle")
                    assert page.get_by_role("heading",name="Bookings",exact=True).is_visible()
                    assert not page.locator(".calendar-panel").count()
                    assert not errors,errors
                    page.unroute(pattern,hold_calendar)
                    print("320px: delayed real calendar response serialized; leaving route prevented obsolete redraw.",flush=True)

                # A guest sees the exact English receipt; switching preserves its private fragment.
                guest=browser.new_context(**cfg)
                g=guest.new_page();g.on("pageerror",lambda error:errors.append(str(error)))
                check("/join/"+invitation["token"]+"?lang=en",g)
                public_booking="/book/"+appointment["id"]
                check(public_booking+"?lang=en",g)
                timezone_sentence(g,".booking-date-pane .panel-heading p","Dates follow the host's time zone: ",".")
                date_disclosure(g,"booking","en")
                check(public_booking+"?lang=zh",g,lang="zh-CN")
                timezone_sentence(g,".booking-date-pane .panel-heading p","日期按发起人时区的日历排列：","。")
                date_disclosure(g,"booking","zh-CN")
                check("/p/"+poll["id"]+"?lang=en",g)
                check("/s/"+series["id"]+"?lang=en",g)
                receipt="/booking/"+booking["id"]
                check(receipt+"?lang=en#key="+key,g,expect="Reading appointment")
                g.locator("#reschedule-booking").click()
                timezone_sentence(g,"#move-panel .move-date-chooser > p.hint","Dates follow the availability time zone: ",".")
                date_disclosure(g,"move","en")
                g.locator("#close-move").click()
                g.locator("#move-panel").wait_for(state="hidden")
                g.locator("#language-switch").click()
                g.wait_for_url(lambda url: url == local+receipt+"?lang=zh#key="+key)
                assert urlparse(g.url).fragment=="key="+key
                rendered("guest receipt zh",g,"zh-CN",expect="Reading appointment")
                g.locator("#reschedule-booking").click()
                timezone_sentence(g,"#move-panel .move-date-chooser > p.hint","日期按规则时区排列：","。")
                date_disclosure(g,"move","zh-CN")
                g.locator("#close-move").click()
                g.locator("#move-panel").wait_for(state="hidden")
                g.locator("#language-switch").click()
                g.wait_for_url(lambda url: url == local+receipt+"?lang=en#key="+key)
                rendered("guest receipt en",g,expect="Reading appointment")
                guest.close()

                # Explicit preferred language on a protected destination wins after login.
                check("/account")
                page.locator("#logout").click()
                page.get_by_role("link",name="Sign in",exact=True).wait_for()
                check("/?lang=zh",lang="zh-CN")
                target=quote("/calendar?lang=en",safe="")
                check("/login?next="+target,lang="zh-CN")
                page.locator("#authform input[name='email']").fill(email)
                page.locator("#authform input[name='password']").fill("WrongPassword-235")
                page.locator("#authform button[type=submit]").click()
                page.locator("#authform .form-error").wait_for(state="visible")
                page.locator("#authform input[name='password']").fill(password)
                page.locator("#authform button[type=submit]").click()
                page.wait_for_url("**/calendar?lang=en")
                rendered("sign-in language continuation")
                assert page.evaluate("()=>localStorage.getItem('rendeloom-language')")=="en"
                print(f"{width}px: English and Chinese public/account/workspace flows, guest secret fragment, real subscription and responsive navigation passed.",flush=True)
                context.close()
            browser.close()
    finally:
        server.terminate()
        try: server.wait(timeout=6)
        except subprocess.TimeoutExpired: server.kill();server.wait()
