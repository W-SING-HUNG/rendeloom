"""Focused WCAG 2.2 evidence regressions. Not a full conformance assessment."""
from pathlib import Path
from tempfile import TemporaryDirectory
from secrets import token_hex
from playwright.sync_api import sync_playwright
import base64,math,os,re,shutil,socket,subprocess,time,urllib.request

ROOT=Path(__file__).resolve().parents[1]
CHROME=os.environ.get("CHROME_BIN") or shutil.which("google-chrome") or shutil.which("chromium")
if not CHROME:raise SystemExit("Set CHROME_BIN to an installed Chrome/Chromium.")
SPACING="*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important} p{margin-bottom:2em!important}"
SOLID="e=>{for(let n=e;n;n=n.parentElement){const s=getComputedStyle(n);if(s.backgroundImage!=='none')return null;const c=s.backgroundColor; if(c.startsWith('rgb(')||/^rgba\\(.*?, 1\\)$/.test(c))return c;}return 'rgb(255, 255, 255)';}"
def rgb(c):
    assert c,c
    return [float(x) for x in re.findall(r"[\d.]+",c)[:3]]
def luminance(c):
    s=[v/255 for v in c]
    return sum(w*(v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4) for v,w in zip(s,[.2126,.7152,.0722]))
def contrast(a,b):
    v,w=sorted([luminance(a),luminance(b)])
    return (w+.05)/(v+.05)
def durations(s):
    return [float(v.removesuffix("ms"))/1000 if v.endswith("ms") else float(v.removesuffix("s")) for v in s.split(", ")]
with TemporaryDirectory(prefix="rendeloom-a11y-") as temp:
    with socket.socket() as sock:sock.bind(("127.0.0.1",0));port=sock.getsockname()[1]
    local=f"http://127.0.0.1:{port}"
    server=subprocess.Popen(["node","server/start.mjs"],cwd=ROOT,env={**os.environ,"PORT":str(port),"HOST":"127.0.0.1","DATABASE_PATH":str(Path(temp)/"local.sqlite"),"PUBLIC_ORIGIN":local})
    try:
        for _ in range(100):
            try:
                if urllib.request.urlopen(local+"/healthz",timeout=.5).status==200:break
            except OSError:time.sleep(.1)
        else:raise RuntimeError("Local app did not become healthy")
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=CHROME,headless=True)
            for lang in ("en","zh"):
                for w,h,touch in ((320,844,True),(834,1194,True),(1440,900,False)):
                    ctx=browser.new_context(viewport={"width":w,"height":h},has_touch=touch,is_mobile=touch,device_scale_factor=1,
                        locale="en-US" if lang=="en" else "zh-CN",timezone_id="Asia/Shanghai",reduced_motion="reduce")
                    page=ctx.new_page();errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
                    label=(lang,w,h)
                    def visit(path):
                        r=page.goto(local+path+("?lang="+lang),wait_until="networkidle")
                        assert r and r.ok,(label,path)
                        page.locator("main h1").wait_for()
                    def text_contrast(loc,minimum=4.5):
                        foreground=rgb(loc.evaluate("e=>getComputedStyle(e).color"))
                        background=rgb(loc.evaluate(SOLID))
                        cr=contrast(foreground,background)
                        assert cr>=minimum,(label,loc.inner_text(),foreground,background,cr,minimum)
                        return cr
                    def necessary_input(loc):
                        # A white empty textual control needs a distinguishable boundary
                        # or fill; decorative borders on text buttons are not assessed.
                        b=loc.evaluate("""e=>{const s=getComputedStyle(e);let bg=null;
                          for(let n=e.parentElement;n;n=n.parentElement){const c=getComputedStyle(n).backgroundColor;if(c.startsWith('rgb(')){bg=c;break;}}
                          return {border:s.borderTopColor,fill:s.backgroundColor,outer:bg,label:!!(e.getAttribute('aria-label')||e.getAttribute('aria-labelledby')||e.labels?.length)};}""")
                        assert b["label"] and not loc.input_value(),(label,b)
                        cr=max(contrast(rgb(b["border"]),rgb(b["outer"])),contrast(rgb(b["fill"]),rgb(b["outer"])))
                        assert cr>=3,(label,"necessary empty field",b,cr)
                        return cr
                    def keyboard_target(loc):
                        loc.wait_for()
                        for _ in range(90):
                            if loc.evaluate("e=>e===document.activeElement && e.matches(':focus-visible')"):break
                            page.keyboard.press("Tab")
                        else:raise AssertionError((label,"keyboard focus unreachable"))
                        # Observe the stable keyboard state after browser style/paint.
                        # Recheck the same element rather than advancing or hiding focus.
                        page.wait_for_timeout(200)
                        assert loc.evaluate("e=>e===document.activeElement&&e.matches(':focus-visible')"),(label,"focus did not remain on target")
                        assert loc.evaluate("""e=>{const r=e.getBoundingClientRect();const x=Math.max(1,Math.min(innerWidth-2,r.x+r.width/2)),y=Math.max(1,Math.min(innerHeight-2,r.y+r.height/2));const k=document.elementFromPoint(x,y);return k===e||e.contains(k);}"""),(label,"focus obscured at center")
                    def focus_solid(loc,inner=False):
                        keyboard_target(loc)
                        ring=loc.evaluate("""e=>{let s=getComputedStyle(e);return {color:s.outlineColor,width:parseFloat(s.outlineWidth),style:s.outlineStyle};}""")
                        assert ring["style"]!="none" and ring["width"]>0,(label,ring)
                        background=rgb(loc.evaluate(SOLID if inner else "(e)=>("+SOLID+")(e.parentElement)"))
                        cr=contrast(rgb(ring["color"]),background)
                        assert cr>=3,(label,"focus contrast",ring,background,cr)
                        return cr
                    def focus_artwork(loc):
                        keyboard_target(loc)
                        ring=loc.evaluate("""e=>{const s=getComputedStyle(e),r=e.getBoundingClientRect();return {color:s.outlineColor,width:parseFloat(s.outlineWidth),offset:parseFloat(s.outlineOffset),style:s.outlineStyle,rect:[r.x,r.y,r.width,r.height]};}""")
                        assert ring["style"]!="none" and ring["width"]>0 and ring["offset"]>=0,(label,ring)
                        # Sample the actual rendered adjacent background, just beyond the
                        # ring at the upper/lower midpoint, not a guessed gradient color.
                        x,y,rw,rh=ring["rect"];g=ring["offset"]+ring["width"]+2
                        pts=[[round(x+rw/2),round(y-g)],[round(x+rw/2),round(y+rh+g)]]
                        shot=base64.b64encode(page.screenshot(animations="disabled")).decode()
                        colors=page.evaluate("""async ({shot,pts})=>{
                          const bytes=Uint8Array.from(atob(shot),c=>c.charCodeAt(0));
                          const im=await createImageBitmap(new Blob([bytes],{type:'image/png'}));
                          const canvas=new OffscreenCanvas(im.width,im.height),c=canvas.getContext('2d');
                          c.drawImage(im,0,0);
                          return pts.filter(([x,y])=>x>=0&&y>=0&&x<im.width&&y<im.height).map(([x,y])=>Array.from(c.getImageData(x,y,1,1).data).slice(0,3));
                        }""",{"shot":shot,"pts":pts})
                        assert colors,(label,"no visible adjacent artwork sample",ring)
                        ratios=[contrast(rgb(ring["color"]),c) for c in colors]
                        assert min(ratios)>=3,(label,"artwork focus contrast",ring,colors,ratios)
                        return min(ratios)
                    def reflow():
                        a,b=page.evaluate("()=>[document.documentElement.clientWidth,document.documentElement.scrollWidth]")
                        assert a==w and b<=a+1,(label,"reflow",a,b)
                    visit("/")
                    reflow()
                    page.emulate_media(reduced_motion="no-preference")
                    normal=durations(page.locator("#hero-start").evaluate("e=>getComputedStyle(e).transitionDuration"))
                    page.emulate_media(reduced_motion="reduce")
                    reduced=durations(page.locator("#hero-start").evaluate("e=>getComputedStyle(e).transitionDuration"))
                    assert max(normal)>0 and max(reduced)<=.001,(label,"motion",normal,reduced)
                    art=focus_artwork(page.locator(".sample-switch button").first)
                    if w==320:
                        # Use the actual keyboard focus on the other two real preview CTAs.
                        for suite in (1,2):
                            page.locator(f"[data-suite='{suite}']").click()
                            focus_artwork(page.locator(".blueprint .preview-cta .btn"))
                        page.locator("[data-suite='0']").click()
                    if lang=="en" and w==320:
                        style=page.add_style_tag(content=SPACING)
                        style.evaluate("(e)=>e.id='wcag-user-spacing-test'")
                        reflow()
                        page.locator("#hero-start").click()
                        page.get_by_role("heading",name="Welcome back").wait_for()
                        if page.locator("#wcag-user-spacing-test").count():
                            page.locator("#wcag-user-spacing-test").evaluate("(e)=>e.remove()")
                    visit("/login")
                    login=necessary_input(page.locator("input[name=email]"))
                    necessary_input(page.locator("input[name=password]"))
                    visit("/en/opensource" if lang=="en" else "/opensource")
                    reader=focus_solid(page.locator("body > nav > a").first)
                    registration=ctx.request.post(local+"/api/auth/register",data={"name":"Accessibility organizer","email":f"a11y-{lang}-{w}-{token_hex(4)}@example.test","password":"Accessibility-Exercise-952!"},headers={"Origin":local,"Content-Type":"application/json"})
                    assert registration.status==201
                    visit("/new")
                    field=necessary_input(page.locator("main input[name=title]"))
                    optional=page.locator("details.compose-extra")
                    if w<=600:
                        assert not optional.evaluate("(e)=>e.open")
                        keyboard_target(optional.locator("summary"));page.keyboard.press("Enter")
                        assert optional.evaluate("(e)=>e.open")
                    necessary_input(page.locator("main textarea[name=description]"))
                    if lang=="en" and w==320:
                        style=page.add_style_tag(content=SPACING)
                        reflow()
                        page.locator("input[name=title]").fill("Spacing test draft")
                        before=page.locator(".slot-input").count()
                        page.locator("#addslot").click()
                        assert page.locator(".slot-input").count()==before+1
                        assert page.locator("input[name=title]").input_value()=="Spacing test draft"
                        reflow()
                        style.evaluate("(e)=>e.remove()")
                    visit("/calendar")
                    weekday=text_contrast(page.locator(".calendar-weekdays span").first)
                    outer=page.locator(".calendar-out").first
                    assert outer.is_enabled()
                    day=text_contrast(outer.locator("span").first)
                    if w==320 and lang=="en":
                        menu=page.locator("#workspace-menu")
                        keyboard_target(menu)
                        page.keyboard.press("Enter")
                        assert menu.get_attribute("aria-expanded")=="true"
                        for _ in range(20):
                            page.keyboard.press("Tab")
                            if menu.get_attribute("aria-expanded")=="false":break
                        else:raise AssertionError((label,"menu stayed open after focus left"))
                        assert page.evaluate("""()=>{const e=document.activeElement,r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,hit=document.elementFromPoint(x,y);return !e.closest('#app-navigation')&&x>=0&&y>=0&&x<innerWidth&&y<innerHeight&&(hit===e||e.contains(hit));}"""),(label,"compact navigation keyboard focus")
                    # A month grid has one Tab stop; arrows and Page Up/Down
                    # navigate from that date. Adjacent dates retain readable labels.
                    active_date=page.locator('.calendar-cell[tabindex="0"]')
                    assert active_date.count()==1
                    day_focus=focus_solid(active_date,inner=True)
                    previous=page.locator(".calendar-toolbar h2").inner_text()
                    page.keyboard.press("PageUp")
                    from playwright.sync_api import expect
                    expect(page.locator(".calendar-toolbar h2")).not_to_have_text(previous)
                    expect(page.locator('.calendar-cell[tabindex="0"]')).to_be_focused()
                    # Keep pointer access to the visible off-month cell as well.
                    outer=page.locator(".calendar-out").first
                    adjacent=outer.get_attribute("data-day");outer.click()
                    expect(page.locator('.calendar-cell[tabindex="0"]')).to_have_attribute('data-day',adjacent)
                    assert not errors,(label,errors)
                    print(f"{lang} {w}x{h}: actual text weekday={weekday:.3f} date={day:.3f}, necessary login={login:.3f} form={field:.3f}, keyboard reader={reader:.3f} artwork={art:.3f} calendar={day_focus:.3f}; reflow and motion regression passed.",flush=True)
                    ctx.close()
            browser.close()
    finally:
        server.terminate()
        try:server.wait(timeout=6)
        except subprocess.TimeoutExpired:server.kill();server.wait()
