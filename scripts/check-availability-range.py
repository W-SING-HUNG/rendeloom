"""Check that date-range changes make it from the organizer editor to real booking slots."""
import os, secrets, shutil, socket, subprocess, time, urllib.request
from datetime import date, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect

ROOT=Path(__file__).resolve().parents[1]
engine=os.getenv("RL_BROWSER","chromium")
binary=os.getenv("BROWSER_BIN")
if not binary and engine=="chromium":
 binary=os.getenv("CHROME_BIN") or shutil.which("google-chrome") or shutil.which("chromium")
with TemporaryDirectory(prefix="availability-range-") as tmp:
 with socket.socket() as sock:
  sock.bind(("127.0.0.1",0)); port=sock.getsockname()[1]
 base=f"http://127.0.0.1:{port}"
 server=subprocess.Popen(["node","server/start.mjs"],cwd=ROOT,env={**os.environ,"DATABASE_PATH":str(Path(tmp)/"schedules.sqlite"),"PORT":str(port),"HOST":"127.0.0.1","PUBLIC_ORIGIN":base},stdout=subprocess.DEVNULL)
 try:
  for _ in range(100):
   try:
    if urllib.request.urlopen(base+"/healthz",timeout=.4).status==200:break
   except OSError:time.sleep(.08)
  else:raise RuntimeError("Server did not start")
  with sync_playwright() as pw:
   browser=getattr(pw,engine).launch(**({"executable_path":binary} if binary else {}))
   for lang in ("zh","en"):
    for width,height in ((320,720),(834,1194),(1440,900)):
     ctx=browser.new_context(viewport={"width":width,"height":height},has_touch=width<1000,locale="en-US" if lang=="en" else "zh-CN",timezone_id="Pacific/Honolulu",reduced_motion="reduce")
     guest=browser.new_context()
     pg=ctx.new_page(); pg.set_default_timeout(6000); errors=[];pg.on("pageerror",lambda err:errors.append(str(err)))
     def call(ctx,path,method="GET",data=None):
      r=ctx.request.fetch(base+path,method=method,data=data,headers={"Origin":base,"Content-Type":"application/json","X-RL-Language":lang})
      assert r.ok,(method,path,r.status,r.text());return r.json()
     call(ctx,"/api/auth/register","POST",{"name":"Schedule Owner","email":f"{secrets.token_hex(8)}@example.test","password":"Regional calendar sample! 72 months"})
     get=lambda:call(ctx,"/api/availability")["schedule"]
     start=date.today()+timedelta(days=3); days=[(start+timedelta(days=i)).isoformat() for i in range(3)]
     initial=get(); initial.update(timezone="Asia/Kathmandu",weekly=[[["09:00","17:00"]] for _ in range(7)],exceptions=[{"date":days[1],"windows":[["11:00","12:00"]]}]);call(ctx,"/api/availability","PUT",initial)
     appointment=call(ctx,"/api/appointment-types","POST",{"title":"Coffee","duration":30,"step":30,"bufferBefore":0,"bufferAfter":0,"minNotice":0,"horizonDays":14,"dailyLimit":0,"active":True})["type"]
     slots=lambda when:call(guest,"/api/book/"+appointment["id"]+"?from="+when+"&days=1")["slots"]
     assert all(slots(x) for x in days)
     pg.goto(base+"/availability?lang="+lang);pg.locator("[data-schedule-view=exception]").click()
     ds=pg.locator("dialog.availability-range-dialog")
     def openRange():
      pg.locator("[data-add-range]").click();expect(ds).to_be_visible()
      ds.locator("[name=from]").fill(days[0]);ds.locator("[name=to]").fill(days[-1])
     def save():
      with pg.expect_response(lambda r:r.request.method=="PUT" and r.url.endswith("/api/availability")) as resp:pg.locator("#schedule-form [type=submit]").click()
      assert resp.value.ok;expect(pg.locator("[data-undo-range]")).to_have_count(0)
     def apply():ds.locator("[type=submit]").click();expect(ds).to_have_count(0);expect(pg.locator("[data-undo-range]")).to_be_focused()
     openRange()
     # Esc cancels the local preview without dirtying the saved schedule.
     pg.keyboard.press("Escape");expect(ds).to_have_count(0);expect(pg.locator("[data-add-range]")).to_be_focused();assert get()["exceptions"]==initial["exceptions"]
     openRange();assert "2" in ds.locator("[data-preview]").inner_text()
     assert ds.evaluate("e=>e.scrollWidth<=e.clientWidth+1");apply()
     assert get()["exceptions"]==initial["exceptions"] and slots(days[0])
     pg.locator("[data-undo-range]").click();assert pg.locator("[data-schedule-edit]").count()==1
     expect(pg.locator("#availability-draft-status")).to_have_text("没有未保存的更改" if lang=="zh" else "No unsaved changes")
     openRange();apply()
     # A failed save cannot discard the pending changes; retry the same data.
     pg.route("**/api/availability",lambda route:route.abort() if route.request.method=="PUT" else route.continue_())
     pg.locator("#schedule-form [type=submit]").click();expect(pg.locator("#schedule-form [data-error]")).to_be_visible()
     assert get()["exceptions"]==initial["exceptions"];expect(pg.locator("[data-undo-range]")).to_be_enabled()
     pg.unroute("**/api/availability");save()
     assert not slots(days[0]) and len(slots(days[1]))==2 and not slots(days[2])
     openRange();ds.locator("[name=mode]").select_option("hours");ds.locator(".from").fill("14:00");ds.locator(".to").fill("15:30");ds.locator("[name=replace]").check();apply();save()
     assert all(len(slots(x))==3 for x in days)
     pg.reload();pg.locator("[data-schedule-view=exception]").click()
     openRange();ds.locator("[name=mode]").select_option("regular");apply();save();assert not get()["exceptions"]
     assert all(len(slots(x))==16 for x in days)
     assert not errors and pg.evaluate("()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1"),errors
     # Browser history can leave a page with a native dialog still open.
     pg.goto(base+"/dashboard?lang="+lang)
     nav=pg.locator('#workbench-links a[href="/availability"]')
     expect(nav).to_be_attached()
     if not nav.is_visible():pg.locator("#workspace-menu").click()
     expect(nav).to_be_visible();nav.click()
     pg.locator("[data-schedule-view=exception]").click();openRange()
     pg.go_back();pg.wait_for_url("**/dashboard*");expect(ds).to_have_count(0)
     print(f"{engine} {lang} {width}px: range/cancel/undo/save/retry/booking/restore PASS",flush=True)
     guest.close();ctx.close()
   browser.close()
 finally:server.terminate();server.wait(8)
