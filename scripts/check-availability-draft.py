"""Check one account-bound in-memory availability draft through real navigation."""
from datetime import datetime,timedelta,timezone
from pathlib import Path
from secrets import token_hex
import os,runpy,json
from playwright.sync_api import sync_playwright,expect
helper=runpy.run_path(str(Path(__file__).with_name("check-invitation-account-scope.py")));service=helper["service"]
def send(ctx,origin,path,data=None,method="GET"):return helper["send"](ctx,origin,path,data,method)
def scenario(browser,origin,size,lang,advanced=False):
 w,h=size;tr=lambda cn,en:cn if lang=="zh" else en
 context=browser.new_context(viewport={"width":w,"height":h},has_touch=w<1440,is_mobile=w<700,locale="en-US" if lang=="en" else "zh-CN",timezone_id="UTC",reduced_motion="reduce")
 guest=browser.new_context()
 try:
  # A signed-out deep link must retain the old login-language switch.
  if advanced:
   visitor=guest.new_page();visitor.goto(origin+"/availability?lang="+lang,wait_until="networkidle")
   expect(visitor.locator("#authform")).to_be_visible();visitor.locator("#language-switch").click()
   expect(visitor.locator("html")).to_have_attribute("lang","en" if lang=="zh" else "zh-CN")
   expect(visitor.locator("#authform")).to_be_visible();visitor.close()
  credentials,owner=helper["register"](context,origin,"Alex")
  before=send(context,origin,"/api/availability")["schedule"]
  today=datetime.now(timezone.utc).date();first=today+timedelta(days=8);start=first.isoformat();end=(first+timedelta(days=29)).isoformat();old=(first-timedelta(days=1)).isoformat()
  week=[[]]+[[["10:00","15:00"]]]*5+[[]]
  send(context,origin,"/api/availability",{**before,"timezone":"UTC","weekly":week,"exceptions":[{"date":old,"windows":[["13:00","15:00"]]}]},"PUT")
  get=lambda:send(context,origin,"/api/availability")["schedule"]
  saved=get()
  type_id=send(context,origin,"/api/appointment-types",{"title":"Consultation","description":"","duration":30,"step":30,"bufferBefore":0,"bufferAfter":0,"minNotice":0,"horizonDays":180,"dailyLimit":0,"active":True},"POST")["type"]["id"]
  open_slot=next((first+timedelta(days=i)).isoformat() for i in range(7) if (first+timedelta(days=i)).weekday()<5)
  def slots():return send(guest,origin,"/api/book/"+type_id+"?from="+open_slot+"&days=1")["slots"]
  assert slots()
  p=context.new_page();p.set_default_timeout(12000);calls=[];errors=[];native=[]
  p.on("pageerror",lambda err:errors.append(str(err)))
  p.on("request",lambda r:calls.append((r.method,r.url,r.post_data_json if r.method=="PUT" else None)) if r.url.endswith("/api/availability") else None)
  def on_dialog(d):
   native.append(d.type)
   if d.type=="beforeunload":d.dismiss()
   else:d.dismiss()
  p.on("dialog",on_dialog)
  puts=lambda:[entry for entry in calls if entry[0]=="PUT"]
  address=origin+"/availability?lang="+lang
  p.goto(address,wait_until="networkidle")
  form=p.locator("#schedule-form");status=p.locator("#availability-draft-status");save=form.locator('button[type="submit"]')
  tab=p.locator("[data-schedule-view=exception]");undo=p.locator("[data-undo-range]")
  def kb(loc):loc.focus();expect(loc).to_be_focused();p.keyboard.press("Enter")
  def nav(href):
   link=p.locator(f'#workbench-links a[href="{href}"]')
   if not link.is_visible():kb(p.locator("#workspace-menu"));expect(link).to_be_visible()
   kb(link);p.wait_for_url("**"+href);expect(p.locator("main")).to_have_attribute("aria-busy","false")
  def add_range(a=start,b=end):
   expect(form).to_be_visible()
   if tab.get_attribute("aria-pressed")!="true":tab.click()
   p.locator("[data-add-range]").click()
   dia=p.locator("dialog.availability-range-dialog");expect(dia).to_be_visible()
   dia.locator("[name=from]").fill(a);dia.locator("[name=to]").fill(b)
   kb(dia.locator('[type=submit]'));expect(dia).to_have_count(0)
  def expect_range(number=31,restored=False):
   expect(tab).to_contain_text(str(number));expect(undo).to_be_visible()
   expect(status).to_contain_text(tr("已恢复未保存","Unsaved changes restored") if restored else tr("尚未保存","Unsaved changes"))
   assert p.locator(".availability-pagination").count()==1
  def clear_by_reload():
   kb(p.locator("#discard-schedule"));dia=p.locator("dialog:modal");expect(dia).to_be_visible()
   with p.expect_response(lambda r:r.url.endswith("/api/availability") and r.request.method=="GET" and r.ok):
    kb(dia.locator('button[value="ok"]'))
   expect(dia).to_have_count(0);expect(status).to_have_text("");expect(save).to_be_enabled()
  # Clean native refresh is not interrupted by a draft warning.
  p.reload(wait_until="networkidle");assert native==[]
  add_range();expect_range();assert get()==saved and slots() and not puts()
  if os.getenv("AVAILABILITY_DRAFT_SCREENSHOTS"):
   undo.scroll_into_view_if_needed();p.screenshot(path=str(Path(os.environ["AVAILABILITY_DRAFT_SCREENSHOTS"])/f"{w}-{lang}-before.png"),animations="disabled")
  # An explicit in-app navigation does not cause any popup or network write.
  kb(p.locator('.availability-page .page-heading a[href="/appointment-types"]'));expect(p.locator("main h1")).to_contain_text(tr("预约链接","Booking links"))
  assert not p.locator("dialog:modal").count()
  p.go_back();expect_range(restored=True);assert get()==saved and not puts()
  if os.getenv("AVAILABILITY_DRAFT_SCREENSHOTS"):
   undo.scroll_into_view_if_needed();p.screenshot(path=str(Path(os.environ["AVAILABILITY_DRAFT_SCREENSHOTS"])/f"{w}-{lang}-restored.png"),animations="disabled")
  p.go_forward();expect(p.locator("main h1")).to_contain_text(tr("预约链接","Booking links"))
  nav("/availability");expect_range(restored=True)
  # Language is changed in place, not a page reload that discards the draft.
  p.locator("#language-switch").click()
  expect(status).to_contain_text("Unsaved changes restored" if lang=="zh" else "已恢复未保存")
  expect(tab).to_contain_text("31")
  p.locator("#language-switch").click();expect_range(restored=True);assert native==[]
  if advanced:
   # A delayed language redraw is abandoned after leaving the route. Its
   # old response must neither erase the draft nor steal focus on return.
   held_translation=[]
   p.route("**/api/availability",lambda r:held_translation.append((r,r.fetch())),times=1)
   p.locator("#language-switch").click()
   for _ in range(100):
    if held_translation:break
    p.wait_for_timeout(25)
   assert len(held_translation)==1 and held_translation[0][1].ok
   nav("/dashboard");nav("/availability")
   expect(tab).to_contain_text("31");expect(undo).to_be_visible()
   expect(status).to_contain_text("Unsaved changes restored" if lang=="zh" else "已恢复未保存")
   undo.focus();held_translation[0][0].fulfill(response=held_translation[0][1])
   p.wait_for_timeout(200);expect(undo).to_be_focused();expect(tab).to_contain_text("31")
   p.locator("#language-switch").click();expect_range(restored=True)
   assert not puts() and get()==saved
  # Reload's actual discard confirmation is meaningful only while dirty.
  kb(p.locator("#discard-schedule"));dia=p.locator("dialog:modal");expect(dia).to_be_visible()
  p.keyboard.press("Escape");expect(dia).to_have_count(0);expect_range(restored=True)
  # Browser-native refresh warning after real input; cancel it and retain draft.
  with p.expect_event("dialog",predicate=lambda d:d.type=="beforeunload"):
   p.evaluate("()=>{location.reload();}")
  expect_range(restored=True);assert native==["beforeunload"]
  # Saving applies the actual changes once; history cannot resurrect them.
  with p.expect_response(lambda r:r.url.endswith("/api/availability") and r.request.method=="PUT" and r.ok):kb(save)
  expect(status).to_have_text(tr("已保存","Saved"));expect(undo).to_have_count(0);assert len(puts())==1 and len(get()["exceptions"])==31 and not slots()
  nav("/dashboard");p.go_back();expect(form).to_be_visible()
  assert "31" in tab.inner_text() and status.inner_text()=="" and undo.count()==0
  p.reload(wait_until="networkidle");assert native==["beforeunload"]
  # Invalid/incomplete raw field values are still recoverable; reverting
  # exactly to the saved schedule clears the dirty prompt.
  p.locator("[data-schedule-view=week]").click();p.locator('[data-schedule-edit="week:1"]').click()
  inp=p.locator("[data-week] .from").first;assert inp.input_value()=="10:00"
  inp.fill("");expect(status).to_have_text(tr("尚未保存","Unsaved changes"))
  nav("/dashboard");nav("/availability");expect(inp).to_be_visible();expect(inp).to_have_value("")
  expect(status).to_contain_text(tr("已恢复未保存","Unsaved changes restored"))
  inp.fill("10:00");expect(status).to_have_text("")
  # A clean reload does not show the discard or native warning.
  with p.expect_response(lambda r:r.url.endswith("/api/availability") and r.request.method=="GET" and r.ok):kb(p.locator("#discard-schedule"))
  expect(status).to_have_text("");assert not p.locator("dialog:modal").count()
  # Create another dirty draft, explicitly discard, then verify there is
  # nothing waiting behind any previous history entry.
  a=(first+timedelta(days=33)).isoformat();b=(first+timedelta(days=34)).isoformat()
  add_range(a,b);expect(tab).to_contain_text("33")
  clear_by_reload();expect(tab).to_contain_text("31")
  p.reload(wait_until="networkidle");assert native==["beforeunload"] and len(puts())==1
  storage=p.evaluate("()=>JSON.stringify({local:{...localStorage},session:{...sessionStorage},history:history.state})")
  assert start not in storage and end not in storage and a not in storage
  if advanced:
   # A failed explicit reload may not discard the retained draft.
   snapshot_before_failed=get();add_range(a,b)
   p.route("**/api/availability",lambda r:r.fulfill(status=503,content_type="application/json",body='{"error":"Unavailable"}') if r.request.method=="GET" else r.continue_(),times=1)
   kb(p.locator("#discard-schedule"));dia=p.locator("dialog:modal");expect(dia).to_be_visible()
   kb(dia.locator('button[value="ok"]'));expect(dia).to_have_count(0)
   expect(p.locator("#schedule-form [data-error]")).to_be_visible();expect(tab).to_contain_text("33")
   expect(status).to_contain_text(tr("尚未保存","Unsaved changes"));assert get()==snapshot_before_failed and len(puts())==1
   # A failed read on re-entry must permit an in-place retry, not a reload
   # which would destroy the only in-memory copy.
   nav("/dashboard")
   p.route("**/api/availability",lambda r:r.fulfill(status=503,content_type="application/json",body='{"error":"Unavailable"}') if r.request.method=="GET" else r.continue_(),times=1)
   nav("/availability");expect(p.locator("#again")).to_be_visible()
   before_native=len(native);kb(p.locator("#again"));expect(form).to_be_visible()
   expect_range(number=33,restored=True);assert len(native)==before_native
   # Real cross-tab version competition while the editor is away.
   nav("/dashboard")
   prior_native=len(native)
   with p.expect_event("dialog",predicate=lambda d:d.type=="beforeunload"):p.evaluate("()=>{location.reload();}")
   assert len(native)==prior_native+1
   latest=get()
   latest["weekly"][1]=[["11:00","16:00"]];send(context,origin,"/api/availability",latest,"PUT");competing=get()
   nav("/availability");expect(tab).to_contain_text("33");expect(save).to_be_disabled()
   expect(status).to_contain_text(tr("其他设备已更新","changed on another device"));assert get()==competing and len(puts())==1
   if os.getenv("AVAILABILITY_DRAFT_SCREENSHOTS"):
    p.screenshot(path=str(Path(os.environ["AVAILABILITY_DRAFT_SCREENSHOTS"])/f"{w}-{lang}-version-conflict.png"))
   clear_by_reload();expect(tab).to_contain_text("31");assert get()==competing
   # A conflict can also happen while the original editor remains mounted.
   add_range(a,b);latest=get();latest["weekly"][2]=[["12:00","16:00"]]
   send(context,origin,"/api/availability",latest,"PUT");competing=get()
   with p.expect_response(lambda r:r.url.endswith("/api/availability") and r.request.method=="PUT" and r.status==409):
    kb(save)
   expect(save).to_be_disabled();expect(status).to_contain_text(tr("其他设备已更新","changed on another device"))
   expect(tab).to_contain_text("33");assert get()==competing
   clear_by_reload();expect(tab).to_contain_text("31")
   # A real save committed on the server before the browser receives its
   # reply. Navigate away while held; same-value current rules are not
   # recovered as unsubmitted after returning.
   add_range(a,b);held=[]
   p.route("**/api/availability",lambda route:held.append(route) if route.request.method=="PUT" else route.continue_())
   kb(save)
   for _ in range(100):
    if held:break
    p.wait_for_timeout(25)
   assert len(held)==1;response=held[0].fetch();assert response.ok and len(get()["exceptions"])==33
   nav("/dashboard");expect(p.locator("main h1")).not_to_contain_text(tr("可用时间","Availability"))
   held[0].fulfill(response=response);p.unroute("**/api/availability")
   nav("/availability");expect(tab).to_contain_text("33");expect(status).to_have_text("");expect(undo).to_have_count(0)
   # A different real account must never see the previous user's draft
   # or be able to resurrect it after switching back.
   isolated=browser.new_context()
   try:
    second,second_id=helper["register"](isolated,origin,"Bailey")
    extra=(first+timedelta(days=41)).isoformat()
    add_range(extra,extra);expect(tab).to_contain_text("34")
    nav("/dashboard")
    p.evaluate("""date=>{window.oldAvailabilitySeen=false;new MutationObserver(()=>{
      const avatar=document.querySelector('#head .avatar'),form=document.querySelector('#schedule-form');
      if(avatar?.textContent.trim()==='B'&&form&&(form.textContent.includes(date)||document.querySelector('[data-schedule-view=exception]')?.textContent.includes('34')))window.oldAvailabilitySeen=true;
    }).observe(document,{subtree:true,childList:true,characterData:true})}""",extra)
    q=context.new_page();q.goto(origin+"/login?lang="+lang,wait_until="networkidle")
    q.locator("#auth-email").fill(second["email"]);q.locator("#auth-password").fill(second["password"]);q.locator("#authform [type=submit]").click()
    q.wait_for_url("**/dashboard*");q.close();p.bring_to_front()
    expect(p.locator("#head .avatar")).to_have_text("B");expect(p.locator("#account-check")).to_have_count(0)
    expect(p.locator("main")).to_have_attribute("aria-busy","false")
    nav("/availability")
    expect(tab).to_contain_text("0");assert "34" not in tab.inner_text()
    expect(status).to_have_text("");assert extra not in p.locator("main").inner_text() and not p.evaluate("window.oldAvailabilitySeen")
    # Sign in as the original account from another tab. Old dirty copy
    # is destroyed, but the actually saved 33 exceptions remain.
    q=context.new_page();q.goto(origin+"/login?lang="+lang,wait_until="networkidle")
    q.locator("#auth-email").fill(credentials["email"]);q.locator("#auth-password").fill(credentials["password"]);q.locator("#authform [type=submit]").click()
    q.wait_for_url("**/dashboard*");q.close();p.bring_to_front()
    expect(p.locator("#head .avatar")).to_have_text("A");expect(p.locator("#account-check")).to_have_count(0)
    expect(tab).to_contain_text("33")
    expect(status).to_have_text("");assert "34" not in tab.inner_text()
    # Explicit logout destroys the in-memory data, not the server's saved
    # availability. It must not leave a stray unload warning on a public page.
    add_range(extra,extra);nav("/account");kb(p.locator("#logout"))
    expect(p.locator("#head .avatar")).to_have_count(0)
    expect(p.locator("#account-check")).to_have_count(0)
    n=len(native);p.reload(wait_until="networkidle");assert len(native)==n
    p.goto(origin+"/login?lang="+lang,wait_until="networkidle")
    p.locator("#auth-email").fill(credentials["email"]);p.locator("#auth-password").fill(credentials["password"]);p.locator("#authform [type=submit]").click()
    p.wait_for_url("**/dashboard*");expect(p.locator("main")).to_have_attribute("aria-busy","false")
    nav("/availability");expect(tab).to_contain_text("33");expect(status).to_have_text("")
    # Real revocation from a separate browser context, with the original
    # editor still open. The next authenticated navigation must erase it.
    add_range(extra,extra);expect(tab).to_contain_text("34")
    session=next(x for x in send(context,origin,"/api/account/sessions")["sessions"] if x["current"])["id"]
    assert helper["sign_in"](isolated,origin,credentials)==owner
    send(isolated,origin,"/api/account/sessions/"+session,{},"DELETE")
    assert context.request.get(origin+"/api/me").json()["user"] is None
    unchanged=send(isolated,origin,"/api/availability")["schedule"]
    rejected={**unchanged,"exceptions":[*unchanged["exceptions"],{"date":extra,"windows":[]}]}
    unauthorized=context.request.put(origin+"/api/availability",headers={"Origin":origin,"X-RL-Expected-Account":owner},data=rejected)
    assert unauthorized.status in (401,409),(unauthorized.status,unauthorized.text())
    assert send(isolated,origin,"/api/availability")["schedule"]==unchanged
    count_before=len(puts())
    link=p.locator('#workbench-links a[href="/dashboard"]')
    if not link.is_visible():kb(p.locator("#workspace-menu"));expect(link).to_be_visible()
    kb(link);expect(p.locator("#authform")).to_be_visible()
    expect(p.locator("#head .avatar")).to_have_count(0);expect(p.locator("#schedule-form")).to_have_count(0)
    p.locator("#auth-email").fill(credentials["email"]);p.locator("#auth-password").fill(credentials["password"]);p.locator("#authform [type=submit]").click()
    p.wait_for_url("**/dashboard*");expect(p.locator("main")).to_have_attribute("aria-busy","false")
    nav("/availability");expect(tab).to_contain_text("33");expect(status).to_have_text("")
    p.go_back();expect(p.locator("main")).to_have_attribute("aria-busy","false")
    p.go_forward();expect(form).to_be_visible();expect(tab).to_contain_text("33");expect(status).to_have_text("")
    assert len(puts())==count_before and get()==unchanged
   finally:isolated.close()
  assert not errors,errors
  print(size,lang,"draft navigation/back/forward/language, native dirty-only prompt, invalid inputs, explicit reload, saved state", "plus actual stale/late/account tests" if advanced else "",flush=True)
 finally:context.close();guest.close()


def location_draft(browser,origin,size,lang):
 # Keep an open incomplete exception reachable when restoring a sorted,
 # paginated, or filtered draft; leave ordinary filter and page alone.
 w,h=size;context=browser.new_context(viewport={"width":w,"height":h},has_touch=w<1440,is_mobile=w<700,timezone_id="UTC",reduced_motion="reduce")
 try:
  helper["register"](context,origin,"Alex")
  initial=send(context,origin,"/api/availability")["schedule"]
  start=datetime.now(timezone.utc).date()+timedelta(days=20)
  items=[{"date":(start+timedelta(days=i)).isoformat(),"windows":[["10:00","12:00"]]} for i in range(31)]
  send(context,origin,"/api/availability",{**initial,"timezone":"UTC","exceptions":items},"PUT")
  saved=send(context,origin,"/api/availability")["schedule"]
  p=context.new_page();calls=[];p.on("request",lambda r:calls.append(r.method) if r.url.endswith("/api/availability") else None)
  p.goto(origin+"/availability?lang="+lang,wait_until="networkidle")
  tab=p.locator("[data-schedule-view=exception]");status=p.locator("#availability-draft-status")
  inp=p.locator(".exception-date-field");start_time=p.locator("[data-exception] .from").first
  def leave_return():
   p.locator('.availability-page .page-heading a[href="/appointment-types"]').click()
   expect(p.locator("main h1")).to_contain_text("预约链接" if lang=="zh" else "Booking links")
   p.go_back();expect(status).to_contain_text("已恢复未保存" if lang=="zh" else "Unsaved changes restored")
  tab.click();p.locator('[data-exception-page="1"]').click()
  pagination=p.locator(".availability-pagination [role=status]");expect(pagination).to_have_text("9–16 / 31")
  p.locator("[data-schedule-edit]").first.click();expect(inp).to_have_value(items[8]["date"])
  start_time.fill("11:00");leave_return();expect(inp).to_have_value(items[8]["date"])
  expect(start_time).to_have_value("11:00");expect(pagination).to_have_text("9–16 / 31")
  start_time.fill("10:00");expect(status).to_have_text("")
  # The currently open field has moved from page 2 to page 1 because the
  # user temporarily cleared the date. It must still be the open editor.
  inp.fill("");leave_return();expect(inp).to_be_visible();expect(inp).to_have_value("")
  expect(pagination).to_have_text("1–8 / 31");inp.fill(items[8]["date"]);expect(status).to_have_text("")
  p.locator("[data-close-schedule-editor]").click()
  search=p.locator("#exception-search");target=items[18]["date"];search.fill(target)
  expect(p.locator("[data-schedule-edit]")).to_have_count(1);p.locator("[data-schedule-edit]").click()
  expect(inp).to_have_value(target);start_time.fill("11:00");leave_return()
  expect(search).to_have_value(target);expect(inp).to_have_value(target);expect(start_time).to_have_value("11:00")
  start_time.fill("10:00");expect(status).to_have_text("")
  inp.fill("");leave_return();expect(inp).to_be_visible();expect(inp).to_have_value("");expect(search).to_have_value("")
  assert p.locator("[data-exception]").count()==1
  if os.getenv("AVAILABILITY_DRAFT_SCREENSHOTS"):
   inp.scroll_into_view_if_needed();p.screenshot(path=str(Path(os.environ["AVAILABILITY_DRAFT_SCREENSHOTS"])/f"{w}-{lang}-filter-invalid-restored.png"),animations="disabled")
  inp.fill(target);expect(status).to_have_text("")
  assert calls.count("PUT")==0 and send(context,origin,"/api/availability")["schedule"]==saved
  print(size,lang,"same page/filter when valid; incomplete selected date remains visible after reordering; no writes",flush=True)
 finally:context.close()

def maximum_draft(browser,origin,lang):
 c=browser.new_context(viewport={"width":834,"height":1194},has_touch=True,locale="en-US" if lang=="en" else "zh-CN",timezone_id="UTC",reduced_motion="reduce")
 try:
  helper["register"](c,origin,"Mina")
  original=send(c,origin,"/api/availability")["schedule"]
  start=datetime.now(timezone.utc).date()+timedelta(days=1);end=start+timedelta(days=365)
  p=c.new_page();p.goto(origin+"/availability?lang="+lang,wait_until="networkidle")
  tab=p.locator("[data-schedule-view=exception]");tab.click();p.locator("[data-add-range]").click()
  dia=p.locator("dialog.availability-range-dialog");dia.locator("[name=from]").fill(start.isoformat());dia.locator("[name=to]").fill(end.isoformat())
  dia.locator('[type=submit]').click();expect(dia).to_have_count(0);expect(tab).to_contain_text("366")
  p.locator('.availability-page .page-heading a[href="/appointment-types"]').click()
  p.wait_for_url("**/appointment-types");p.go_back();expect(tab).to_contain_text("366")
  expect(p.locator("[data-undo-range]")).to_be_visible()
  p.locator("[data-undo-range]").click();expect(tab).to_contain_text("0")
  assert send(c,origin,"/api/availability")["schedule"]==original
  print(lang,"366-date draft restored and undo removed it without a write",flush=True)
 finally:c.close()

if __name__=="__main__":
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=service["CHROME"])
  for size in ((320,720),(390,844),(834,1194),(1194,834),(1440,900)):
   for lang in ("zh","en"):
    with service["application"]() as origin:scenario(b,origin,size,lang,size[0] in (320,1440))
  for size in ((320,720),(834,1194),(1440,900)):
   for lang in ("zh","en"):
    with service["application"]() as origin:location_draft(b,origin,size,lang)
  for lang in ("zh","en"):
   with service["application"]() as origin:maximum_draft(b,origin,lang)
  b.close()
