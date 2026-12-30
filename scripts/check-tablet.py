"""Responsive touch regression on real Chromium using an isolated local server."""
from pathlib import Path
from tempfile import TemporaryDirectory
from secrets import token_hex
from playwright.sync_api import sync_playwright
from booking_picker_test import api_starts, inventory, show_start
from datetime import datetime, timedelta, timezone
import subprocess, os, socket, time, shutil, urllib.request, json

ROOT = Path(__file__).resolve().parents[1]
TABLETS = ((768,1024),(834,1194),(1024,768),(1180,820))
BASELINES = ((390,844),(844,390),(1440,900))
chrome = os.environ.get("CHROME_BIN") or shutil.which("google-chrome") or shutil.which("chromium")
if not chrome:
    raise SystemExit("Set CHROME_BIN to an installed Chrome/Chromium.")
with TemporaryDirectory(prefix="rendeloom-tablet-") as temp:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0));port=sock.getsockname()[1]
    local=f"http://127.0.0.1:{port}"
    server=subprocess.Popen(["node","server/start.mjs"],cwd=ROOT,env={**os.environ,"PORT":str(port),"HOST":"127.0.0.1",
        "DATABASE_PATH":str(Path(temp)/"local.sqlite"),"PUBLIC_ORIGIN":local})
    try:
        for _ in range(100):
            try:
                if urllib.request.urlopen(local+"/healthz",timeout=.5).status==200:break
            except OSError:time.sleep(.1)
        else:raise RuntimeError("Local app did not become healthy")
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=chrome,headless=True)
            for lang in ("en","zh"):
                for w,h in TABLETS+(BASELINES if lang=="en" else ()):
                    tablet=(w,h) in TABLETS
                    touch=w!=1440
                    ctx=browser.new_context(viewport={"width":w,"height":h},has_touch=touch,
                        is_mobile=touch,device_scale_factor=2 if touch else 1,
                        locale="en-US" if lang=="en" else "zh-CN",timezone_id="Asia/Shanghai",reduced_motion="reduce")
                    page=ctx.new_page()
                    errors=[]
                    page.on("pageerror",lambda error:errors.append(str(error)))
                    headers={"Origin":local,"Content-Type":"application/json","X-RL-Language":"en" if lang=="en" else "zh-CN"}
                    def request(path,data,method="POST"):
                        r=ctx.request.fetch(local+path,method=method,data=data,headers=headers)
                        assert r.ok,(w,h,lang,path,r.status,r.text()[:120])
                        return r.json()
                    request("/api/auth/register",{"name":"Tablet organizer","email":f"tablet-{lang}-{w}-{token_hex(4)}@example.test","password":"Tablet-Exercise-Only-952"})
                    def tap(locator):
                        if touch:locator.tap()
                        else:locator.click()
                    def layout(label,width=None):
                        width=width or w
                        cw,sw=page.evaluate("()=>[document.documentElement.clientWidth,document.documentElement.scrollWidth]")
                        assert cw==width and sw<=cw+1,(w,h,lang,label,cw,sw)
                        assert not errors,(w,h,lang,label,errors)
                    def visit(path):
                        res=page.goto(local+path+("?lang="+lang),wait_until="networkidle")
                        assert res and res.ok
                        page.locator("main h1").wait_for()
                        assert page.locator("html").get_attribute("lang")==("en" if lang=="en" else "zh-CN")
                        assert page.evaluate("()=>matchMedia('(pointer:coarse)').matches")==touch
                        layout(path)
                    measured={}
                    def sizes(label,selector,enhanced=True):
                        target=page.locator(selector)
                        dims=target.evaluate_all("""es=>es.filter(e=>e.getClientRects().length).map(e=>{const r=e.getBoundingClientRect();return [Math.round(r.width*10)/10,Math.round(r.height*10)/10]})""")
                        assert dims,(w,h,lang,label,"no visible controls")
                        minima=tuple(min(d[i] for d in dims) for i in (0,1))
                        measured[label]=minima
                        # Dense phone calendar cells may be smaller than a 44px tablet target.
                        floor=44 if tablet and enhanced else 24
                        assert all(x>=floor-.25 for x in minima),(w,h,lang,label,"small touch targets",minima,floor)
                    def compose_geometry(label):
                        rows=page.locator("main form.compose .slot-input").evaluate_all("""es=>es.map(row=>{
                          const panel=row.closest('.panel').getBoundingClientRect(),r=row.getBoundingClientRect(),controls=[...row.querySelectorAll('input,button')].map(c=>c.getBoundingClientRect());
                          return {width:r.width,panelWidth:panel.width,outsideRight:Math.max(0,...controls.map(c=>c.right-panel.right)),outsideLeft:Math.max(0,...controls.map(c=>panel.left-c.left))};
                        })""")
                        assert rows and all(r["outsideRight"]<=1 and r["outsideLeft"]<=1 for r in rows),(w,h,lang,label,"time controls outside parent card",rows)
                        sizes(label+" slot remove","main form.compose .slot-input button")
                    for route in ("/new","/series/new"):
                        visit(route)
                        compose_geometry(route)
                        if w==834:
                            title=page.locator("main form.compose input[name=title]")
                            date=page.locator("main form.compose .slot-input input[type=date]").first
                            time_field=page.locator("main form.compose .slot-input input[type=time]").first
                            tap(title);title.fill("Orientation draft stays")
                            date.fill((datetime.now(timezone.utc)+timedelta(days=12)).date().isoformat());time_field.fill("18:45")
                            values=(title.input_value(),date.input_value(),time_field.input_value())
                            page.set_viewport_size({"width":1180,"height":820})
                            layout(route+" landscape",1180)
                            assert (title.input_value(),date.input_value(),time_field.input_value())==values
                            tap(page.locator("#language-switch"))
                            assert page.locator("html").get_attribute("lang")==("zh-CN" if lang=="en" else "en")
                            assert not page.get_by_role("dialog").count()
                            page.set_viewport_size({"width":834,"height":1194})
                            assert (title.input_value(),date.input_value(),time_field.input_value())==values
                            layout(route+" translated portrait")
                            compose_geometry(route+" translated")
                            tap(page.locator("#language-switch"))
                            assert page.locator("html").get_attribute("lang")==("en" if lang=="en" else "zh-CN")
                            assert (title.input_value(),date.input_value(),time_field.input_value())==values
                            layout(route+" portrait")
                            tap(page.locator("main form.compose button[type=submit]"))
                            page.wait_for_url("**/p/**" if route=="/new" else "**/s/**",timeout=12000)
                    if w==834 or (not tablet and w==844):
                        # Other unsaved account forms still have a genuine modal, including when rotating or using a short viewport.
                        visit("/account")
                        profile=page.locator("#profile-edit input[name=name]")
                        profile.fill("Account draft stays")
                        if w==834:page.set_viewport_size({"width":1180,"height":820})
                        tap(page.locator("#language-switch"))
                        dialog=page.get_by_role("dialog");dialog.wait_for()
                        assert dialog.evaluate("(e)=>e.contains(document.activeElement)")
                        if w==834:page.set_viewport_size({"width":834,"height":1194})
                        bounds=dialog.bounding_box()
                        assert bounds and bounds["x"]>=-1 and bounds["y"]>=-1 and bounds["x"]+bounds["width"]<=w+1 and bounds["y"]+bounds["height"]<=h+1
                        sizes("orientation dialog actions","dialog button")
                        tap(dialog.get_by_role("button",name="Cancel" if lang=="en" else "取消",exact=True))
                        assert not dialog.is_visible() and profile.input_value()=="Account draft stays"
                        layout("account confirmation orientation")
                    if not tablet:
                        if w==844:
                            # Landscape phone: modal must remain usable in short viewport.
                            visit("/new")
                            page.locator("main input[name=title]").fill("Short viewport draft")
                            tap(page.locator("#language-switch"))
                            assert page.locator("html").get_attribute("lang")==("zh-CN" if lang=="en" else "en")
                            assert not page.get_by_role("dialog").count()
                            assert page.locator("main input[name=title]").input_value()=="Short viewport draft"
                            tap(page.locator("#language-switch"))
                            assert page.locator("html").get_attribute("lang")==("en" if lang=="en" else "zh-CN")
                            assert page.locator("main input[name=title]").input_value()=="Short viewport draft"
                            visit("/dashboard")
                            menu=page.locator("#workspace-menu")
                            if menu.is_visible():
                                tap(menu)
                                assert menu.get_attribute("aria-expanded")=="true"
                                nav=page.locator("#workbench-links")
                                assert nav.is_visible()
                                tap(nav.locator("a[href='/account']"))
                                page.locator("main h1").wait_for()
                                assert menu.get_attribute("aria-expanded")=="false"
                                layout("short viewport navigation")
                        print(f"{w}x{h} {lang}: baseline form containment and real controls passed.",flush=True)
                        ctx.close()
                        continue
                    visit("/dashboard")
                    menu=page.locator("#workspace-menu")
                    if menu.is_visible():
                        sizes("workspace menu","#workspace-menu")
                        tap(menu)
                        assert menu.get_attribute("aria-expanded")=="true"
                    nav=page.locator("#workbench-links a[href='/calendar']")
                    assert nav.is_visible()
                    sizes("workspace navigation","#workbench-links a")
                    tap(nav)
                    if menu.is_visible():assert menu.get_attribute("aria-expanded")=="false"
                    page.locator(".calendar-panel .calendar-cell").first.wait_for()
                    layout("calendar")
                    sizes("calendar dates",".calendar-cell")
                    sizes("calendar navigation","#cal-prev,#cal-next,#cal-today")
                    day=page.locator(".calendar-cell:not(.calendar-out)").nth(1)
                    chosen=day.get_attribute("data-day");tap(day)
                    assert page.locator(".calendar-cell[data-day='"+chosen+"']").get_attribute("aria-pressed")=="true"
                    if w==834:
                        page.set_viewport_size({"width":1180,"height":820})
                        layout("selected calendar landscape",1180)
                        assert page.locator(".calendar-cell[data-day='"+chosen+"']").get_attribute("aria-pressed")=="true"
                        page.set_viewport_size({"width":834,"height":1194})
                        assert page.locator(".calendar-cell[data-day='"+chosen+"']").get_attribute("aria-pressed")=="true"
                    # Real isolated fixtures for anonymous touch journeys.
                    instant=datetime.now(timezone.utc)+timedelta(days=5)
                    starts=[(instant+timedelta(days=i)).isoformat(timespec="seconds").replace("+00:00","Z") for i in range(4)]
                    poll=request("/api/polls",{"title":"Tablet group poll","timezone":"UTC","duration":30,"slots":starts})["poll"]
                    series=request("/api/series",{"title":"Tablet series","timezone":"UTC","duration":30,"slots":starts,"sessionCount":2})
                    request("/api/availability",{"timezone":"UTC","weekly":[[["00:00","24:00"]]]*7,"exceptions":[],"version":0},method="PUT")
                    app=request("/api/appointment-types",{"title":"Tablet appointment","description":"An ordinary conversation","location":"Meeting room",
                        "duration":30,"step":30,"bufferBefore":0,"bufferAfter":0,"minNotice":0,"horizonDays":14,"dailyLimit":0,"active":True})["type"]
                    ctx.clear_cookies()
                    visit("/p/"+poll["id"])
                    sizes("poll tabs",".tabs button")
                    sizes("poll responses",".ballot-row .choice span")
                    page.locator("#vote input[name=name]").fill("Tablet guest")
                    for choice in page.locator("#vote .ballot-row .choice.yes").all():tap(choice)
                    assert page.locator("#vote input[type=radio]:checked").count()==len(starts)
                    tap(page.locator("#vote button[type=submit]"))
                    page.locator("[data-tab=results][aria-pressed=true]").wait_for()
                    layout("poll response")
                    visit("/s/"+series["id"])
                    sizes("series responses",".series-option span")
                    page.locator("#series-vote input[name=name]").fill("Tablet guest")
                    for choice in page.locator("#series-vote .series-option.yes").all():tap(choice)
                    assert page.locator("#series-vote input[type=radio]:checked").count()==len(starts)
                    tap(page.locator("#series-vote button[type=submit]"))
                    page.get_by_text("Update response" if lang=="en" else "更新回应",exact=True).wait_for()
                    layout("series response")
                    visit("/book/"+app["id"])
                    sizes("booking dates",".booking-days .date-button")
                    day=page.locator(".booking-days [data-day]").nth(1);day_id=day.get_attribute("data-day");tap(day)
                    sizes("booking hour selector","#times .time-picker-hour-select")
                    sizes("booking hour arrows","#times .time-picker-step")
                    sizes("booking times","#times .time-picker-row")
                    times=api_starts(ctx,local,app["id"],day_id);mapping=inventory(page,times)
                    tap(show_start(page,mapping,times[0]))
                    selected=page.locator(".time-picker-row[aria-pressed=true]").get_attribute("data-time")
                    page.locator("#guest-booking input[name=name]").fill("Tablet appointment guest")
                    page.locator("#guest-booking input[name=contact]").fill("tablet-contact@example.test")
                    if w==834:
                        page.set_viewport_size({"width":1180,"height":820})
                        layout("booking selection landscape",1180)
                        assert page.locator(".time-picker-row[aria-pressed=true]").get_attribute("data-time")==selected
                        page.set_viewport_size({"width":834,"height":1194})
                        assert page.locator("#guest-booking input[name=name]").input_value()=="Tablet appointment guest"
                    tap(page.locator("#guest-booking button[type=submit]"))
                    page.wait_for_url("**/booking/**")
                    assert "#key=" in page.url
                    layout("booking receipt")
                    print(json.dumps({"viewport":[w,h],"language":lang,"touch":touch,"minimum_target_sizes":measured,"result":"passed"},ensure_ascii=False),flush=True)
                    assert not errors,errors
                    ctx.close()
            browser.close()
    finally:
        server.terminate()
        try:server.wait(timeout=6)
        except subprocess.TimeoutExpired:server.kill();server.wait()
