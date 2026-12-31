"""Exercise on-device motion, cancellation and progressive fallback on Chromium."""
from pathlib import Path
from datetime import datetime, timedelta, timezone
from playwright.sync_api import sync_playwright
from tempfile import TemporaryDirectory
import json, os, shutil, socket, subprocess, time, urllib.request

ROOT = Path(__file__).resolve().parents[1]
CHROME = os.environ.get("CHROME_BIN") or shutil.which("chromium") or shutil.which("google-chrome")
assert CHROME, "Set CHROME_BIN to an installed Chromium or Chrome."
VENDOR = "/vendor/motion-mini-15.0.3.js"
INIT = """() => {
  const animate = Element.prototype.animate;
  window.motionCalls = [];
  window.policyErrors = [];
  document.addEventListener('securitypolicyviolation', e => window.policyErrors.push(e.violatedDirective));
  Element.prototype.animate = function(frames, timing) {
    const label = this.matches('.weave-window, .weave-result svg') ? 'illustration' :
      this.matches('.paper') ? 'sample' : this.matches('.recorded-response-icon') ? 'recorded' : '';
    if (label) {
      const keys = Array.isArray(frames) ? Object.keys(frames[0] || {}) : Object.keys(frames);
      window.motionCalls.push({label, engine:Array.isArray(frames)?'native':'mini',
        keys, fill:timing?.fill, duration:timing?.duration});
    }
    return animate.call(this,frames,timing);
  };
}"""
PROFILES = ((1440,900,False),(834,1194,True),(390,844,True))
def active(page, selector):
    return page.locator(selector).evaluate_all("(els)=>els.flatMap(e=>e.getAnimations()).filter(a=>a.playState==='running'||a.playState==='pending').length")
def diagram_calls(page):
    return page.evaluate("window.motionCalls.filter(x=>x.label==='illustration')")
def geometry(page):
    return page.locator(".weave-window").evaluate_all("(els)=>els.map(e=>{let r=e.getBoundingClientRect(),p=e.parentElement.getBoundingClientRect();return [r.x-p.x,r.y-p.y,r.width,r.height]})")
def tap(page, selector, touch):
    node=page.locator(selector)
    if touch: node.tap()
    else: node.click()
def wait_idle(page):
    page.wait_for_timeout(430)
    assert active(page, ".paper,.weave-window,.weave-result svg,.recorded-response-icon")==0

with TemporaryDirectory(prefix="rendeloom-motion-") as temp:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0)); port=sock.getsockname()[1]
    local=f"http://127.0.0.1:{port}"
    server=subprocess.Popen(["node","server/start.mjs"],cwd=ROOT,
        env={**os.environ,"PORT":str(port),"HOST":"127.0.0.1","DATABASE_PATH":str(Path(temp)/"local.sqlite"),"PUBLIC_ORIGIN":local},
        stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
    try:
        for _ in range(120):
            try:
                if urllib.request.urlopen(local+"/healthz",timeout=.5).status==200: break
            except OSError: time.sleep(.08)
        else: raise RuntimeError("Local app did not become healthy.")
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=CHROME,headless=True)
            for lang in ("zh","en"):
                for w,h,touch in PROFILES:
                    ctx=browser.new_context(viewport={"width":w,"height":h},is_mobile=touch,has_touch=touch,
                        locale="en-US" if lang=="en" else "zh-CN",timezone_id="Asia/Shanghai",reduced_motion="no-preference")
                    page=ctx.new_page();errors=[];urls=[]
                    page.on("pageerror",lambda e:errors.append(str(e)))
                    page.on("request",lambda r:urls.append(r.url))
                    page.add_init_script("("+INIT+")()")
                    # Exercise a loaded library on entry to the viewport, even on
                    # tablets where the compact planning guide fits above the fold.
                    # Cold/blocked delivery is independently exercised below.
                    page.set_viewport_size({"width":w,"height":min(520,h)})
                    page.goto(local+"/?lang="+lang)
                    page.locator(".weave-diagram").wait_for()
                    page.wait_for_function("()=>typeof window.Motion?.animate === 'function'",timeout=8000)
                    page.set_viewport_size({"width":w,"height":h})
                    before=geometry(page)
                    page.locator(".weave-diagram").scroll_into_view_if_needed()
                    page.wait_for_function("()=>window.motionCalls.filter(x=>x.label==='illustration').length>=3")
                    scene=diagram_calls(page)
                    assert len(scene)==4 and all(x["engine"]=="mini" and x["keys"]==["opacity"] for x in scene),(lang,w,scene)
                    wait_idle(page)
                    after=geometry(page)
                    assert all(abs(a-b)<1 for row,other in zip(before,after) for a,b in zip(row,other)),(lang,w,before,after)
                    assert page.locator(".weave-window").evaluate_all("els=>els.every(e=>getComputedStyle(e).opacity==='1'&&!e.style.opacity)")
                    page.evaluate("scrollTo(0,0)")
                    page.locator(".weave-diagram").scroll_into_view_if_needed()
                    page.wait_for_timeout(90)
                    assert len(diagram_calls(page))==4
                    # Production homepage switching stays native, and a preference change
                    # during an existing effect immediately restores the static final state.
                    tap(page,'[data-suite="1"]',touch)
                    page.wait_for_function("()=>window.motionCalls.some(x=>x.label==='sample'&&x.engine==='native')")
                    page.emulate_media(reduced_motion="reduce")
                    page.wait_for_timeout(80)
                    assert active(page,".paper")==0,(lang,w)
                    last_calls=page.evaluate("window.motionCalls.length")
                    page.locator('[data-suite="0"]').focus()
                    page.keyboard.press("Enter")
                    assert page.locator('[data-suite="0"]').get_attribute("aria-pressed")=="true"
                    assert page.locator('[data-suite="0"]').evaluate("el=>document.activeElement===el")
                    assert page.evaluate("window.motionCalls.length")==last_calls
                    assert sum(url.endswith(VENDOR) for url in urls)==1
                    assert all(url.startswith(local) for url in urls)
                    assert not errors and not page.evaluate("window.policyErrors"),errors
                    print(lang,w,h,"mini opacity-only one-shot, native switching, focus/reduced motion, local resources: OK",flush=True)
                    ctx.close()
            # The optional module is allowed to fail, but content must never wait for it.
            for mode in ("blocked","reduced"):
                ctx=browser.new_context(viewport={"width":390,"height":844},has_touch=True,is_mobile=True,
                    reduced_motion="reduce" if mode=="reduced" else "no-preference")
                page=ctx.new_page();requests=[];errors=[]
                page.on("request",lambda r:requests.append(r.url))
                page.on("pageerror",lambda e:errors.append(str(e)))
                page.add_init_script("("+INIT+")()")
                if mode=="blocked":page.route("**"+VENDOR,lambda route:route.abort())
                page.goto(local+"/?lang=en");page.locator(".weave-diagram").wait_for()
                page.locator(".weave-diagram").scroll_into_view_if_needed()
                if mode=="blocked":
                    page.wait_for_function("()=>window.motionCalls.filter(x=>x.label==='illustration').length===4")
                    assert all(x["engine"]=="native" and x["keys"]==["opacity"] for x in diagram_calls(page))
                else:
                    assert not diagram_calls(page) and not any(x.endswith(VENDOR) for x in requests)
                wait_idle(page);tap(page,'[data-suite="2"]',True)
                assert page.locator('[data-suite="2"]').get_attribute("aria-pressed")=="true"
                assert not errors and not page.evaluate("window.policyErrors")
                print(mode,"static/native fallback remains usable: OK",flush=True)
                ctx.close()
            # A real persisted anonymous response triggers the same low-frequency
            # mini adapter on the recorded-response icon, not merely bundled bytes.
            owner=browser.new_context()
            headers={"Origin":local,"Content-Type":"application/json","X-RL-Language":"en"}
            reg=owner.request.post(local+"/api/auth/register",headers=headers,data={"name":"Motion fixture","email":"motion-fixture@example.invalid","password":"Motion-fixture-2B8!"})
            assert reg.status==201
            base=datetime.now(timezone.utc)+timedelta(days=3)
            slots=[(base+timedelta(hours=i)).isoformat(timespec="milliseconds").replace("+00:00","Z") for i in (0,2)]
            poll=owner.request.post(local+"/api/polls",headers=headers,data={"title":"Motion fixture","description":"","location":"","timezone":"UTC","duration":30,"slots":slots})
            assert poll.status==201,poll.text()
            pid=poll.json()["poll"]["id"]
            guest=browser.new_context(viewport={"width":390,"height":844},has_touch=True,is_mobile=True,reduced_motion="no-preference")
            page=guest.new_page();page.add_init_script("("+INIT+")()")
            page.goto(local+"/p/"+pid+"?lang=en");form=page.locator("#vote");form.wait_for()
            page.wait_for_function("()=>typeof window.Motion?.animate === 'function'")
            form.locator('input[name="name"]').fill("Guest fixture")
            for item in form.locator('input[type="radio"][value="yes"]').all(): item.check()
            form.locator('button[type="submit"]').click()
            page.locator("[data-recorded-response]").wait_for()
            page.wait_for_function("()=>window.motionCalls.some(x=>x.label==='recorded'&&x.engine==='mini')")
            wait_idle(page)
            owner.close();guest.close();browser.close()
            print("persisted response: mini confirmation, settled state: OK",flush=True)
    finally:
        server.terminate()
        try: server.wait(timeout=5)
        except subprocess.TimeoutExpired: server.kill();server.wait()
