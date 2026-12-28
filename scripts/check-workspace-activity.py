"""Exercise real team activity filters, refresh failure, and permission changes. Isolated local browser and fictional data only."""
from pathlib import Path
from tempfile import TemporaryDirectory
from datetime import datetime,timedelta,timezone
from playwright.sync_api import sync_playwright
from secrets import token_hex
import socket,subprocess,urllib.request,time,os,json,shutil
root=Path(__file__).resolve().parents[1]
chrome=os.environ.get("CHROME_BIN") or shutil.which("google-chrome") or shutil.which("chromium")
if not chrome:raise SystemExit("Set CHROME_BIN to an installed Chrome/Chromium.")
with TemporaryDirectory(prefix="rendeloom-team-series-") as td:
 with socket.socket() as sk:sk.bind(("127.0.0.1",0));port=sk.getsockname()[1]
 origin=f"http://127.0.0.1:{port}"
 proc=subprocess.Popen(["node","server/start.mjs"],cwd=root,env={**os.environ,"DATABASE_PATH":str(Path(td)/"test.sqlite"),"HOST":"127.0.0.1","PORT":str(port),"PUBLIC_ORIGIN":origin},stdout=subprocess.DEVNULL)
 results=[]
 try:
  for _ in range(100):
   try:
    if urllib.request.urlopen(origin+"/healthz",timeout=.5).status==200:break
   except OSError:time.sleep(.1)
  else:raise RuntimeError("health")
  with sync_playwright() as p:
   b=p.chromium.launch(executable_path=chrome,headless=True)
   admin=b.new_context()
   def api(ctx,path,data=None,method="POST"):
    r=ctx.request.fetch(origin+path,method=method,data=data,headers={"Origin":origin,"Content-Type":"application/json"})
    assert r.ok,(path,r.status,r.text()[:150]);return r.json()
   owner=api(admin,"/api/auth/register",{"name":"Fixture organizer","email":f"fixture-{token_hex(4)}@example.test","password":"Team-Series-Polish-Sample-2026!"})["user"]
   team=api(admin,"/api/workspaces",{"name":"Community reading team"})["workspace"]
   other=api(admin,"/api/workspaces",{"name":"Different workspace"})["workspace"]
   now=datetime.now(timezone.utc)+timedelta(days=5)
   def slots(i):
    return [(now+timedelta(days=i+j)).replace(hour=10,minute=0,second=0,microsecond=0).isoformat().replace("+00:00","Z") for j in range(3)]
   def create(kind,title,t,day,mode):
    data={"title":title,"timezone":"UTC","duration":30,"slots":slots(day),"workspaceId":t}
    if kind=="series":data["sessionCount"]=2
    obj=api(admin,"/api/"+kind,data)
    pid=obj["poll"]["id"] if kind=="polls" else obj["id"]
    base="/api/"+kind+"/"+pid
    k="poll" if kind=="polls" else "series"
    e=api(admin,base,method="GET")[k]
    if mode=="closed" or mode=="archived":
     api(admin,base+"/lifecycle",{"replyDeadline":e["replyDeadline"],"paused":mode=="closed","archived":mode=="archived","revision":e["lifecycleRevision"]},method="PUT")
    elif mode=="final":
     patch={"slotId":e["slots"][0]["id"]} if kind=="polls" else {"slotIds":[e["slots"][0]["id"],e["slots"][1]["id"]],"revision":e["revision"]}
     api(admin,base+"/finalize",patch)
    return pid
   create("polls","Open reading discussion with a long accessible title",team["id"],2,"open")
   create("polls","Closed meetup",team["id"],3,"closed")
   create("polls","Archived team poll",team["id"],5,"archived")
   create("series","Open reading series",team["id"],6,"open")
   create("series","Closed series",team["id"],8,"closed")
   create("series","Confirmed group series",team["id"],10,"final")
   create("series","Archived reading series",team["id"],12,"archived")
   create("polls","PRIVATE OTHER SPACE POLL",other["id"],14,"open")
   auth=admin.storage_state()
   def view(page,path):
    r=page.goto(origin+path,wait_until="networkidle");assert r and r.ok
    page.locator("main h1").wait_for()
   for lang in ("en","zh"):
    for w,h,touch in ((320,844,True),(834,1194,True),(1440,900,False)):
     ctx=b.new_context(viewport={"width":w,"height":h},has_touch=touch,is_mobile=touch,device_scale_factor=1,locale="en-US" if lang=="en" else "zh-CN",storage_state=auth,reduced_motion="reduce")
     page=ctx.new_page();js=[];page.on("pageerror",lambda e:js.append(str(e)))
     def layout():
      assert page.evaluate("document.documentElement.scrollWidth<=document.documentElement.clientWidth+1"),(lang,w,page.url)
     view(page,"/series?lang="+lang);filter=page.locator("#series-filter");filter.wait_for();items=page.locator("#series-items .poll-tile")
     assert items.count()==3
     assert filter.locator("option").all_text_contents()[0].endswith("(3)")
     for mode,title in [("open","Open reading series"),("closed","Closed series"),("final","Confirmed group series"),("archived","Archived reading series")]:
      filter.select_option(mode);assert items.count()==1 and title in items.first.inner_text(),(lang,w,mode)
      layout()
     page.locator("#series-search").fill("never matching")
     assert items.count()==0 and filter.locator('option[value=archived]').inner_text().endswith("(0)")
     page.locator("#series-clear-filters").click();assert filter.input_value()=="current" and items.count()==3;assert page.locator("#series-search").input_value()==""
     view(page,"/workspaces/"+team["id"]+"?lang="+lang)
     page.locator("#team-current-count").wait_for(state="visible")
     assert page.locator("#team-current-count").inner_text()=="5"
     assert page.locator("#team-archived-count").inner_text()=="2"
     assert page.locator("#team-poll-list .team-poll-card").count()==2 and page.locator("#team-series-list .team-poll-card").count()==3
     assert "PRIVATE OTHER SPACE POLL" not in page.locator("main").inner_text()
     layout()
     # Freeze/release network responses from the genuine local membership endpoint.
     held=[];pat="**/api/workspaces/"+team["id"]
     def hold(route):held.append((route,route.fetch()))
     page.route(pat,hold)
     archived=page.locator('[data-team-archived="true"]');current=page.locator('[data-team-archived="false"]')
     archived.tap() if touch else archived.click()
     assert page.locator("#team-poll-list .team-poll-card").count()==1
     assert "Archived team poll" in page.locator("#team-poll-list").inner_text()
     current.tap() if touch else current.click()
     assert page.locator("#team-poll-list .team-poll-card").count()==2
     for _ in range(100):
      if len(held)>=2:break
      page.wait_for_timeout(20)
     assert len(held)>=2,(lang,w,len(held))
     # Resolve the newest check before the older one; current selection must survive.
     r,rsp=held.pop();r.fulfill(response=rsp)
     page.locator("#team-poll-list[aria-busy=false]").wait_for()
     for r,rsp in held:r.fulfill(response=rsp)
     page.wait_for_timeout(130)
     assert current.get_attribute("aria-pressed")=="true" and "Open reading discussion" in page.locator("#team-poll-list").inner_text()
     assert "Archived team poll" not in page.locator("#team-poll-list").inner_text()
     page.unroute(pat,hold)
     # Failed refresh preserves the last obtained, still-scoped rows and explicit stale state; retry succeeds.
     page.route(pat,lambda r:r.abort("failed"))
     archived.tap() if touch else archived.click()
     page.locator("#team-poll-list [data-team-retry]").wait_for()
     assert "Archived team poll" in page.locator("#team-poll-list").inner_text()
     assert page.locator("#team-activity-update").inner_text()
     page.unroute(pat)
     page.locator("#team-poll-list [data-team-retry]").click()
     page.locator("#team-poll-list[aria-busy=false]").wait_for()
     assert not page.locator("#team-poll-list [data-team-retry]").count()
     page.locator("#team-series-list[aria-busy=false]").wait_for()
     page.wait_for_function("()=>document.querySelector('#team-activity-update')?.textContent===''")
     assert page.locator("#team-activity-update").inner_text()==""
     current.click();page.locator("#team-poll-list[aria-busy=false]").wait_for()
     assert page.locator("#team-current-count").inner_text()=="5"
     layout();assert not js,js
     results.append({"lang":lang,"w":w,"seriesCounts":True,"teamCounts":True,"rapidRevalidate":True,"offlineCacheAndRetry":True,"overflow":False})
     ctx.close();print(lang,w,"passed",flush=True)
   # Editor -> viewer must instantly remove edit controls on next actual authorized check.
   member=b.new_context(viewport={"width":834,"height":1194},has_touch=True,is_mobile=True,device_scale_factor=1,reduced_motion="reduce")
   guest=api(member,"/api/auth/register",{"name":"Fixture collaborator","email":f"collaborator-{token_hex(4)}@example.test","password":"Team-Collaborator-Polish-2026!"})["user"]
   inv=api(admin,"/api/workspaces/"+team["id"]+"/invites",{"role":"editor"})
   api(member,"/api/workspaces/accept",{"token":inv["token"]})
   pg=member.new_page();view(pg,"/workspaces/"+team["id"]+"?lang=en")
   pg.locator("#team-current-count").wait_for(state="visible")
   assert pg.get_by_role("link",name="Create team group poll").count()==1
   api(admin,"/api/workspaces/"+team["id"]+"/members/"+guest["id"],{"role":"viewer"},method="PUT")
   pg.locator('[data-team-archived="true"]').tap()
   pg.get_by_text("Viewer",exact=True).first.wait_for()
   assert not pg.get_by_role("link",name="Create team group poll").count() and not pg.get_by_role("link",name="Plan a series").count()
   pg.locator("#team-poll-list[aria-busy=false]").wait_for()
   assert "Archived team poll" in pg.locator("#team-poll-list").inner_text()
   api(admin,"/api/workspaces/"+team["id"]+"/members/"+guest["id"],method="DELETE")
   pg.locator('[data-team-archived="false"]').tap()
   pg.get_by_role("heading",name="This team space is no longer available",exact=True).wait_for()
   assert not pg.locator(".team-poll-card,.team-role-controls,.team-invite").count()
   assert "Community reading team" not in pg.locator("main").inner_text()
   results.append({"permissionDowngrade":True,"revokedScopeCleared":True,"viewerNoCreate":True})
   print("role downgrade and revoked scope pass",flush=True)
   b.close()
 finally:
  proc.terminate();proc.wait(timeout=6)
print(json.dumps(results,ensure_ascii=False,indent=2))
