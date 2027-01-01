"""Real group/series/team list history, language, account and visible keyboard location."""
from pathlib import Path
from datetime import datetime,timedelta,timezone
import os,runpy,json
from playwright.sync_api import sync_playwright,expect
helper=runpy.run_path(str(Path(__file__).with_name("check-invitation-account-scope.py")));service=helper["service"]
def send(c,origin,path,data=None,method="GET"):return helper["send"](c,origin,path,data,method)
def locators(p,kind):
 return (("#search","#filters","#poll-space"),"#list a.activity-list-row") if kind=="poll" else (("#series-search","#series-filter"),"#series-items a.activity-list-row")
def state(p,kind):
 ids,selector=locators(p,kind);return [p.locator(x).input_value() for x in ids],p.locator(selector).evaluate_all("es=>es.map(e=>e.getAttribute('href'))")
def visible_focus(p,loc):
 expect(loc).to_be_focused()
 # Let the real focus style settle for a rendering turn before measuring.
 # The actual browser can initially report the UA offset while focus changes.
 p.evaluate("()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))")
 m=loc.evaluate("""e=>{const r=e.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2),c=getComputedStyle(e);return {top:r.top,bottom:r.bottom,height:innerHeight,visible:r.top>=0&&r.bottom<=innerHeight+1,hit:hit===e||e.contains(hit),row:e.matches('.activity-list-row'),ring:e.matches(':focus-visible'),outline:c.outlineStyle,outlineWidth:parseFloat(c.outlineWidth),offset:parseFloat(c.outlineOffset)}}""")
 assert m["visible"] and m["hit"],m
 if m["row"]:
  expect(loc).to_have_css("outline-offset","-3px",timeout=2000)
  m=loc.evaluate("e=>{const c=getComputedStyle(e);return {ring:e.matches(':focus-visible'),restored:e.hasAttribute('data-list-keyboard-focus'),markers:document.querySelectorAll('[data-list-keyboard-focus]').length,keyboard:window.__listInputKind==='keyboard',outline:c.outlineStyle,outlineWidth:parseFloat(c.outlineWidth),offset:parseFloat(c.outlineOffset),color:c.outlineColor,focused:document.activeElement===e}}")
  if m["restored"]:assert m["markers"]==1 and m["keyboard"] and m["focused"],m
  complete=(m["ring"] or m["restored"]) and m["focused"] and m["outline"]=="solid" and m["outlineWidth"]>=3 and m["offset"]<=-m["outlineWidth"] and m["color"]=="rgb(188, 118, 12)"
  if not complete and os.getenv("LIST_NAV_SCREENSHOTS"):
   shot(p,"focus-ring-failed-"+str(p.viewport_size["width"]))
  assert complete,m
def stable(p):
 expect(p.locator("main")).to_have_attribute("aria-busy","false")
 assert p.evaluate("()=>document.documentElement.scrollWidth<=innerWidth+1")
def verify_activity_surface(p,kind):
 # The browser, not a stylesheet inspection, decides whether the visible
 # toolbar and rows still work as one surface. Include keyboard order and
 # the increased text spacing values in WCAG 1.4.12.
 ids,selector=locators(p,kind)
 shell=p.locator(".activity-workbench .activity-summary")
 expect(shell).to_be_visible()
 rows=p.locator(selector);assert rows.count()>0
 controls=[p.locator(i) for i in ids]
 for control in controls:
  assert control.evaluate("e=>e.labels.length===1&&e.getBoundingClientRect().height>=44")
 for i,control in enumerate(controls[:-1]):
  control.focus();p.keyboard.press("Tab");expect(controls[i+1]).to_be_focused()
 controls[-1].focus();p.keyboard.press("Tab");expect(rows.first).to_be_focused()
 status=p.locator("#list-status" if kind=="poll" else "#series-result-summary")
 expect(status).to_be_visible();assert status.get_attribute("role")=="status"
 def geometry():
  result=rows.evaluate_all(r"""rows=>{
   const bad=[],rect=e=>e.getBoundingClientRect();
   const outside=(a,b)=>a.x<b.x-1||a.y<b.y-1||a.right>b.right+1||a.bottom>b.bottom+1;
   const overlap=(a,b)=>Math.min(a.right,b.right)-Math.max(a.x,b.x)>1
     &&Math.min(a.bottom,b.bottom)-Math.max(a.y,b.y)>1;
   const lum=rgb=>rgb.match(/\d+(?:\.\d+)?/g).slice(0,3).map(x=>x/255)
     .map(x=>x<=.04045?x/12.92:Math.pow((x+.055)/1.055,2.4))
     .reduce((sum,n,i)=>sum+n*[.2126,.7152,.0722][i],0);
   const contrast=(fg,bg)=>{let a=lum(fg),b=lum(bg);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)};
   for(const row of rows){
    const title=row.querySelector('.activity-row-heading strong'),
      chip=row.querySelector('.activity-row-heading .pill'),
      meta=row.querySelector('.activity-meta');
    if(!title||!chip||!chip.textContent.trim()||!meta){bad.push('missing content');continue}
    const r=rect(row),t=rect(title),c=rect(chip),m=rect(meta);
    if(r.height<44||[t,c,m].some(x=>outside(x,r))||overlap(t,c)||overlap(t,m)||overlap(c,m))bad.push(row.textContent);
    if(title.scrollWidth>title.clientWidth+1||chip.scrollWidth>chip.clientWidth+1||
       [...meta.children].some(e=>e.scrollWidth>e.clientWidth+1))bad.push('clipped text');
    for(const e of [title,meta,chip]){
     const style=getComputedStyle(e), bg=e===chip?style.backgroundColor:'rgb(255,255,255)';
     if(contrast(style.color,bg)<4.5)bad.push('low text contrast');
    }
   }
   return {bad,overflow:document.documentElement.scrollWidth-innerWidth}
  }""")
  assert not result["bad"] and result["overflow"]<=1,result
 geometry()
 # A fine-pointer cue moves only the decorative arrow, never the row or
 # target. Reduced-motion preference suppresses both translation and timing.
 if p.evaluate("() => matchMedia('(hover:hover) and (pointer:fine)').matches"):
  arrow=rows.first.locator(":scope > .ico:last-child");before=rows.first.bounding_box()
  rows.first.hover()
  reduced=p.evaluate("() => matchMedia('(prefers-reduced-motion:reduce)').matches")
  expect(arrow).to_have_css("transform","none" if reduced else "matrix(1, 0, 0, 1, 2, 0)")
  after=rows.first.bounding_box()
  assert abs(before["width"]-after["width"])<1 and abs(before["height"]-after["height"])<1
  p.mouse.move(0,0)
 p.evaluate("""()=>{
  const elements=[...document.querySelectorAll('.activity-workbench,.activity-workbench *')];
  window.__spacingProbe=elements.map(e=>[e,e.getAttribute('style')]);
  elements.forEach(e=>{
   e.style.setProperty('line-height','1.5','important');
   e.style.setProperty('letter-spacing','.12em','important');
   e.style.setProperty('word-spacing','.16em','important');
   if(e.tagName==='P')e.style.setProperty('margin-bottom','2em','important');
  });
 }""")
 try:
  geometry()
  assert all(control.evaluate("e=>e.getBoundingClientRect().height>=44") for control in controls)
 finally:
  p.evaluate("""()=>{
   for(const [el,style] of window.__spacingProbe)style===null?el.removeAttribute('style'):el.setAttribute('style',style);
   delete window.__spacingProbe;
  }""")

def key(p,loc):loc.focus();expect(loc).to_be_focused();p.keyboard.press("Enter")
def tab_key(p,loc):
 loc.focus();p.keyboard.press("Shift+Tab");p.keyboard.press("Tab");expect(loc).to_be_focused();p.keyboard.press("Enter")
def keyboard_restored(p,loc):
 visible_focus(p,loc)
 expect(loc).to_have_attribute("data-list-keyboard-focus","")
 assert p.evaluate("window.__listInputKind")== "keyboard"
 assert not loc.evaluate("e=>e.hasAttribute('aria-selected')")
def pointer_restored(p,loc):
 expect(loc).to_be_focused()
 expect(p.locator("[data-list-keyboard-focus]")).to_have_count(0)
 assert p.evaluate("window.__listInputKind")=="pointer" and not loc.evaluate("e=>e.hasAttribute('aria-selected')")
def shot(p,name):
 if os.getenv("LIST_NAV_SCREENSHOTS"):p.screenshot(path=str(Path(os.environ["LIST_NAV_SCREENSHOTS"])/(name+".png")),animations="disabled")
def watch(p,paths):
 p.evaluate("""paths=>{window.forbiddenListRendered=false;const scan=()=>{if(['/dashboard','/series'].includes(location.pathname)&&[...document.querySelectorAll('#list a[href],#series-items a[href]')].some(a=>paths.includes(a.getAttribute('href'))))window.forbiddenListRendered=true};new MutationObserver(scan).observe(document,{childList:true,subtree:true,characterData:true});window.addEventListener('popstate',()=>queueMicrotask(scan));}""",paths)
def run(browser,origin,size,lang,advanced=False):
 w,h=size;tr=lambda zh,en:zh if lang=="zh" else en;query=tr("读书会","Reading circle")
 kwargs=dict(viewport={"width":w,"height":h},has_touch=w<1440,is_mobile=w<700,timezone_id="UTC",locale="zh-CN" if lang=="zh" else "en-US",reduced_motion=os.getenv("LIST_NAV_MOTION","reduce"))
 a=browser.new_context(**kwargs);admin=browser.new_context();b=browser.new_context(**kwargs)
 # Observe real input independently of the application’s modality marker.
 for context in (a,b):
  context.add_init_script("""window.__listInputKind=null;document.addEventListener('keydown',e=>{if(e.isTrusted&&!e.isComposing&&!['Shift','Control','Alt','Meta','CapsLock','NumLock','ScrollLock'].includes(e.key))window.__listInputKind='keyboard'},true);document.addEventListener('pointerdown',e=>{if(e.isTrusted)window.__listInputKind='pointer'},true);""")
 try:
  credentials,aid=helper["register"](a,origin,"Alex");helper["sign_in"](admin,origin,credentials)
  bcred,bid=helper["register"](b,origin,"Bailey")
  teamA=send(a,origin,"/api/workspaces",{"name":tr("每周设计小组","Weekly design group")},"POST")["workspace"]["id"]
  teamB=send(a,origin,"/api/workspaces",{"name":tr("周日阅读小组","Sunday readers")},"POST")["workspace"]["id"]
  invitation=send(a,origin,"/api/workspaces/"+teamA+"/invites",{"role":"editor"},"POST")["token"]
  send(b,origin,"/api/workspaces/accept",{"token":invitation},"POST")
  base=datetime.now(timezone.utc)+timedelta(days=45);dates=[(base+timedelta(days=x)).replace(hour=10,minute=0,second=0,microsecond=0).isoformat().replace("+00:00","Z") for x in range(4)]
  records={"poll":[],"series":[]}
  def make(ctx,kind,space,title,mode="open"):
   endpoint="/api/polls" if kind=="poll" else "/api/series";payload={"workspaceId":space,"title":title,"timezone":"UTC","duration":30,"slots":dates}
   if kind=="series":payload["sessionCount"]=2
   result=send(ctx,origin,endpoint,payload,"POST");ID=result["poll"]["id"] if kind=="poll" else result["id"]
   if mode!="open":send(ctx,origin,endpoint+"/"+ID+"/lifecycle",{"replyDeadline":None,"paused":mode=="closed","archived":mode=="archived","revision":1},"PUT")
   item={"id":ID,"path":"/"+("p" if kind=="poll" else "s")+"/"+ID,"endpoint":endpoint+"/"+ID,"title":title,"space":space,"mode":mode}
   if ctx==a or ctx==admin:records[kind].append(item)
   return item
  for kind,n in (("poll",12),("series",8)):
   for j,space in enumerate((teamA,teamB,None)):
    for i in range(n):
     make(a,kind,space,f'{query if i%6<4 else tr("活动筹备","Planning session")} {kind} {j+1}-{i+1:02d}',"archived" if i%6==5 else "closed" if i%2==0 else "open")
   make(b,kind,None,tr("贝利专属活动","Bailey's personal event")+" "+kind)
  assert len(records["poll"])==36 and len(records["series"])==24
  # Load the second, genuine sign-in form before exercising the long list
  # journey. Its eventual submission, not a generic network-idle event,
  # is what changes the shared browser account.
  other=a.new_page();other.goto(origin+"/login?lang="+lang,wait_until="domcontentloaded")
  expect(other.locator("#authform")).to_be_visible()
  expect(other.locator("#auth-email")).to_be_enabled()
  p=a.new_page();p.set_default_timeout(12000);p.bring_to_front();requests=[];errors=[];dialogs=[]
  p.on("request",lambda r:requests.append((r.method,r.url)) if "/api/" in r.url else None)
  p.on("pageerror",lambda e:errors.append(str(e)))
  p.on("dialog",lambda d:(dialogs.append(d.type),d.dismiss()))
  checked_surfaces=set()
  def visit(path):
   p.goto(origin+path+"?lang="+lang,wait_until="networkidle");stable(p)
   kind={"/dashboard":"poll","/series":"series"}.get(path)
   if kind and kind not in checked_surfaces and p.locator(locators(p,kind)[1]).count():
    verify_activity_surface(p,kind);checked_surfaces.add(kind)
   if path.startswith("/workspaces/") and p.locator(".team-crumb").count():
    current=p.locator(".team-crumb [aria-current=page]")
    assert current.inner_text()==p.locator(".team-titleline h1").inner_text()
  def apply(kind,q=query):
   if kind=="poll":
    p.locator("#search").fill(q);p.locator("#poll-space").select_option(teamA);p.locator("#filters").select_option("closed")
   else:p.locator("#series-search").fill(q);p.locator("#series-filter").select_option("closed")
  def row(kind,path):return p.locator(locators(p,kind)[1]+f'[href="{path}"]')
  def open_record(kind,rec):
   key(p,row(kind,rec["path"]));p.wait_for_url("**"+rec["path"]);expect(p.locator("main h1")).to_have_text(rec["title"]);stable(p)
  def fail_list_back(endpoint):
   p.route("**"+endpoint,lambda r:r.fulfill(status=503,json={"error":"Unavailable"}) if r.request.method=="GET" else r.continue_(),times=1)
   p.go_back();expect(p.locator("#again")).to_be_visible()
  def sign_in_elsewhere(cred,avatar):
   other.bring_to_front();expect(other.locator("#authform")).to_be_visible()
   expect(other.locator("#auth-email")).to_be_enabled()
   other.locator("#auth-email").fill(cred["email"]);other.locator("#auth-password").fill(cred["password"])
   with other.expect_response(lambda r:r.url==origin+"/api/auth/login" and r.request.method=="POST" and r.ok) as signed_in:
    other.locator("#authform [type=submit]").click()
   assert signed_in.value.json()["user"]["id"]==bid
   assert a.request.get(origin+"/api/me").json()["user"]["id"]==bid
   other.wait_for_url("**/dashboard*");other.close();p.bring_to_front()
   expect(p.locator("#head .avatar")).to_have_text(avatar);expect(p.locator("#account-check")).to_have_count(0)
  def edit(kind,rec,title):
   if kind=="poll":
    manage=p.locator('[data-tab="host"]');form=p.locator("#edit-details");detail=p.locator("#event-details")
   else:
    manage=p.locator('[data-mode="manage"]');form=p.locator("#series-edit");detail=p.locator("details").filter(has=form)
   if manage.get_attribute("aria-pressed")!="true":manage.click()
   if not detail.evaluate("e=>e.open"):detail.locator("summary").click()
   form.locator('[name="title"]').fill(title)
   with p.expect_response(lambda r:r.ok and r.request.method=="PUT" and r.url.endswith(rec["endpoint"]+"/details")):form.locator('button[type=submit]').click()
   expect(p.locator("main h1")).to_have_text(title);rec["title"]=title
  for kind,listpath in (("poll","/dashboard"),("series","/series")):
   visit(listpath);default,allrows=state(p,kind);apply(kind);filtered,hrefs=state(p,kind)
   assert len(hrefs)==(4 if kind=="poll" else 9)
   rec=next(x for x in records[kind] if x["path"]==max(hrefs,key=lambda path:allrows.index(path)))
   count_before=len(requests);open_record(kind,rec);edit(kind,rec,rec["title"]+" · "+tr("已核对","Reviewed"))
   # A new matching activity can change the previous row's actual position.
   extra=make(admin,kind,teamA,query+" "+tr("新活动","New activity")+" "+kind,"closed")
   # Use the keyboard immediately before traversing history, as opposed
   # to requiring a focus ring after pointer-only navigation.
   p.keyboard.press("Tab");p.go_back();stable(p);actual,found=state(p,kind)
   assert actual==filtered and set(found)==set(hrefs)|{extra["path"]},(kind,actual,found,filtered)
   visible_focus(p,row(kind,rec["path"]));assert rec["title"] in row(kind,rec["path"]).inner_text()
   durable=p.evaluate("()=>JSON.stringify({url:location.href,history:history.state,local:{...localStorage},session:{...sessionStorage}})")
   assert query not in durable
   shot(p,f"{w}-{lang}-{kind}-restored")
   p.go_forward();expect(p.locator("main h1")).to_have_text(rec["title"]);p.keyboard.press("Tab");p.go_back();stable(p);assert state(p,kind)==(actual,found)
   visible_focus(p,row(kind,rec["path"]))
   # Actual language changes preserve parameters, fetch live data and keep
   # the correct localized counts without additional domain mutations.
   key(p,p.locator("#language-switch"));expect(p.locator("html")).to_have_attribute("lang","en" if lang=="zh" else "zh-CN");stable(p)
   assert state(p,kind)==(actual,found)
   writes=[x for x in requests[count_before:] if x[0] in ("POST","PUT","PATCH","DELETE")]
   assert len(writes)==1 and writes[0][0]=="PUT" and writes[0][1].endswith(rec["endpoint"]+"/details"),writes
   assert query not in p.evaluate("()=>JSON.stringify({url:location.href,history:history.state,local:{...localStorage},session:{...sessionStorage}})")
   assert p.locator("#language-switch").evaluate("e=>e===document.activeElement")
   key(p,p.locator("#language-switch"));expect(p.locator("html")).to_have_attribute("lang","zh-CN" if lang=="zh" else "en");stable(p);assert state(p,kind)==(actual,found)
   # A renamed item no longer matches. Preserve the query; don't focus an
   # unrelated activity or clear the query just to find the previous href.
   nonmatch=next(x for x in records[kind] if x["path"] in found and x["path"]!=rec["path"] and x["path"]!=extra["path"])
   open_record(kind,nonmatch);edit(kind,nonmatch,tr("改名后的活动","Renamed activity")+" "+kind)
   p.go_back();stable(p);new_state=state(p,kind);assert new_state[0]==actual and nonmatch["path"] not in new_state[1]
   visible_focus(p,p.locator(locators(p,kind)[0][0]))
   # The old target is actually deleted by another session. DOM must never
   # show its old row, while the remaining authorized results stay filtered.
   deleted=next(x for x in records[kind] if x["path"] in new_state[1] and x["path"]!=rec["path"])
   open_record(kind,deleted);send(admin,origin,deleted["endpoint"],{},"DELETE");watch(p,[deleted["path"]])
   p.go_back();stable(p);after=state(p,kind);assert after[0]==actual and deleted["path"] not in after[1]
   p.evaluate("()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))")
   assert not p.evaluate("window.forbiddenListRendered")
   visible_focus(p,p.locator(locators(p,kind)[0][0]))
   if advanced:
    # A failed return must not expose a cached record; retry the actual
    # authorized read and retain the exact filter terms.
    open_record(kind,rec)
    endpoint="/api/polls" if kind=="poll" else "/api/series"
    fail_list_back(endpoint);assert p.locator(locators(p,kind)[1]).count()==0
    key(p,p.locator("#again"));stable(p);assert state(p,kind)==after
    restored=row(kind,rec["path"]);keyboard_restored(p,restored)
    shot(p,f"{w}-{lang}-{kind}-keyboard-retry")
    # The cue belongs to this actual focus only, and cannot survive Tab.
    p.keyboard.press("Tab");expect(p.locator("[data-list-keyboard-focus]")).to_have_count(0)
    assert not restored.evaluate("e=>e===document.activeElement")
    # Pointer entry and pointer retry may restore focus, but cannot inherit
    # the earlier keyboard-only cue or pretend the item is selected.
    restored.click();p.wait_for_url("**"+rec["path"]);stable(p)
    fail_list_back(endpoint);assert p.locator(locators(p,kind)[1]).count()==0
    p.locator("#again").click();stable(p);assert state(p,kind)==after
    pointer_restored(p,row(kind,rec["path"]))
   # A zero-result filter is a deliberate choice, not an invitation to
   # reset to default when navigating away and back.
   p.locator(locators(p,kind)[0][0]).fill("No matching rehearsal 938")
   empty_state=state(p,kind);assert not empty_state[1]
   nav=p.locator('#workbench-links a[href="/calendar"]')
   if not nav.is_visible():p.locator("#workspace-menu").click()
   key(p,nav);p.wait_for_url("**/calendar");p.go_back();stable(p);assert state(p,kind)==empty_state
   reset=p.locator("#clear-poll-filters" if kind=="poll" else "#series-clear-filters");key(p,reset)
   assert state(p,kind)[0]==default
   expect(p.locator(locators(p,kind)[0][0])).to_be_focused()
   if advanced:
    # A default list also has a real return target, despite no saved filter.
    # Exercise native Tab traversal into the retry control before Enter.
    default_result=state(p,kind);open_record(kind,rec);p.keyboard.press("Tab")
    fail_list_back(endpoint);assert p.locator(locators(p,kind)[1]).count()==0
    tab_key(p,p.locator("#again"));stable(p);assert state(p,kind)==default_result
    keyboard_restored(p,row(kind,rec["path"]))
    # A real pointer gesture clears even the still-focused history cue.
    rect=row(kind,rec["path"]).bounding_box()
    p.mouse.move(rect["x"]+rect["width"]/2,rect["y"]+rect["height"]/2)
    expect(row(kind,rec["path"])).to_have_attribute("data-list-keyboard-focus","")
    p.mouse.down();expect(p.locator("[data-list-keyboard-focus]")).to_have_count(0)
    # Release outside the row so the gesture never opens it.
    p.mouse.move(2,2);p.mouse.up();stable(p)
    assert p.url.endswith(listpath) or p.url.endswith(listpath+"?lang="+lang)
   durable=p.evaluate("()=>JSON.stringify({url:location.href,history:history.state,local:{...localStorage},session:{...sessionStorage}})")
   assert query not in durable
   print(size,lang,kind,"filter, actual new/renamed/deleted records, Back/Forward/language, visible focus and deliberate reset",flush=True)
  # Team archive scope restores the freshly read archived list. A real
  # activity restored to current no longer appears in that archive.
  visit("/workspaces/"+teamA);archive=p.locator('[data-team-archived="true"]')
  archive.click();expect(archive).to_have_attribute("aria-pressed","true")
  archived=p.locator('#team-poll-list a[href^="/p/"]');expect(archived.first).to_be_visible();href=archived.first.get_attribute("href")
  item=next(x for x in records["poll"] if x["path"]==href and x["mode"]=="archived")
  key(p,archived.first);p.wait_for_url("**"+href);stable(p);p.go_back();stable(p)
  expect(archive).to_have_attribute("aria-pressed","true");visible_focus(p,p.locator(f'#team-poll-list a[href="{href}"]'))
  shot(p,f"{w}-{lang}-team-archive-restored")
  if advanced:
   team_row=p.locator(f'#team-poll-list a[href="{href}"]')
   keyboard_restored(p,team_row)
   key(p,team_row);p.wait_for_url("**"+href);stable(p)
   fail_list_back("/api/workspaces/"+teamA)
   assert p.locator('#team-poll-list a').count()==0
   key(p,p.locator("#again"));stable(p);expect(archive).to_have_attribute("aria-pressed","true")
   keyboard_restored(p,team_row);shot(p,f"{w}-{lang}-team-keyboard-retry")
   team_row.click();p.wait_for_url("**"+href);stable(p);p.go_back();stable(p)
   expect(archive).to_have_attribute("aria-pressed","true");pointer_restored(p,team_row)
  key(p,p.locator("#language-switch"));expect(p.locator("html")).to_have_attribute("lang","en" if lang=="zh" else "zh-CN");stable(p);expect(archive).to_have_attribute("aria-pressed","true")
  key(p,p.locator("#language-switch"));expect(p.locator("html")).to_have_attribute("lang","zh-CN" if lang=="zh" else "en");stable(p)
  key(p,p.locator(f'#team-poll-list a[href="{href}"]'));p.wait_for_url("**"+href)
  current=send(admin,origin,item["endpoint"])["poll"]
  send(admin,origin,item["endpoint"]+"/lifecycle",{"replyDeadline":current.get("replyDeadline"),"paused":current["repliesPaused"],"archived":False,"revision":current["lifecycleRevision"]},"PUT")
  p.go_back();stable(p);expect(archive).to_have_attribute("aria-pressed","true");expect(p.locator(f'#team-poll-list a[href="{href}"]')).to_have_count(0);visible_focus(p,archive)
  # Actual removed membership: old filter is invalid, never show old space
  # name or rows; explicitly clear filters to see the user's own record.
  bp=b.new_page();bp.goto(origin+"/dashboard?lang="+lang,wait_until="networkidle");stable(bp)
  bp.locator("#search").fill(query);bp.locator("#filters").select_option("open");bp.locator("#poll-space").select_option(teamA)
  target=bp.locator("#list a").first.get_attribute("href");key(bp,bp.locator("#list a").first);bp.wait_for_url("**"+target)
  send(admin,origin,"/api/workspaces/"+teamA+"/members/"+bid,{},"DELETE")
  private_paths=[x["path"] for x in records["poll"]+records["series"] if x["space"]==teamA]
  watch(bp,private_paths);bp.go_back();stable(bp);bcontrols,bhrefs=state(bp,"poll")
  assert bcontrols==[query,"open","all"] and not bhrefs and not bp.evaluate("window.forbiddenListRendered")
  expect(bp.locator("#poll-space-note")).to_be_visible()
  assert teamA not in bp.locator("#poll-space").evaluate("e=>[...e.options].map(o=>o.value)")
  key(bp,bp.locator("#clear-poll-filters"));assert state(bp,"poll")[0]==["","all","all"] and len(state(bp,"poll")[1])==1
  # Switch the actual authenticated account from a filtered list's detail.
  visit("/dashboard");apply("poll");path=state(p,"poll")[1][0];key(p,row("poll",path));p.wait_for_url("**"+path)
  allprivate=[x["path"] for x in records["poll"]+records["series"]]
  p.evaluate("""paths=>{window.oldRowsSeen=false;new MutationObserver(()=>{if(['/dashboard','/series'].includes(location.pathname)&&document.querySelector('#head .avatar')?.textContent.trim()==='B'&&[...document.querySelectorAll('main a[href]')].some(a=>paths.includes(a.getAttribute('href'))))window.oldRowsSeen=true}).observe(document,{childList:true,subtree:true,characterData:true})}""",allprivate)
  sign_in_elsewhere(bcred,"B")
  p.go_back();stable(p);assert state(p,"poll")[0]==["","all","all"] and len(state(p,"poll")[1])==1
  assert not p.evaluate("window.oldRowsSeen");visible_focus(p,p.locator("#search"))
  expect(p.locator("[data-list-keyboard-focus]")).to_have_count(0)
  if advanced:
   # A legitimate old-account response held during a keyboard retry cannot
   # focus or expose its activity after another real account signs in.
   assert helper["sign_in"](a,origin,credentials)==aid
   visit("/dashboard");apply("poll")
   path=state(p,"poll")[1][0];rec=next(x for x in records["poll"] if x["path"]==path)
   open_record("poll",rec);fail_list_back("/api/polls")
   assert a.request.get(origin+"/api/me").json()["user"]["id"]==aid
   held=[];before_retry=len(requests)
   def delay_retry(route):
    assert route.request.method=="GET"
    response=route.fetch()
    assert response.ok and response.headers.get("x-rl-account")==aid
    assert rec["id"] in [item["id"] for item in response.json()["polls"]]
    held.append((route,response))
   p.route("**/api/polls",delay_retry,times=1);key(p,p.locator("#again"))
   for _ in range(150):
    if held:break
    p.wait_for_timeout(50)
   assert len(held)==1
   p.evaluate("window.oldRowsSeen=false")
   # Unlike the complete two-tab UI sign-in above, this scenario deliberately
   # changes the real shared session via HTTP without a frontend account
   # signal. The authorized A read arrives after the cookie belongs to B.
   assert helper["sign_in"](a,origin,bcred)==bid
   assert a.request.get(origin+"/api/me").json()["user"]["id"]==bid
   expect(p.locator("#list a.activity-list-row")).to_have_count(0)
   expect(p.locator("[data-list-keyboard-focus]")).to_have_count(0)
   held[0][0].fulfill(response=held[0][1])
   expect(p.locator("#head .avatar")).to_have_text("B")
   expect(p.locator("#account-check")).to_have_count(0);stable(p)
   assert not [item for item in requests[before_retry:] if item[0] in ("POST","PUT","PATCH","DELETE")]
   assert state(p,"poll")[0]==["","all","all"] and len(state(p,"poll")[1])==1
   assert path not in state(p,"poll")[1] and not p.evaluate("window.oldRowsSeen")
   expect(p.locator("[data-list-keyboard-focus]")).to_have_count(0)
   assert not p.evaluate("e=>document.activeElement?.getAttribute('href')===e",path)
  assert not errors and not dialogs, (errors,dialogs)
  print(size,lang,"team archive, real membership removal and switched-account filter/focus isolation",flush=True)
 finally:a.close();admin.close();b.close()

if __name__=="__main__":
 with sync_playwright() as pw:
  browser=pw.chromium.launch(executable_path=service["CHROME"])
  profiles=[(size,lang) for size in ((320,720),(390,844),(834,1194),(1194,834),(1440,900)) for lang in ("zh","en")]
  if os.getenv("LIST_NAV_MOTION")=="no-preference":profiles=[p for p in profiles if p[0][0] in (320,834,1440)]
  if os.getenv("LIST_NAV_SMOKE"):profiles=profiles[:1]
  for size,lang in profiles:
   with service["application"]() as origin:run(browser,origin,size,lang,size[0] in (320,834,1440))
  browser.close()
