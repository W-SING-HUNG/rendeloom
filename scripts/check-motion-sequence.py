"""Verify real low-frequency Motion sequences and their immediate semantics."""
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright
import os, shutil, socket, subprocess, time, urllib.request

ROOT=Path(__file__).resolve().parents[1]
CHROME=os.environ.get("CHROME_BIN") or shutil.which("chromium") or shutil.which("google-chrome")
assert CHROME, "Set CHROME_BIN to an installed Chromium or Chrome."
VENDOR="/vendor/motion-mini-15.0.3.js"
INIT="""() => {
  window.sequenceCalls=[];
  window.sequencePolicyErrors=[];
  const animate=Element.prototype.animate;
  document.addEventListener('securitypolicyviolation', e => window.sequencePolicyErrors.push(e.violatedDirective));
  Element.prototype.animate=function(frames,timing){
    const target=this.matches('.nav-section')?'menu':
      this.matches('#calendar-subscription .disclosure-indicator,#calendar-subscription .subscription-intro,#calendar-subscription .subscription-body > p.hint:first-of-type')?'subscription':
      this.matches('#calendar-agenda .agenda-count')?'agenda':
      this.matches('.compose-extra .disclosure-indicator')?'optional':
      this.matches('.booking-details-panel .booking-step,#booking-selected-summary')?'booking-step':'';
    if(target){
      const shape=Array.isArray(frames)?Object.keys(frames[0]||{}):Object.keys(frames);
      window.sequenceCalls.push({
        target, engine:Array.isArray(frames)?'native':'motion',
        shape,offsets:Array.isArray(frames)?null:frames.offset||null,duration:timing?.duration
      });
    }
    return animate.call(this,frames,timing);
  };
}"""
def running(page, selector):
    return page.locator(selector).evaluate_all("(els)=>els.flatMap(e=>e.getAnimations()).filter(a=>a.playState==='running'||a.playState==='pending').length")
def calls(page, target):
    return page.evaluate("(target)=>window.sequenceCalls.filter(e=>e.target===target)",target)
def native_menu(calls_):
    return all(c["engine"]=="native" and c["shape"]==["opacity"] for c in calls_)
def mini_menu(calls_):
    return all(c["engine"]=="motion" and "opacity" in c["shape"] and "translate" not in c["shape"] and c["offsets"] for c in calls_)
def verify_motion(page,target,mode,minimum,sequence=False):
    if mode=="reduced":
        page.wait_for_timeout(100)
        assert not calls(page,target),(target,mode,calls(page,target))
        return
    page.wait_for_function("([target,minimum])=>window.sequenceCalls.filter(c=>c.target===target).length>=minimum",arg=[target,minimum])
    found=calls(page,target)
    assert all(c["engine"]==("native" if mode=="blocked" else "motion") for c in found),(target,mode,found)
    if sequence and mode=="normal":assert all(c["offsets"] for c in found),(target,found)
with TemporaryDirectory(prefix="rendeloom-sequence-") as tmp:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0));port=sock.getsockname()[1]
    origin=f"http://127.0.0.1:{port}"
    proc=subprocess.Popen(["node","server/start.mjs"],cwd=ROOT,
        env={**os.environ,"HOST":"127.0.0.1","PORT":str(port),"DATABASE_PATH":str(Path(tmp)/"isolated.sqlite"),"PUBLIC_ORIGIN":origin},
        stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
    try:
        for _ in range(120):
            try:
                if urllib.request.urlopen(origin+"/healthz",timeout=.6).status==200:break
            except OSError:time.sleep(.08)
        else:raise RuntimeError("Isolated server did not start.")
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=CHROME,headless=True)
            profiles=[(lang,w,h,mode) for lang in ("en","zh") for w,h in ((320,720),(390,844),(834,1194),(1440,900)) for mode in ("normal",)]
            profiles += [("en",390,844,"blocked"),("zh",390,844,"reduced")]
            for index,(lang,w,h,mode) in enumerate(profiles):
                touch=w<1440
                ctx=browser.new_context(viewport={"width":w,"height":h},is_mobile=touch,has_touch=touch,
                    locale="en-US" if lang=="en" else "zh-CN",timezone_id="Asia/Shanghai",
                    reduced_motion="reduce" if mode=="reduced" else "no-preference")
                headers={"Origin":origin,"Content-Type":"application/json","X-RL-Language":"en" if lang=="en" else "zh-CN"}
                response=ctx.request.post(origin+"/api/auth/register",headers=headers,data={
                    "name":"Sequence fixture "+str(index),"email":f"sequence-{index}@example.invalid","password":"Motion-Sequence-fixture_72"})
                assert response.status==201,response.status
                page=ctx.new_page();page.add_init_script("("+INIT+")()");errors=[];requests=[]
                page.on("pageerror",lambda e:errors.append(str(e)))
                page.on("request",lambda r:requests.append(r.url))
                if mode=="blocked":page.route("**"+VENDOR,lambda route:route.abort())
                page.goto(origin+"/calendar?lang="+lang)
                page.locator(".calendar-page").wait_for()
                if mode=="normal":
                    page.wait_for_function("()=>typeof window.Motion?.animateSequence === 'function'")
                if w>=1440:
                    assert not page.locator("#workspace-menu").is_visible()
                    assert not calls(page,"menu")
                else:
                    toggle=page.locator("#workspace-menu");links=page.locator("#workbench-links");first=links.locator("a").first
                    assert toggle.get_attribute("aria-expanded")=="false" and not links.is_visible()
                    heading = page.locator("main h1").first
                    before = heading.bounding_box()["y"] + page.evaluate("window.scrollY")
                    toggle.tap()
                    after = heading.bounding_box()["y"] + page.evaluate("window.scrollY")
                    assert abs(after-before)<1,(lang,w,"menu must not push page content",before,after)
                    assert toggle.get_attribute("aria-expanded")=="true" and links.is_visible()
                    if mode=="normal":
                        page.wait_for_function("()=>window.sequenceCalls.filter(c=>c.target==='menu').length===4")
                        assert mini_menu(calls(page,"menu")),(lang,w,calls(page,"menu"))
                    elif mode=="blocked":
                        page.wait_for_function("()=>window.sequenceCalls.filter(c=>c.target==='menu').length===4")
                        assert native_menu(calls(page,"menu")),calls(page,"menu")
                    else:assert not calls(page,"menu")
                    # No visual choreography may delay tab access or keep a
                    # keyboard focus ancestor moving. Escape closes immediately.
                    first.focus()
                    assert first.evaluate("el=>el===document.activeElement")
                    page.wait_for_timeout(90)
                    assert running(page,".nav-section")==0
                    page.keyboard.press("Escape")
                    assert toggle.get_attribute("aria-expanded")=="false" and not links.is_visible()
                    assert toggle.evaluate("el=>el===document.activeElement")
                    # Rapid alternating open/close cannot accumulate old effects.
                    page.evaluate("()=>{const b=document.querySelector('#workspace-menu');for(let i=0;i<5;i++)b.click()}")
                    assert toggle.get_attribute("aria-expanded")=="true" and links.is_visible()
                    page.emulate_media(reduced_motion="reduce")
                    page.wait_for_timeout(100)
                    assert running(page,".nav-section")==0
                    assert links.is_visible()
                    first.focus();page.keyboard.press("Escape")
                    assert toggle.evaluate("el=>el===document.activeElement")
                    assert not links.is_visible()
                if w<=600:
                    if mode!="reduced":page.emulate_media(reduced_motion="no-preference")
                    # Low-frequency mobile disclosure and explicit agenda navigation.
                    # Settings are present as real controls, not a decorative clone.
                    page.locator("#subscription-form").wait_for(state="attached")
                    sub=page.locator("#calendar-subscription")
                    assert not sub.evaluate("el=>el.open")
                    sub.locator("summary").tap()
                    assert sub.evaluate("el=>el.open")
                    assert page.locator("#subscription-form select").first.is_visible()
                    verify_motion(page,"subscription",mode,3,sequence=True)
                    sub.locator("summary").tap()
                    assert not sub.evaluate("el=>el.open")
                    page.locator("#calendar-agenda-jump").tap()
                    assert page.locator("#calendar-agenda-title").evaluate("el=>el===document.activeElement")
                    verify_motion(page,"agenda",mode,1)
                    # Real optional creation fields preserve input while the
                    # native disclosure updates; effects never own the values.
                    page.goto(origin+"/new?lang="+lang)
                    extra=page.locator(".compose-extra");extra.wait_for()
                    if mode=="normal":page.wait_for_function("()=>typeof window.Motion?.animateSequence==='function'")
                    assert not extra.evaluate("el=>el.open")
                    extra.locator("summary").tap()
                    verify_motion(page,"optional",mode,1)
                    location_field=extra.locator('input[name=location]')
                    location_field.fill("Local fixture location")
                    extra.locator("summary").tap()
                    assert not extra.evaluate("el=>el.open")
                    extra.locator("summary").tap()
                    assert location_field.input_value()=="Local fixture location"
                    # The public booking page uses a real separately scoped
                    # guest, and its booking step and input focus commit first.
                    appointment=ctx.request.post(origin+"/api/appointment-types",headers=headers,data={
                      "title":"Motion booking fixture","location":"Local room","description":"","duration":30,
                      "step":30,"bufferBefore":0,"bufferAfter":0,"minNotice":0,"horizonDays":14,"dailyLimit":0,"active":True})
                    assert appointment.status==201,appointment.status
                    public_id=appointment.json()["type"]["id"]
                    visitor=browser.new_context(viewport={"width":w,"height":h},has_touch=True,is_mobile=True,
                        reduced_motion="reduce" if mode=="reduced" else "no-preference",
                        locale="en-US" if lang=="en" else "zh-CN",timezone_id="Asia/Shanghai")
                    guest=visitor.new_page();guest.add_init_script("("+INIT+")()")
                    guest_errors=[];guest_requests=[]
                    guest.on("pageerror",lambda e:guest_errors.append(str(e)))
                    guest.on("request",lambda r:guest_requests.append(r.url))
                    if mode=="blocked":guest.route("**"+VENDOR,lambda route:route.abort())
                    guest.goto(origin+"/book/"+public_id+"?lang="+lang)
                    guest.locator("[data-day][aria-pressed=true]").tap()
                    time_button=guest.locator("[data-time]").first;time_button.wait_for()
                    if mode=="normal":guest.wait_for_function("()=>typeof window.Motion?.animateSequence==='function'")
                    time_button.tap()
                    name_field=guest.locator('#guest-booking input[name=name]')
                    assert name_field.is_visible() and name_field.evaluate("el=>document.activeElement===el")
                    verify_motion(guest,"booking-step",mode,2,sequence=True)
                    guest.wait_for_timeout(420)
                    assert running(guest,".booking-details-panel .booking-step,#booking-selected-summary")==0
                    name_field.fill("Guest fixture")
                    guest.locator("#change-booking-time").tap()
                    time_button.wait_for()
                    time_button.tap()
                    assert name_field.input_value()=="Guest fixture"
                    assert not guest_errors and not guest.evaluate("()=>window.sequencePolicyErrors")
                    assert all(r.startswith(origin) for r in guest_requests)
                    if mode=="reduced":assert not any(r.endswith(VENDOR) for r in guest_requests)
                    visitor.close()
                    print(lang,w,h,mode,"subscription, agenda, optional fields, booking sequence and real focus: OK",flush=True)
                assert not errors and not page.evaluate("()=>window.sequencePolicyErrors"),errors
                assert all(r.startswith(origin) for r in requests)
                if mode=="reduced":assert not any(r.endswith(VENDOR) for r in requests)
                print(lang,w,h,mode,"menu semantics, keyboard, cancel/reduce, actual sequence/native fallback OK",flush=True)
                ctx.close()
            browser.close()
    finally:
        proc.terminate()
        try:proc.wait(timeout=5)
        except subprocess.TimeoutExpired:proc.kill();proc.wait()
