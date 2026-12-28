"""Synthetic local booking focus test in Chinese/English and three viewport classes."""
import os, shutil, socket, subprocess, tempfile, time, urllib.request, json
from pathlib import Path
from playwright.sync_api import sync_playwright
from booking_picker_test import api_starts, inventory, show_start
root=Path(__file__).resolve().parents[1]
strict=True
chrome=os.environ.get("CHROME_BIN") or shutil.which("google-chrome") or shutil.which("chromium")
assert chrome,"Select an installed Chromium binary via CHROME_BIN."
GEO="""()=>{const e=document.querySelector('#guest-booking input[name=name]'),r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,v=window.visualViewport,left=v?.offsetLeft||0,top=v?.offsetTop||0,w=v?.width||innerWidth,h=v?.height||innerHeight,hit=x>=left&&x<left+w&&y>=top&&y<top+h?document.elementFromPoint(x,y):null;return {active:e===document.activeElement,focusVisible:e.matches(':focus-visible'),centerHit:hit===e||!!(hit&&e.contains(hit)),center:[Math.round(x),Math.round(y)],scrollY:Math.round(scrollY),value:e.value};}"""
profiles=[(320,844,True),(834,1194,True),(1440,900,False)]
with tempfile.TemporaryDirectory(prefix="rendeloom-booking-focus-") as temp:
 with socket.socket() as sock:
  sock.bind(("127.0.0.1",0));port=sock.getsockname()[1]
 base=f"http://127.0.0.1:{port}"
 server=subprocess.Popen(["node","server/start.mjs"],cwd=root,env={**os.environ,"HOST":"127.0.0.1","PORT":str(port),"DATABASE_PATH":str(Path(temp)/"test.sqlite"),"PUBLIC_ORIGIN":base},stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 try:
  for _ in range(80):
   try:
    if urllib.request.urlopen(base+"/healthz",timeout=.4).status==200:break
   except OSError:time.sleep(.1)
  else:raise RuntimeError("local test server unavailable")
  with sync_playwright() as p:
   browser=p.chromium.launch(executable_path=chrome,headless=True)
   try:
    owner=browser.new_context()
    def req(path,data,method="POST"):
     r=owner.request.fetch(base+path,method=method,data=data,headers={"Origin":base,"Content-Type":"application/json"});assert r.ok,(path,r.status)
     return r.json()
    req("/api/auth/register",{"name":"Independent focus test","email":"focus@example.test","password":"Focus-Testing-Synthetic-184!"})
    req("/api/availability",{"timezone":"UTC","weekly":[[["00:00","24:00"]]]*7,"exceptions":[],"version":0},"PUT")
    booking=req("/api/appointment-types",{"title":"Synthetic long availability","location":"Room","description":"Focus behavior regression.","duration":30,"step":15,"bufferBefore":0,"bufferAfter":0,"minNotice":0,"horizonDays":14,"dailyLimit":0,"active":True})["type"]["id"]
    for lang in ("en","zh"):
     for w,h,touch in profiles:
      for reduce in ("no-preference","reduce"):
       context=browser.new_context(viewport={"width":w,"height":h},device_scale_factor=1,has_touch=touch,is_mobile=touch,timezone_id="Asia/Shanghai",locale="en-US" if lang=="en" else "zh-CN",reduced_motion=reduce)
       page=context.new_page();errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
       r=page.goto(base+"/book/"+booking+"?lang="+lang,wait_until="domcontentloaded");assert r.ok
       day=page.locator("[data-day]").nth(1);day_id=day.get_attribute("data-day");day.click()
       times=api_starts(context,base,booking,day_id);assert len(times)>80,(lang,w,len(times))
       mapping=inventory(page,times);value=times[1];target=show_start(page,mapping,value)
       target.scroll_into_view_if_needed()
       before=page.evaluate("Math.round(scrollY)")
       if touch:target.tap()
       else:target.click()
       assert page.locator(f'[data-time="{value}"]').get_attribute("aria-pressed")=="true"
       first=page.evaluate(GEO)
       # Return to the list by keyboard and change the time. The previously
       # entered text stays intact, and the enabled field receives visible focus.
       page.locator("#guest-booking input[name=name]").fill("Synthetic draft")
       change=page.locator("#change-booking-time")
       if w<=600:
        assert change.is_visible() and not page.locator(".booking-date-pane").is_visible()
        change.focus();change.press("Enter")
        page.locator(".booking-date-pane").wait_for()
        original=page.locator(f'[data-time="{value}"]')
        assert original.evaluate("(e)=>{let r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,hit=document.elementFromPoint(x,y);return e===document.activeElement&&(hit===e||e.contains(hit));}")
       secondValue=times[2];second=show_start(page,mapping,secondValue)
       second.scroll_into_view_if_needed();second.focus();second.press("Enter")
       assert page.locator(f'[data-time="{secondValue}"]').get_attribute("aria-pressed")=="true"
       after=page.evaluate(GEO);assert after["value"]=="Synthetic draft" and not errors
       if strict:
        for q in (first,after): assert q["active"] and q["focusVisible"] and q["centerHit"],(lang,w,reduce,q)
        if w>=1000:assert abs(first["scrollY"]-before)<=2,(lang,w,reduce,before,first)
       print(json.dumps({"lang":lang,"width":w,"motion":reduce,"slots":len(times),"before":before,"first":first,"afterDifferentTimeKeyboard":after},ensure_ascii=False),flush=True)
       context.close()
   finally:browser.close()
 finally:
  server.terminate();server.wait(timeout=5)
